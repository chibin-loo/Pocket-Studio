// The tools Claude and ChatGPT can use. They read the descriptions to decide what to call.

import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { downloader, nameFor } from "./files.ts";
import { listGames, listPublicGames, rememberGame, type Game } from "./games.ts";
import { inspectScript, playtestScript, readScriptsScript, withSave, writeScriptsScript } from "./luau.ts";
import { formatPlaytest, formatSummary, isFailure, summarize, type TaskSummary } from "./results.ts";
import {
  checkKey,
  checkTaskPath,
  createGame,
  createTask,
  findPlace,
  getTask,
  isId,
  placeIdFrom,
  renamePlace,
  RobloxError,
  runOnTestServer,
  waitForTask,
  type RobloxConfig,
} from "./roblox.ts";
import { MAX_SPRITE_SIZE, previewOf, readSprite, toBase64, toPng } from "./sprites.ts";
import { listUploads, MAX_FILES, uploadAll, uploadLink, type Upload, type UploadResult } from "./uploads.ts";

const EDITING_ONLY =
  "Physics and the place's own scripts do NOT run in a task, so this is for building and editing, not playtesting. (Use the playtest tool for that.)";
const SAVE_LIMITS =
  "Saving publishes a new live version of the place, and may fail for places over about 8 MB or while someone has the place open in Team Create.";
const RATE_LIMIT =
  "Counts as 1 of about 5 runs per minute that Roblox allows, so do as much as you can in one call. If the limit is reached, the call waits for up to a minute by itself.";

const placeId = z
  .string()
  .optional()
  .describe("The place to work on: an ID from list_games or create_game, or a link to the game. Leave it out to use the owner's default place, if there is one.");

/** Roblox's own starter templates. */
const TEMPLATES = { baseplate: 95206881, flat_terrain: 95206192 };

/** The place from the settings, which may be an ID or a link. */
function getDefaultPlace(): string | null {
  const id = placeIdFrom(env.ROBLOX_PLACE_ID ?? "");
  return isId(id) ? id : null;
}

/** Works out which place a tool call is about. */
async function choosePlace(requested: string | undefined): Promise<RobloxConfig> {
  const apiKey = env.ROBLOX_API_KEY;
  if (requested) return findPlace(apiKey, placeIdFrom(requested));
  const defaultPlace = getDefaultPlace();
  if (!defaultPlace) {
    throw new RobloxError(
      "No default place is set. Use list_games to find one, create_game to make one, or ask the user for a link to the game.",
    );
  }
  if (isId(env.ROBLOX_UNIVERSE_ID)) return { apiKey, universeId: env.ROBLOX_UNIVERSE_ID, placeId: defaultPlace };
  return findPlace(apiKey, defaultPlace);
}

/** What readScriptsScript() in luau.ts returns. */
interface ReadResult {
  scripts: { path: string; class: string; source: string }[];
  notShown: string[];
  problems: string[];
}

type PlaceIds = Pick<RobloxConfig, "universeId" | "placeId">;
const permissionsPage = (place: PlaceIds) =>
  `https://create.roblox.com/dashboard/creations/experiences/${place.universeId}/places/${place.placeId}/permissions`;
const playPage = (place: PlaceIds) => `https://www.roblox.com/games/${place.placeId}`;

type Reply = {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError: boolean;
};

/** How to put uploads into a game. This is only sent when there is something to use it on. */
function howToUse(uploads: UploadResult[]): string[] {
  const has = (type: Upload["type"]) => uploads.some((upload) => "type" in upload && upload.type === type);
  return [
    ...(has("Model")
      ? [
          'Put a model in the game with run_luau and save=true: local model = game:GetService("InsertService"):LoadAsset(assetId) returns a Model that contains it. Sizes are often wrong after an upload, so check model:GetExtentsSize() and correct it with model:ScaleTo(). Then set Anchored on every BasePart if it should stay in place, move it with model:PivotTo(), and set its Parent. Load several models in one run, each inside its own pcall, so that one that is still being reviewed doesn\'t stop the others. Try a missing one again in a few minutes.',
        ]
      : []),
    ...(has("Image")
      ? ['Use a picture as "rbxassetid://" followed by the assetId: as the Image of an ImageLabel, the Texture of a Decal, or the TextureID of a MeshPart. It may be invisible until Roblox has approved it.']
      : []),
  ];
}

const reply = (text: string, isError = false): Reply => ({ content: [{ type: "text", text }], isError });

/** Answers with the outcome of a task. If it saved the place, adds the link the user needs next. */
function replyWith(summary: TaskSummary) {
  const [, universeId, placeId] = /^universes\/(\d+)\/places\/(\d+)\//.exec(summary.taskPath) ?? [];
  if (summary.save && universeId && placeId) {
    const place = { universeId, placeId };
    summary.save.message += summary.save.saved
      ? ` Play link: ${playPage(place)}`
      : ` Permissions page: ${permissionsPage(place)}`;
  }
  return reply(formatSummary(summary), isFailure(summary));
}

/** Runs a tool and turns any error into a message Claude can read and act on. */
async function answer(work: () => Promise<Reply>): Promise<Reply> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof RobloxError)) console.error("Tool failed:", error);
    return reply(error instanceof Error ? error.message : "Something went wrong.", true);
  }
}

/** Who is calling, and the address of this server. */
export interface Caller {
  login: string;
  app?: "claude" | "chatgpt";
  origin: string;
}

/**
 * The longest waits for ChatGPT, in milliseconds. It gives up on a tool call after about
 * two minutes and may then send it again, which would make the same change twice. OpenAI
 * doesn't document this, so stay well below it. Claude uses the longer waits in roblox.ts.
 */
const CHATGPT_WAITS = { limit: 40_000, script: 40_000, playtest: 90_000 };

/** Creates the MCP server. This is called for every request, so nothing is kept between calls. */
export function createServer(caller: Caller): McpServer {
  const waits = caller.app === "chatgpt" ? CHATGPT_WAITS : undefined;

  /** Runs a script on the latest version of a place and waits for the outcome. */
  async function run(requestedPlace: string | undefined, script: string): Promise<TaskSummary> {
    const place = await choosePlace(requestedPlace);
    const task = await waitForTask(place.apiKey, await createTask(place, script, waits?.limit), waits?.script);
    return summarize(place.apiKey, task);
  }

  const server = new McpServer(
    { name: "pocket-studio", version: "1.0.0" },
    {
      instructions: `Build, edit and test the user's Roblox games. The user may only have a phone, so do everything with these tools and don't tell them to open Roblox Studio.

To make a game:
1. Pick the place. Use list_games for an existing game or create_game for a new one, then pass its place_id to every tool. Without place_id, tools use the owner's default place, so make sure that is the one they mean.
2. For an existing game, start with read_scripts on "game", which returns all of its code in one run. Build with a few large run_luau calls with save=true: first the map, then the scripts. Every run starts from the latest saved version, so unsaved changes are lost. Create scripts with Instance.new and set their Source. Put server code in ServerScriptService, shared modules and RemoteEvents in ReplicatedStorage, client code in StarterPlayer.StarterPlayerScripts, and screens in StarterGui. Anchor the map, include a SpawnLocation, and make controls and screens work by touch.
   Build simple 3D models, such as blocky pets, trees and crates, from Parts in run_luau: they need no file, no upload and no review by Roblox. Put several in one run, each as a Model with a PrimaryPart and WeldConstraints. For 2D characters, items and icons, draw them with create_sprites. For pictures and 3D models from ChatGPT or the user's phone, use upload_files, and find earlier ones with list_uploads.
3. Use playtest to check that the server scripts run without errors. Then fix everything it finds in one write_scripts call.
4. Give the user the play link. It opens the Roblox app. Only a real player can check movement, client scripts and screens, so ask them what they see.

Keep it easy for the user: choose sensible defaults instead of asking many questions, and describe results in plain words without code. Only send them to a website when a tool result gives you the link. If the Roblox key is refused or a permission is missing, use check_setup.

Roblox allows about 5 runs per minute for run_luau, inspect_place, read_scripts and write_scripts together. Plan ahead and use as few calls as you can: several scripts per call, and one save for all changes. Every save is also a new live version of the game. The other tools don't count.`,
    },
  );

  server.registerTool(
    "run_luau",
    {
      title: "Run Luau",
      description: `Run a Luau script against the latest version of the Roblox place and get its return values, errors and logs. Use it to create, change or delete instances, including creating new scripts with Instance.new. ${EDITING_ONLY}

With save=false (the default), all changes to the place are thrown away when the script ends. With save=true, AssetService:SavePlaceAsync() is called after the script, but only if the script finishes without an error and the game scripts it added or changed have no syntax errors. ${SAVE_LIMITS} Check the "save" field of the result to see whether it worked.

The script runs with server permissions for up to 5 minutes. Instances can't be returned, so return names, numbers or tables. DataStore calls change real player data even with save=false, so only use them if the user asked for that. ${RATE_LIMIT} If the state is still QUEUED or PROCESSING, call get_task instead of running the script again.`,
      inputSchema: z.object({
        script: z.string().min(1).describe("The Luau code to run. Use return to send values back."),
        save: z.boolean().default(false).describe("Save the place as a new live version after the script succeeds."),
        place_id: placeId,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    ({ script, save, place_id }) => answer(async () => replyWith(await run(place_id, save ? withSave(script) : script))),
  );

  server.registerTool(
    "get_task",
    {
      title: "Get task",
      description: `Get the state, return values, errors and logs of a script that was started earlier. Use it when another tool says a task is still running. It waits up to a minute for the task to finish. This does not run anything and does not count towards the limit of 5 runs per minute. Roblox keeps results for 24 hours. If the task included a save, the "save" field says whether it worked.`,
      inputSchema: z.object({
        task_path: z.string().describe('The taskPath from an earlier result. It starts with "universes/".'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ task_path }) =>
      answer(async () => {
        const apiKey = env.ROBLOX_API_KEY;
        const task = await waitForTask(apiKey, await getTask(apiKey, checkTaskPath(task_path)), waits?.script);
        return replyWith(await summarize(apiKey, task));
      }),
  );

  server.registerTool(
    "inspect_place",
    {
      title: "Inspect place",
      description: `List the instances in the place as a JSON tree with names, class names, key properties and attributes. Use it to see what exists before editing. Read-only: it never changes or saves the place. It shows the saved version, not a running game: ${EDITING_ONLY} Large trees are cut off at 400 instances (truncated=true), so look at a deeper path with a small depth. childCount shows how many children an instance has even when they aren't listed. ${RATE_LIMIT}`,
      inputSchema: z.object({
        path: z
          .string()
          .default("game.Workspace")
          .describe('Where to start, such as game.ReplicatedStorage or game.Workspace["My.Part"]. Use "game" for everything.'),
        depth: z.number().int().min(0).max(10).default(2).describe("How many levels of children to include."),
        place_id: placeId,
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ path, depth, place_id }) => answer(async () => replyWith(await run(place_id, inspectScript(path, depth)))),
  );

  server.registerTool(
    "read_scripts",
    {
      title: "Read scripts",
      description: `Read the source code of many scripts in one run. Give the path of a script, or of a service or folder to read every script inside it. Use "game" to read all of the game's code. Read-only: it never changes or saves the place. ${RATE_LIMIT}`,
      inputSchema: z.object({
        paths: z
          .array(z.string())
          .min(1)
          .max(50)
          .describe('Paths such as game.ServerScriptService or game.ServerScriptService.Main. Write names that contain dots as game.Workspace["My.Part"].'),
        place_id: placeId,
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ paths, place_id }) =>
      answer(async () => {
        const summary = await run(place_id, readScriptsScript(paths));
        const result = summary.returnValues?.[0] as ReadResult | undefined;
        if (!result) return replyWith(summary);
        // Plain text is easier to read than code squeezed into JSON. A script is never
        // cut short, because Claude may write it back.
        const parts = result.scripts.map((script) => `=== ${script.class} ${script.path}\n${script.source}`);
        if (parts.length === 0) parts.push("No scripts were found there.");
        if (result.notShown.length > 0) parts.push(`=== Too long to include, so read these separately: ${result.notShown.join(", ")}`);
        if (result.problems.length > 0) parts.push(`=== Problems: ${result.problems.join(" ")}`);
        return reply(parts.join("\n\n"), result.scripts.length === 0 && result.problems.length > 0);
      }),
  );

  server.registerTool(
    "write_scripts",
    {
      title: "Write scripts",
      description: `Change the code of one or more existing scripts in one run, with one save. Read them with read_scripts first. For small changes, give "edits", which replace pieces of text: "find" must match the current code exactly and appear only once. To rewrite a script, give its complete new "source" instead. Either every change is saved or none. To create a new script, use run_luau with Instance.new.

With save=true (the default), the code is checked for syntax errors and then the place is saved. ${SAVE_LIMITS} Check the "save" field of the result to see whether it worked. With save=false the changes are thrown away, which is only useful as a trial run. ${RATE_LIMIT}`,
      inputSchema: z.object({
        scripts: z
          .array(
            z.object({
              path: z.string().describe("Path such as game.ServerScriptService.Main."),
              edits: z
                .array(z.object({ find: z.string().min(1), replace: z.string() }))
                .optional()
                .describe("Pieces of text to replace, applied in order."),
              source: z.string().optional().describe("The complete new source code, instead of edits."),
            }),
          )
          .min(1)
          .max(50),
        save: z.boolean().default(true).describe("Save the place as a new live version."),
        place_id: placeId,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    ({ scripts, save, place_id }) =>
      answer(async () => {
        for (const { path, source, edits } of scripts) {
          if ((source === undefined) === !edits?.length) {
            throw new RobloxError(`Give either "source" or "edits" for ${path}, not both or neither. Nothing was changed.`);
          }
        }
        const script = writeScriptsScript(scripts);
        return replyWith(await run(place_id, save ? withSave(script) : script));
      }),
  );

  server.registerTool(
    "create_sprites",
    {
      title: "Create sprites",
      description: `Draw pixel art and upload it to the user's Roblox account, to use as enemies, items, icons or textures. Write each sprite as rows of text with one character per pixel. Returns an image ID and a preview picture for each one. Look at the preview, and draw it again if it doesn't look right. For an animation, draw each frame as a sprite of the same size, and switch the image from a script.

Good sprites are 16x16 to 32x32, have a dark outline, 2 or 3 shades per color with light from the top, and a clear shape. Count the characters: all rows must be equally long.

Then use run_luau to put it in the game. For a flat enemy that always faces the player, give an invisible Part (which does the moving and touching) a BillboardGui with its Size in studs through UDim2.fromScale, and in it an ImageLabel of size UDim2.fromScale(1, 1) with BackgroundTransparency = 1. For a picture on a surface, use a Decal. Set Image (or Texture on a Decal) to the "image" value from the result, and ResampleMode = Enum.ResamplerMode.Pixelated so that it stays sharp. Roblox reviews every picture, so it may be invisible until it is approved. This doesn't count towards the limit of 5 runs per minute.`,
      inputSchema: z.object({
        sprites: z
          .array(
            z.object({
              name: z.string().min(1).max(50).describe("A simple name, such as Red slime."),
              palette: z
                .record(z.string(), z.string())
                .describe('The color of each character, such as {"K": "#1a1a1a", "R": "#e03030"}. "." is always see-through. Add two digits for opacity: #e0303080.'),
              rows: z.array(z.string()).min(1).max(MAX_SPRITE_SIZE).describe('Rows from top to bottom, such as ["..KK..", ".KRRK."].'),
            }),
          )
          .min(1)
          .max(6),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ sprites }) =>
      answer(async () => {
        const drawings = sprites.map(readSprite); // finds every mistake before anything is uploaded
        const uploads = await uploadAll(
          env,
          drawings.map((drawing, index) => ({
            name: sprites[index]!.name,
            read: async () => ({ assetType: "Image", mimeType: "image/png", extension: "png", bytes: toPng(drawing) }),
          })),
        );
        const results = uploads.map((upload) =>
          "error" in upload ? upload : { name: upload.name, image: `rbxassetid://${upload.assetId}`, review: upload.review },
        );
        const previews = drawings.map((drawing) => toBase64(toPng(previewOf(drawing))));
        return {
          content: [
            { type: "text", text: JSON.stringify(results) },
            ...previews.map((data) => ({ type: "image" as const, data, mimeType: "image/png" })),
          ],
          isError: results.every((result) => "error" in result),
        };
      }),
  );

  server.registerTool(
    "upload_files",
    {
      title: "Upload files",
      description: `Upload 3D models (.glb, .fbx, .gltf) and pictures (PNG, JPEG) to the user's Roblox account, so that they can be used in games. Use it for files that you made in this chat or that the user attached. Simple blocky models don't need this: build those from Parts in run_luau.

If you can pass files to tools, as ChatGPT can, put them in "files". For a new 3D model, first make a real .glb file, with its colors or textures inside and its front facing +Z, then pass that file. If you can't pass the file, call this without "files": you get a private upload link that works for an hour. Give it to the user, who can save the file to their phone, open the link and choose the file. Then find it with list_uploads.

Returns an assetId for each file and how to use it. This doesn't change any game and doesn't count towards the limit of 5 runs per minute.`,
      inputSchema: z.object({
        files: z
          .array(
            // ChatGPT only passes files if all four of these are here, and only these two are required.
            // Docs: https://developers.openai.com/apps-sdk/reference
            z.object({
              download_url: z.string(),
              file_id: z.string(),
              mime_type: z.string().optional(),
              file_name: z.string().optional(),
            }),
          )
          .max(MAX_FILES)
          .optional()
          .describe("Files from this chat. Leave it out to get an upload link."),
        names: z.array(z.string().max(50)).max(MAX_FILES).optional().describe("A simple name for each file, in the same order, such as Dragon."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      _meta: { "openai/fileParams": ["files"] },
    },
    ({ files, names }) =>
      answer(async () => {
        if (!files?.length) {
          const result = {
            uploadLink: await uploadLink(env, caller.origin, caller.login),
            nextStep: "Give the user this link. It works for one hour, and anyone who has it can upload, so it must stay private. When they say that they are done, call list_uploads.",
          };
          return reply(JSON.stringify(result));
        }
        const download = downloader();
        const uploads = await uploadAll(
          env,
          files.map((file, index) => ({ name: nameFor(names?.[index], file.file_name), read: () => download(file.download_url) })),
        );
        const failed = uploads.every((upload) => "error" in upload);
        return reply(JSON.stringify({ uploads, howToUse: howToUse(uploads) }), failed);
      }),
  );

  server.registerTool(
    "list_uploads",
    {
      title: "List uploads",
      description:
        "List the newest pictures, sprites and 3D models that were uploaded with Pocket Studio, from any chat in Claude or ChatGPT, with their assetId and how to use them. Use it after the user opened an upload link, or when they mention something they made earlier. An upload from the last minute may be missing. \"review\" is Roblox's answer at the time of the upload.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      answer(async () => {
        const uploads = await listUploads(env.OAUTH_KV);
        return reply(JSON.stringify({ uploads, howToUse: howToUse(uploads) }));
      }),
  );

  server.registerTool(
    "playtest",
    {
      title: "Playtest",
      description: `Start a private test server with the latest saved version of the place, let the game run, and report the errors, warnings and output of its server scripts. Use it after saving, to find and fix mistakes. Unlike the other tools, the game's server scripts really run here. No player joins, so LocalScripts, screens, touch controls and anything that waits for a player are not tested: ask the user to try those in the Roblox app. This never changes or saves the place, but game scripts that use DataStores may change real data. It takes one to two minutes and uses a Roblox feature that is still in beta, so it may sometimes fail.`,
      inputSchema: z.object({
        seconds: z.number().int().min(1).max(30).default(10).describe("How long to let the game run before collecting results."),
        check: z
          .string()
          .default("")
          .describe("Optional Luau to run on the server at the end, such as checking that something spawned. Use return to send a value back."),
        place_id: placeId,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ seconds, check, place_id }) =>
      answer(async () => {
        const place = await choosePlace(place_id);
        const task = await runOnTestServer(place, playtestScript(check, seconds), seconds + 30, waits?.playtest);
        if (task.state !== "COMPLETE") {
          return reply(JSON.stringify({ state: task.state, error: task.error }), true);
        }
        return reply(formatPlaytest(task.output?.results?.[0]));
      }),
  );

  server.registerTool(
    "create_game",
    {
      title: "Create game",
      description:
        "Create a new Roblox game owned by the user, and return its place_id for the other tools. Only use it when the user wants a new game. Afterwards, the user must turn on one setting before anything can be saved, so give them the link from the result and wait until they say it is done.",
      inputSchema: z.object({
        name: z.string().min(1).max(50).describe("The name of the game."),
        template: z
          .enum(["baseplate", "flat_terrain"])
          .default("baseplate")
          .describe("What the game starts with: a flat baseplate, or flat grass terrain."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ name, template }) =>
      answer(async () => {
        const place = await createGame(env.ROBLOX_API_KEY, TEMPLATES[template]);
        // The game exists now, so problems from here on are only notes. An error
        // would make it look as if the game still had to be created.
        const notes: string[] = [];
        await renamePlace(place, name).catch((error: Error) => {
          notes.push(`The game was created but could not be named: ${error.message}`);
        });
        await rememberGame(env.OAUTH_KV, { name, placeId: place.placeId }).catch(() => {
          notes.push("The game could not be added to list_games, so ask the user to keep the place_id.");
        });
        const result = {
          name,
          place_id: place.placeId,
          nextStep: `Ask the user to open this page and turn on "Allow place to be updated using Save Place API": ${permissionsPage(place)}`,
          playLink: playPage(place),
          notes,
        };
        return reply(JSON.stringify(result));
      }),
  );

  server.registerTool(
    "list_games",
    {
      title: "List games",
      description:
        "List the user's games with their place_id: the default place if there is one, the games made with create_game, and their public games. Use it when the user mentions a game from an earlier chat. A game made less than a minute ago may be missing. Private games that were made elsewhere aren't listed, so ask the user for a link to those.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      answer(async () => {
        const createdGames = await listGames(env.OAUTH_KV);
        // This part is a bonus, so the list still works if Roblox doesn't answer.
        let otherPublicGames: Game[] | string;
        try {
          const { userId } = await checkKey(env.ROBLOX_API_KEY);
          const known = new Set(createdGames.map((game) => game.placeId));
          otherPublicGames = userId ? (await listPublicGames(userId)).filter((game) => !known.has(game.placeId)) : [];
        } catch {
          otherPublicGames = "Roblox could not list these right now.";
        }
        const result = { defaultPlaceId: getDefaultPlace(), createdGames, otherPublicGames };
        return reply(JSON.stringify(result));
      }),
  );

  server.registerTool(
    "check_setup",
    {
      title: "Check setup",
      description:
        "Check that the Roblox key works and has every permission, and say how to fix it if not. Use it when the key is refused, or when the user asks whether everything is set up. It doesn't touch any game, and can't tell whether a game allows saving.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      answer(async () => {
        const { problems } = await checkKey(env.ROBLOX_API_KEY);
        if (problems.length === 0) return reply("The Roblox key works and has every permission.");
        const result = {
          problems,
          howToFix: [
            "For a missing permission, the user opens https://create.roblox.com/dashboard/credentials, edits the key, adds the permission and saves. A key that is limited to one game can't create new games, which may be on purpose.",
            "For a key that is expired or turned off, the user opens the same page, edits the key, turns it off and on again or removes the expiration date, and saves. The key itself stays the same, so nothing else has to change.",
            "For a key that is not accepted, the user makes a new one there. Then they open https://dash.cloudflare.com, choose Workers & Pages, this server, Settings, Variables and Secrets, and replace ROBLOX_API_KEY.",
            "The user must never paste the key into this chat.",
          ],
        };
        return reply(JSON.stringify(result));
      }),
  );

  return server;
}
