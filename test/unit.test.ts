// Run with: npm test. Nothing here contacts Roblox; its replies are faked.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isAllowedUser } from "../src/allowlist.ts";
import { luauString, parseInstancePath, SAVE_REPORT_KEY } from "../src/luau.ts";
import { formatPlaytest, isFailure, summarize } from "../src/results.ts";
import { checkKey, checkTaskPath, createTask, findPlace, getLogs, placeIdFrom, RobloxError } from "../src/roblox.ts";

const config = { apiKey: "secret-key", universeId: "11", placeId: "22" };
const taskPath = "universes/11/places/22/versions/7/luau-execution-sessions/abc-1/tasks/abc-1";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers each request with the next reply, and repeats the last one after that. */
function fakeRoblox(...replies: (() => Response)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return replies[Math.min(calls.length, replies.length) - 1]!();
  };
  return calls;
}
const logs = (...structuredMessages: object[]) => () =>
  Response.json({ luauExecutionSessionTaskLogs: [{ structuredMessages }], nextPageToken: "" });

test("only listed GitHub users are allowed", () => {
  assert.equal(isAllowedUser("alice, Bob", "bob"), true);
  assert.equal(isAllowedUser("alice,bob", "ALICE"), true);
  assert.equal(isAllowedUser("alice,bob", "bo"), false);
  assert.equal(isAllowedUser("alice,bob", "alice,bob"), false);
});

test("names pasted in an untidy way still work", () => {
  for (const list of [" @Alice ", "bob\nalice\n", "bob alice", "https://github.com/Alice"]) {
    assert.equal(isAllowedUser(list, "alice"), true);
    assert.equal(isAllowedUser(list, "github"), false);
  }
});

test("an empty list allows nobody", () => {
  for (const list of ["", " , ", undefined]) {
    assert.equal(isAllowedUser(list, "alice"), false);
    assert.equal(isAllowedUser(list, ""), false);
    assert.equal(isAllowedUser(list, undefined), false);
  }
});

test("instance paths are split into names", () => {
  assert.deepEqual(parseInstancePath("game"), []);
  assert.deepEqual(parseInstancePath("game.Workspace.My Map.Part"), ["Workspace", "My Map", "Part"]);
  assert.deepEqual(parseInstancePath('workspace["My.Part"].Door'), ["Workspace", "My.Part", "Door"]);
  assert.deepEqual(parseInstancePath('game:GetService("Lighting").Sky'), ["Lighting", "Sky"]);
  assert.deepEqual(parseInstancePath(`game["say \\"hi\\""]`), ['say "hi"']);
  assert.throws(() => parseInstancePath("game..Part"));
  assert.throws(() => parseInstancePath("game:Destroy()"));
});

test("text can't break out of a Luau string", () => {
  assert.equal(luauString('a"b\\c\nd'), '"a\\"b\\\\c\\nd"');
  assert.equal(luauString("\0" + "1"), '"\\x001"');
});

test("only real task paths are accepted", () => {
  assert.equal(checkTaskPath(`/${taskPath}`), taskPath);
  assert.throws(() => checkTaskPath("universes/11/places/22"), RobloxError);
  assert.throws(() => checkTaskPath(`${taskPath}/../../x`), RobloxError);
  assert.throws(() => checkTaskPath(`${taskPath}?view=FULL`), RobloxError);
});

test("a rate-limited request is retried", async () => {
  const calls = fakeRoblox(
    () => new Response("slow down", { status: 429, headers: { "retry-after": "0.01" } }),
    () => Response.json({ path: taskPath, state: "QUEUED" }),
  );
  assert.equal((await createTask(config, "return 1")).path, taskPath);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url, "https://apis.roblox.com/cloud/v2/universes/11/places/22/luau-execution-session-tasks");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { script: "return 1", timeout: "300s" });
});

test("a lasting rate limit gives a clear message", async () => {
  const calls = fakeRoblox(() => new Response("", { status: 429, headers: { "retry-after": "90" } }));
  await assert.rejects(createTask(config, "return 1"), /did NOT run.*Wait 90 seconds/);
  assert.equal(calls.length, 1);
});

test("a rate limit that never ends isn't retried forever", async () => {
  const calls = fakeRoblox(() => new Response("", { status: 429, headers: { "retry-after": "0.001" } }));
  await assert.rejects(createTask(config, "return 1"), /did NOT run/);
  assert.equal(calls.length, 8);
});

test("starting a script waits out the minute that Roblox asks for", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const header of ["retry-after", "x-ratelimit-reset"]) {
    const calls = fakeRoblox(
      () => new Response("", { status: 429, headers: { [header]: "60" } }),
      () => Response.json({ path: taskPath, state: "QUEUED" }),
    );
    const task = createTask(config, "return 1");
    await new Promise(setImmediate);
    t.mock.timers.tick(59_000);
    await new Promise(setImmediate);
    assert.equal(calls.length, 1);
    t.mock.timers.tick(1000);
    assert.equal((await task).path, taskPath);
    assert.equal(calls.length, 2);
  }
});

test("starting a script is never retried after a lost connection or server error", async () => {
  const calls = fakeRoblox(() => {
    throw new TypeError("network down");
  });
  await assert.rejects(createTask(config, "return 1"), /may or may not have gone through/);
  assert.equal(calls.length, 1);

  const moreCalls = fakeRoblox(() => new Response("oops", { status: 500 }));
  await assert.rejects(createTask(config, "return 1"), /error \(500\)/);
  assert.equal(moreCalls.length, 1);
});

test("error messages never contain the API key", async () => {
  for (const status of [400, 401, 403, 404, 500]) {
    fakeRoblox(() => new Response("details", { status }));
    await assert.rejects(createTask(config, "return 1"), (error: Error) => !error.message.includes(config.apiKey));
  }
});

const complete = (...results: unknown[]) => ({ path: taskPath, state: "COMPLETE" as const, output: { results } });

test("a successful save is reported separately from the script's results", async () => {
  fakeRoblox(logs({ message: "hi", messageType: "OUTPUT" }));
  const summary = await summarize(config.apiKey, complete({ [SAVE_REPORT_KEY]: { ok: true } }, "mine", 2));
  assert.equal(summary.save?.saved, true);
  assert.deepEqual(summary.returnValues, ["mine", 2]);
  assert.deepEqual(summary.logs, ["hi"]);
  assert.equal(summary.placeVersion, 7);
});

test("a save that only fails in the logs is reported as a failure", async () => {
  fakeRoblox(logs({ message: 'PublishService AssetUpload failed. Message: "Form data is null"', messageType: "ERROR" }));
  const summary = await summarize(config.apiKey, complete({ [SAVE_REPORT_KEY]: { ok: true } }));
  assert.equal(summary.save?.saved, false);
  assert.equal(isFailure(summary), true);
});

test("a save that raises an error is reported as a failure", async () => {
  fakeRoblox(logs());
  const summary = await summarize(config.apiKey, complete({ [SAVE_REPORT_KEY]: { ok: false, error: "blocked" } }));
  assert.match(summary.save!.message, /NOT saved.*blocked/);
});

test("a save stopped by broken scripts names them", async () => {
  fakeRoblox(logs());
  const report = { ok: false, brokenScripts: ["Game.Main"] };
  const summary = await summarize(config.apiKey, complete({ [SAVE_REPORT_KEY]: report }));
  assert.equal(isFailure(summary), true);
  assert.match(summary.save!.message, /NOT saved.*syntax errors: Game\.Main/);
});

test("a place's game is looked up, and bad place IDs are refused", async () => {
  const calls = fakeRoblox(() => Response.json({ universeId: 11 }));
  assert.deepEqual(await findPlace("secret-key", "22"), config);
  assert.equal(calls[0]!.url, "https://apis.roblox.com/universes/v1/places/22/universe");
  for (const bad of ["0", "", "2/../x"]) await assert.rejects(findPlace("secret-key", bad), RobloxError);
  fakeRoblox(() => Response.json({ universeId: null }));
  await assert.rejects(findPlace("secret-key", "22"), /no place/);
});

test("a link to a game works as a place ID", () => {
  const links = [
    "https://www.roblox.com/games/123/Lava-Run",
    " https://www.roblox.com/de/games/123?x=1 ",
    "www.roblox.com/games/123",
    "roblox.com/games/123/Lava-Run",
    "https://create.roblox.com/dashboard/creations/experiences/9/places/123/permissions",
  ];
  for (const link of links) assert.equal(placeIdFrom(link), "123");
  for (const other of ["123", "https://evil.example/games/123", "evil.example/roblox.com/games/123", "notroblox.com/games/123", "55/../x"]) assert.equal(placeIdFrom(other), other);
});

test("a share link from the Roblox app is explained", async () => {
  const calls = fakeRoblox(() => Response.json({}));
  await assert.rejects(findPlace("secret-key", "https://www.roblox.com/share?code=a1&type=ExperienceDetails"), /share link/);
  assert.equal(calls.length, 0);
});

test("a save error on a later page of logs is noticed", async () => {
  const page = (message: string, nextPageToken: string) => () =>
    Response.json({ luauExecutionSessionTaskLogs: [{ structuredMessages: [{ message }] }], nextPageToken });
  const calls = fakeRoblox(page("noise", "a/b"), page("PublishService AssetUpload failed", ""));
  const summary = await summarize(config.apiKey, complete({ [SAVE_REPORT_KEY]: { ok: true } }));
  assert.equal(summary.save?.saved, false);
  assert.match(calls[1]!.url, /&pageToken=a%2Fb$/);
  assert.equal((await getLogs(config.apiKey, taskPath)).length, 1);
});

test("the key check names what is wrong", async () => {
  const scopes = [
    { name: "universe.place.luau-execution-session", operations: ["read", "write"] },
    { name: "universe", operations: ["write"] },
    { name: "universe.place", operations: ["write"] },
  ];
  const calls = fakeRoblox(() => Response.json({ authorizedUserId: 234, enabled: true, expired: false, scopes }));
  assert.deepEqual(await checkKey(" secret-key\n"), { userId: "234", problems: [] });
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { apiKey: "secret-key" });
  assert.equal(calls[0]!.url, "https://apis.roblox.com/api-keys/v1/introspect");

  fakeRoblox(() => Response.json({ enabled: true, expired: true, scopes: scopes.slice(0, 1) }));
  const { problems } = await checkKey("secret-key");
  assert.equal(problems.length, 3);
  assert.match(problems.join(), /expired.*universe permission.*universe\.place permission/);

  fakeRoblox(() => new Response("secret-key is bad", { status: 400 }));
  assert.match((await checkKey("secret-key")).problems.join(), /doesn't accept this key/);
  fakeRoblox(() => new Response("", { status: 500 }));
  await assert.rejects(checkKey("secret-key"), RobloxError);
  assert.equal((await checkKey("")).problems.length, 1);
});

test("playtest results are unpacked, however Roblox quotes them", () => {
  const result = { errors: ["oops"] };
  const once = JSON.stringify(result);
  for (const text of [once, JSON.stringify(once)]) assert.deepEqual(JSON.parse(formatPlaytest(text)), result);
  assert.equal(formatPlaytest("not json"), "not json");
});

test("script errors are reported, and missing logs don't hide them", async () => {
  fakeRoblox(() => new Response("", { status: 403 }));
  const summary = await summarize(config.apiKey, {
    path: taskPath,
    state: "FAILED",
    error: { code: "SCRIPT_ERROR", message: "line 3: oops" },
  });
  assert.equal(summary.error?.message, "line 3: oops");
  assert.match(summary.note!, /Could not fetch the logs.*did not happen/);
});

test("an unfinished task tells Claude to check back", async () => {
  const calls = fakeRoblox(logs());
  const summary = await summarize(config.apiKey, { path: taskPath, state: "PROCESSING" });
  assert.match(summary.note!, /get_task/);
  assert.equal(isFailure(summary), false);
  assert.equal(calls.length, 0);
});
