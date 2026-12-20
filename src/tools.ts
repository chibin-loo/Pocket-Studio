// The tools Claude can use. Claude reads the descriptions to decide what to call.

import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { inspectScript, readScriptScript, withSave, writeScriptScript } from "./luau.ts";
import { formatSummary, isFailure, summarize, type TaskSummary } from "./results.ts";
import { checkTaskPath, createTask, getTask, RobloxError, waitForTask, type RobloxConfig } from "./roblox.ts";

const EDITING_ONLY =
  "Physics and the place's own scripts do NOT run in a task, so this is for building and editing, not playtesting.";
const SAVE_LIMITS =
  "Saving publishes a new live version of the place, and may fail for places over about 8 MB or while someone has the place open in Team Create.";
const RATE_LIMIT = "Roblox allows about 5 runs per minute, shared by all tools, so combine related work into one call.";

const instancePath = z
  .string()
  .describe('Path such as game.ServerScriptService.Main. Write names that contain dots as game.Workspace["My.Part"].');

function robloxConfig(): RobloxConfig {
  return {
    apiKey: env.ROBLOX_API_KEY,
    universeId: env.ROBLOX_UNIVERSE_ID,
    placeId: env.ROBLOX_PLACE_ID,
  };
}

const reply = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], isError });

const replyWith = (summary: TaskSummary) => reply(formatSummary(summary), isFailure(summary));

/** Runs a tool and turns any error into a message Claude can read and act on. */
async function answer(work: () => Promise<ReturnType<typeof reply>>) {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof RobloxError)) console.error("Tool failed:", error);
    return reply(error instanceof Error ? error.message : "Something went wrong.", true);
  }
}

/** Runs a script on the latest version of the place and waits for the outcome. */
async function run(script: string): Promise<TaskSummary> {
  const config = robloxConfig();
  const task = await waitForTask(config, await createTask(config, script));
  return summarize(config, task);
}

/** Creates the MCP server. This is called for every request, so nothing is kept between calls. */
export function createServer(): McpServer {
  const server = new McpServer(
    { name: "pocket-studio", version: "1.0.0" },
    {
      instructions: `Build and edit one Roblox place. ${EDITING_ONLY} Every run starts from the latest saved version of the place, so unsaved changes are lost when the run ends. ${RATE_LIMIT}`,
    },
  );

  server.registerTool(
    "run_luau",
    {
      title: "Run Luau",
      description: `Run a Luau script against the latest version of the Roblox place and get its return values, errors and logs. Use it to create, change or delete instances, including creating new scripts with Instance.new. ${EDITING_ONLY}

With save=false (the default), all changes to the place are thrown away when the script ends. With save=true, AssetService:SavePlaceAsync() is called after the script, but only if the script finishes without an error. ${SAVE_LIMITS} Check the "save" field of the result to see whether it worked.

The script runs with server permissions for up to 5 minutes. Instances can't be returned, so return names, numbers or tables. DataStore calls change real player data even with save=false, so only use them if the user asked for that. ${RATE_LIMIT} If the state is still QUEUED or PROCESSING, call get_task instead of running the script again.`,
      inputSchema: z.object({
        script: z.string().min(1).describe("The Luau code to run. Use return to send values back."),
        save: z.boolean().default(false).describe("Save the place as a new live version after the script succeeds."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    ({ script, save }) => answer(async () => replyWith(await run(save ? withSave(script) : script))),
  );

  server.registerTool(
    "get_task",
    {
      title: "Get task",
      description: `Get the state, return values, errors and logs of a script that was started earlier. Use it when another tool says a task is still running. This does not run anything and does not count towards the limit of 5 runs per minute. Roblox keeps results for 24 hours. ${EDITING_ONLY} If the task included a save, the "save" field says whether it worked: saves may fail for places over about 8 MB.`,
      inputSchema: z.object({
        task_path: z.string().describe('The taskPath from an earlier result. It starts with "universes/".'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ task_path }) =>
      answer(async () => {
        const config = robloxConfig();
        return replyWith(await summarize(config, await getTask(config, checkTaskPath(config, task_path))));
      }),
  );

  server.registerTool(
    "inspect_place",
    {
      title: "Inspect place",
      description: `List the instances in the place as a JSON tree with names, class names, key properties and attributes. Use it to see what exists before editing. Read-only: it never changes or saves the place. It shows the saved version, not a running game: ${EDITING_ONLY} Large trees are cut off at 400 instances (truncated=true), so look at a deeper path with a small depth. childCount shows how many children an instance has even when they aren't listed. (When you do edit, note that saves may fail for places over about 8 MB.) ${RATE_LIMIT}`,
      inputSchema: z.object({
        path: z
          .string()
          .default("game.Workspace")
          .describe('Where to start, such as game.ReplicatedStorage or game.Workspace["My.Part"]. Use "game" for everything.'),
        depth: z.number().int().min(0).max(10).default(2).describe("How many levels of children to include."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ path, depth }) => answer(async () => replyWith(await run(inspectScript(path, depth)))),
  );

  server.registerTool(
    "read_script",
    {
      title: "Read script",
      description: `Read the source code of a Script, LocalScript or ModuleScript. Read-only: it never changes or saves the place. ${EDITING_ONLY} (When you do edit, note that saves may fail for places over about 8 MB.) ${RATE_LIMIT}`,
      inputSchema: z.object({ instance_path: instancePath }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ instance_path }) =>
      answer(async () => {
        const summary = await run(readScriptScript(instance_path));
        const script = summary.returnValues?.[0] as { path: string; class: string; source: string } | undefined;
        if (!script) return replyWith(summary);
        // Plain text is easier to read than code squeezed into JSON. It is never cut
        // short, because Claude may write it back.
        return reply(`${script.class} ${script.path} (place version ${summary.placeVersion ?? "unknown"})\n\n${script.source}`);
      }),
  );

  server.registerTool(
    "write_script",
    {
      title: "Write script",
      description: `Replace the whole source code of an existing Script, LocalScript or ModuleScript. Read it with read_script first, and send the complete new source, not just the changed part. To create a new script, use run_luau with Instance.new. The code is not run or checked for mistakes: ${EDITING_ONLY}

With save=true (the default), the place is saved afterwards. ${SAVE_LIMITS} Check the "save" field of the result to see whether it worked. With save=false the change is thrown away when the task ends, which is only useful as a trial run. ${RATE_LIMIT}`,
      inputSchema: z.object({
        instance_path: instancePath,
        source: z.string().describe("The complete new source code."),
        save: z.boolean().default(true).describe("Save the place as a new live version."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    ({ instance_path, source, save }) =>
      answer(async () => {
        const script = writeScriptScript(instance_path, source);
        return replyWith(await run(save ? withSave(script) : script));
      }),
  );

  return server;
}
