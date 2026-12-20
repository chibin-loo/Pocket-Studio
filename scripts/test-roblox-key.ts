// Checks that your Roblox API key works, before you deploy anything.
//
//   npm run test:key    runs a harmless script that changes nothing
//   npm run test:save   also saves the place, to check that saving is allowed
//
// The key comes from .dev.vars, and the two IDs come from wrangler.jsonc.

import { existsSync, readFileSync } from "node:fs";
import { withSave } from "../src/luau.ts";
import { isFailure, summarize } from "../src/results.ts";
import { createTask, isFinished, waitForTask } from "../src/roblox.ts";

const root = new URL("../", import.meta.url);
const saving = process.argv.includes("--save");

function stop(message: string): never {
  console.error(`\nFAILED: ${message}`);
  process.exit(1);
}

const secretsFile = new URL(".dev.vars", root);
if (!existsSync(secretsFile)) stop('There is no .dev.vars file. Copy .dev.vars.example to ".dev.vars" and add your key.');
const apiKey = /^[ \t]*ROBLOX_API_KEY[ \t]*=[ \t]*["']?([^"'\r\n]+)/m.exec(readFileSync(secretsFile, "utf8"))?.[1]?.trim();
if (!apiKey) stop("ROBLOX_API_KEY is empty in .dev.vars. Paste your key after the = sign.");

const settings = readFileSync(new URL("wrangler.jsonc", root), "utf8");
function setting(name: string): string {
  const value = new RegExp(`"${name}"\\s*:\\s*"?(\\d+)`).exec(settings)?.[1];
  return value ?? stop(`${name} is not set in wrangler.jsonc. It should be a number in quotes.`);
}
const config = { apiKey, universeId: setting("ROBLOX_UNIVERSE_ID"), placeId: setting("ROBLOX_PLACE_ID") };

const script = `
print("Hello from your Roblox place!")
return { game = game.GameId, place = game.PlaceId, version = game.PlaceVersion, thingsInWorkspace = #workspace:GetDescendants() }`;

console.log(`Running a ${saving ? "script and then saving the place" : "read-only script"}. This can take up to a minute...`);
try {
  const task = await waitForTask(config, await createTask(config, saving ? withSave(script) : script), 120_000);
  if (!isFinished(task)) stop("Roblox accepted the key, but the script is still waiting to run. Try again in a few minutes.");

  const summary = await summarize(config, task);
  console.log("\nReturned:", JSON.stringify(summary.returnValues?.[0] ?? null));
  console.log("Logs:    ", summary.logs?.join("\n          ") || "(none)");
  if (summary.save) console.log("Save:    ", summary.save.message);
  if (isFailure(summary)) stop(summary.error?.message ?? "The key works, but the place was not saved. See the message above.");

  console.log(saving ? "\nSUCCESS: your key can run scripts and save the place." : "\nSUCCESS: your key works.");
} catch (error) {
  stop(error instanceof Error ? error.message : String(error));
}
