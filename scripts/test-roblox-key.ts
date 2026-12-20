// Checks that your Roblox API key works, before you deploy anything.
//
//   npm run test:key    runs a harmless script that changes nothing
//   npm run test:save   also saves the place, to check that saving is allowed
//
// The key and the place ID come from .dev.vars.

import { existsSync, readFileSync } from "node:fs";
import { withSave } from "../src/luau.ts";
import { isFailure, summarize } from "../src/results.ts";
import { createTask, findPlace, isFinished, isId, waitForTask } from "../src/roblox.ts";

const root = new URL("../", import.meta.url);
const saving = process.argv.includes("--save");

function stop(message: string): never {
  console.error(`\nFAILED: ${message}`);
  process.exit(1);
}

const settingsFile = new URL(".dev.vars", root);
if (!existsSync(settingsFile)) stop('There is no .dev.vars file. Copy .dev.vars.example to ".dev.vars" and fill it in.');
const settings = readFileSync(settingsFile, "utf8");
const setting = (name: string) =>
  new RegExp(`^[ \\t]*${name}[ \\t]*=[ \\t]*["']?([^"'\\r\\n]+)`, "m").exec(settings)?.[1]?.trim();

const apiKey = setting("ROBLOX_API_KEY") ?? stop("ROBLOX_API_KEY is empty in .dev.vars. Paste your key after the = sign.");
const placeId = setting("ROBLOX_PLACE_ID");
if (!isId(placeId)) stop("ROBLOX_PLACE_ID in .dev.vars must be the ID of one of your places.");

const script = `
print("Hello from your Roblox place!")
return { game = game.GameId, place = game.PlaceId, version = game.PlaceVersion, thingsInWorkspace = #workspace:GetDescendants() }`;

console.log(`Running a ${saving ? "script and then saving the place" : "read-only script"}. This can take up to a minute...`);
try {
  const place = await findPlace(apiKey, placeId);
  const task = await waitForTask(apiKey, await createTask(place, saving ? withSave(script) : script), 120_000);
  if (!isFinished(task)) stop("Roblox accepted the key, but the script is still waiting to run. Try again in a few minutes.");

  const summary = await summarize(apiKey, task);
  console.log("\nReturned:", JSON.stringify(summary.returnValues?.[0] ?? null));
  console.log("Logs:    ", summary.logs?.join("\n          ") || "(none)");
  if (summary.save) console.log("Save:    ", summary.save.message);
  if (isFailure(summary)) stop(summary.error?.message ?? "The key works, but the place was not saved. See the message above.");

  console.log(saving ? "\nSUCCESS: your key can run scripts and save the place." : "\nSUCCESS: your key works.");
} catch (error) {
  stop(error instanceof Error ? error.message : String(error));
}
