// Run with: npm test. Nothing here contacts Roblox; its replies are faked.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isAllowedUser } from "../src/allowlist.ts";
import { luauString, parseInstancePath, SAVE_REPORT_KEY } from "../src/luau.ts";
import { formatPlaytest, isFailure, summarize } from "../src/results.ts";
import { inflateSync } from "node:zlib";
import { previewOf, readSprite, toPng } from "../src/sprites.ts";
import { checkKey, checkTaskPath, createTask, findPlace, getLogs, placeIdFrom, RobloxError, uploadAsset } from "../src/roblox.ts";
import { downloader, nameFor, readFile } from "../src/files.ts";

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
    { name: "asset", operations: ["write"] },
  ];
  const calls = fakeRoblox(() => Response.json({ authorizedUserId: 234, enabled: true, expired: false, scopes }));
  assert.deepEqual(await checkKey(" secret-key\n"), { userId: "234", problems: [] });
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { apiKey: "secret-key" });
  assert.equal(calls[0]!.url, "https://apis.roblox.com/api-keys/v1/introspect");

  fakeRoblox(() => Response.json({ enabled: true, expired: true, scopes: scopes.slice(0, 1) }));
  const { problems } = await checkKey("secret-key");
  assert.equal(problems.length, 4);
  assert.match(problems.join(), /expired.*universe permission.*universe\.place permission/);

  fakeRoblox(() => new Response("secret-key is bad", { status: 400 }));
  assert.match((await checkKey("secret-key")).problems.join(), /doesn't accept this key/);
  fakeRoblox(() => new Response("", { status: 500 }));
  await assert.rejects(checkKey("secret-key"), RobloxError);
  assert.equal((await checkKey("")).problems.length, 1);
});

const slime = { name: "Slime", palette: { G: "#30c040", K: "#10204080" }, rows: [".G.", "KGK"] };

test("a drawing becomes a real PNG", async () => {
  const png = Buffer.from(toPng(readSprite(slime)));
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [3, 2]);
  const length = png.readUInt32BE(33);
  const green = [0x30, 0xc0, 0x40, 255];
  const dark = [0x10, 0x20, 0x40, 0x80];
  assert.deepEqual(
    [...inflateSync(png.subarray(41, 41 + length))],
    [0, 0, 0, 0, 0, ...green, 0, 0, 0, 0, 0, ...dark, ...green, ...dark],
  );
  const preview = previewOf(readSprite(slime));
  assert.deepEqual([preview.width, preview.height], [126, 84]);
  assert.deepEqual([...preview.data.subarray(0, 4)], [128, 128, 128, 255]);
});

test("mistakes in a drawing are all named", () => {
  assert.throws(
    () => readSprite({ name: "Bad", palette: { G: "green", AB: "#000000" }, rows: ["GG", "G", "?."] }),
    /"green" is not a color.*"AB" can't be a palette key.*row 2 has 1/,
  );
  assert.throws(() => readSprite({ ...slime, rows: ["GG", "G", "?."] }), /row 2 has 1 characters, but row 1 has 2.*not in the palette: \?/);
  assert.throws(() => readSprite({ ...slime, rows: [""] }), /must be from 1x1/);
  assert.throws(() => readSprite({ ...slime, rows: ["G".repeat(65)] }), /must be from 1x1/);
});

test("a picture is uploaded as the user's own", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const done = { path: "operations/op-1", done: true, response: { assetId: 99, moderationResult: { moderationState: "Approved" } } };
  const calls = fakeRoblox(() => Response.json({ path: "operations/op-1" }), () => Response.json(done));
  const file = readFile(toPng(readSprite(slime)));
  const upload = uploadAsset(config.apiKey, "234", "Slime", file);
  await new Promise(setImmediate);
  t.mock.timers.tick(2000);
  assert.deepEqual(await upload, { assetId: "99", review: "Approved" });
  const form = calls[0]!.init.body as FormData;
  const details = JSON.parse(String(form.get("request")));
  assert.deepEqual([details.assetType, details.creationContext.creator.userId], ["Image", "234"]);
  assert.equal((form.get("fileContent") as File).type, "image/png");
  assert.equal("content-type" in (calls[0]!.init.headers as Record<string, string>), false);
  assert.match(calls[1]!.url, /assets\/v1\/operations\/op-1$/);

  fakeRoblox(() => Response.json({ path: "operations/op-1", done: true, error: { message: "bad file" } }));
  await assert.rejects(uploadAsset(config.apiKey, "234", "Slime", file), /did not accept the file: bad file/);
  fakeRoblox(() => new Response("", { status: 403 }));
  await assert.rejects(uploadAsset(config.apiKey, "234", "Slime", file), /asset:write/);
});

const bytesOf = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

test("files are recognized by their content", () => {
  const kind = (text: string) => {
    const { assetType, mimeType } = readFile(bytesOf(text));
    return [assetType, mimeType];
  };
  assert.deepEqual(kind("glTF\x02\0\0\0"), ["Model", "model/gltf-binary"]);
  assert.deepEqual(kind("Kaydara FBX Binary  \0"), ["Model", "model/fbx"]);
  assert.deepEqual(kind('\n{"asset":{"version":"2.0"},"buffers":[{"uri":"data:x"}]}'), ["Model", "model/gltf+json"]);
  assert.deepEqual(kind("\x89PNG\r\n"), ["Image", "image/png"]);
  assert.deepEqual(kind("\xff\xd8\xff\xe0"), ["Image", "image/jpeg"]);
});

test("files that Roblox can't use are explained", () => {
  assert.throws(() => readFile(bytesOf("RIFF\x01\x02\x03\x04WEBPVP8 ")), /WebP/);
  assert.throws(() => readFile(bytesOf("\0\0\0\x18ftypheic")), /HEIC/);
  assert.throws(() => readFile(bytesOf("PK\x03\x04")), /zip/);
  assert.throws(() => readFile(bytesOf('{"asset":{},"buffers":[{"uri":"model.bin"}]}')), /one \.glb file/);
  assert.throws(() => readFile(bytesOf("<html>")), /must be \.glb/);
  assert.throws(() => readFile(bytesOf("")), /empty/);
  assert.throws(() => readFile(new Uint8Array(20 * 1024 * 1024 + 1)), /20 MB/);
});

test("uploads get a tidy name", () => {
  assert.equal(nameFor(" Dragon ", "x.glb"), "Dragon");
  assert.equal(nameFor("", "red_dragon.v2.glb"), "red dragon.v2");
  assert.equal(nameFor(undefined, "/mnt/data/castle.fbx"), "castle");
  assert.equal(nameFor(undefined, undefined), "Upload");
  assert.equal(nameFor("🐉".repeat(60), undefined), "🐉".repeat(50));
});

test("downloads are limited in size and only use https", async () => {
  await assert.rejects(downloader()("http://example.com/a.glb"), /https/);
  await assert.rejects(downloader()("file:///etc/passwd"), /https/);
  await assert.rejects(downloader()("/mnt/data/pet.glb"), /not its path.*without files/);
  fakeRoblox(() => new Response("gone", { status: 403 }));
  await assert.rejects(downloader()("https://example.com/a.glb"), /403.*expired/);

  // Three files of 15 MB are fine one by one, but too much together.
  // That must hold whether or not the size is announced.
  const file = new Uint8Array(15 * 1024 * 1024);
  file.set(bytesOf("glTF"));
  for (const headers of [{}, { "content-length": String(file.length) }]) {
    const calls = fakeRoblox(() => new Response(file, { headers }));
    const download = downloader();
    const results = await Promise.allSettled(["a", "b", "c"].map((name) => download(`https://example.com/${name}`)));
    assert.deepEqual(results.map((result) => result.status), ["fulfilled", "fulfilled", "rejected"]);
    assert.equal("x-api-key" in (calls[0]!.init.headers ?? {}), false);
  }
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
