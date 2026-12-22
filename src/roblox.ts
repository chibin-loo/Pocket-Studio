// A small client for the parts of Roblox's Open Cloud API that we use.
//
// Luau Execution: https://create.roblox.com/docs/cloud/reference/features/luau-execution
// The flow is: create a task, poll it until it finishes, then fetch its logs.

const BASE_URL = "https://apis.roblox.com";

/** Roblox's maximum run time for one script. */
const SCRIPT_TIMEOUT = "300s";

/** How long a tool call waits for a script before telling Claude to check back later. */
const MAX_WAIT_MS = 60_000;

/**
 * How long one request may wait for a rate limit, in total. Starting a script may wait
 * for the next minute, because that is the tightest limit. Together with MAX_WAIT_MS
 * this must stay below 240 seconds, when Claude gives up on a tool call.
 * Docs: https://claude.com/docs/connectors/building
 * ChatGPT gives up sooner, so it gets the shorter waits in tools.ts.
 */
const MAX_LIMIT_WAIT_MS = 40_000;
const MAX_START_WAIT_MS = 70_000;

const LUAU_PERMISSION = "universe.place.luau-execution-session:write";
const ASSET_PERMISSION = "asset:write";

/** The API key, and the place to work on. */
export interface RobloxConfig {
  apiKey: string;
  universeId: string;
  placeId: string;
}

export type TaskState = "QUEUED" | "PROCESSING" | "CANCELLED" | "COMPLETE" | "FAILED";

/** The parts of Roblox's LuauExecutionSessionTask that we use. */
export interface Task {
  path: string;
  state: TaskState;
  error?: { code?: string; message?: string };
  output?: { results?: unknown[] };
}

export interface LogMessage {
  message?: string;
  messageType?: string;
}

/** An error whose message is safe and useful to show to Claude. */
export class RobloxError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "RobloxError";
    this.status = status;
  }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---- Checking the key ----

/** What each permission is for. The README's key link selects all of them. */
const PERMISSIONS = [
  { scope: "universe.place.luau-execution-session", operation: "write", use: "build, edit and test games" },
  { scope: "universe.place.luau-execution-session", operation: "read", use: "read test results" },
  { scope: "universe", operation: "write", use: "create new games" },
  { scope: "universe.place", operation: "write", use: "name new games" },
  { scope: "asset", operation: "write", use: "upload pictures and 3D models" },
];

/** Asks Roblox about the key, without using it on any game. An empty list of problems is good. */
export async function checkKey(apiKey: string | undefined): Promise<{ userId?: string; problems: string[] }> {
  // A space or new line is easily copied along with the key.
  apiKey = apiKey?.trim();
  if (!apiKey) return { problems: ["No Roblox key is set."] };
  // Docs: https://create.roblox.com/docs/cloud/auth/api-keys#introspect-api-keys
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/api-keys/v1/introspect`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new RobloxError("Could not reach Roblox to check the key. Try again in a moment.");
  }
  if ([400, 401, 403, 404].includes(response.status)) {
    await response.body?.cancel();
    return { problems: ["Roblox doesn't accept this key. It may be mistyped or deleted."] };
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new RobloxError(`Roblox could not check the key right now (${response.status}).`, response.status);
  }

  const key = (await response.json()) as {
    authorizedUserId?: number | string;
    enabled?: boolean;
    expired?: boolean;
    scopes?: { name?: string; operations?: string[] }[];
  };
  const problems: string[] = [];
  if (key.enabled === false) problems.push("The key is turned off.");
  if (key.expired) problems.push("The key has expired. Roblox also does this to keys that weren't used for 60 days.");
  for (const { scope, operation, use } of PERMISSIONS) {
    const granted = key.scopes?.some((item) => item.name === scope && item.operations?.includes(operation));
    if (!granted) problems.push(`The ${scope} permission is missing "${operation}". It is needed to ${use}.`);
  }
  return { userId: key.authorizedUserId ? String(key.authorizedUserId) : undefined, problems };
}

// ---- Choosing a place ----

/** Gets the place ID out of a link to a game, or returns the text as it is. */
export function placeIdFrom(text: string): string {
  const link = /^(?:https?:\/\/)?(?:www\.|web\.|create\.)?roblox\.com\/(?:\S*\/)?(?:games|places)\/(\d+)/.exec(text.trim());
  return link?.[1] ?? text.trim();
}

/** True for a real ID. "0" means "I don't have a game yet". */
export const isId = (value: string | undefined): value is string => /^[1-9]\d*$/.test(value ?? "");

/** Finds the game ("universe") that a place belongs to. */
export async function findPlace(apiKey: string, placeId: string): Promise<RobloxConfig> {
  if (/roblox\.com\/share|ro\.blox\.com/.test(placeId)) {
    throw new RobloxError(
      "That is a share link from the Roblox app, which doesn't contain the place ID. Try list_games first. If the game isn't there, ask the user to open https://create.roblox.com/dashboard/creations in their browser, choose the game, then Places, then the place, and paste the address of that page.",
    );
  }
  if (!isId(placeId)) {
    throw new RobloxError(`"${placeId}" is not a place ID. It should be a number, or a link such as https://www.roblox.com/games/123.`);
  }
  const { universeId } = await request<{ universeId: number | null }>(
    apiKey,
    "GET",
    `/universes/v1/places/${placeId}/universe`,
  );
  if (!universeId) throw new RobloxError(`Roblox has no place with the ID ${placeId}.`);
  return { apiKey, universeId: String(universeId), placeId };
}

// ---- Running scripts (Luau Execution) ----

export function isFinished(task: { state: string }): boolean {
  return task.state === "COMPLETE" || task.state === "FAILED" || task.state === "CANCELLED";
}

/** The place version a task ran against. Roblox puts it in the task's path. */
export function placeVersion(taskPath: string): number | undefined {
  const match = /\/versions\/(\d+)\//.exec(taskPath);
  return match ? Number(match[1]) : undefined;
}

/**
 * Checks a task path that came from outside before it goes into a URL, so that
 * it can't be used to reach other Roblox APIs.
 */
export function checkTaskPath(taskPath: string): string {
  const path = taskPath.trim().replace(/^\/+/, "");
  if (
    !/^universes\/\d+\/places\/\d+(\/versions\/\d+)?\/(luau-execution-session-tasks|luau-execution-sessions\/[\w-]+\/tasks)\/[\w-]+$/.test(
      path,
    )
  ) {
    throw new RobloxError("That is not a task path. Use the taskPath value returned by run_luau.");
  }
  return path;
}

/** Starts a script on the latest version of the place. */
export async function createTask(config: RobloxConfig, script: string, maxLimitWait = MAX_START_WAIT_MS): Promise<Task> {
  return request<Task>(
    config.apiKey,
    "POST",
    `/cloud/v2/universes/${config.universeId}/places/${config.placeId}/luau-execution-session-tasks`,
    { body: { script, timeout: SCRIPT_TIMEOUT }, permission: LUAU_PERMISSION, maxLimitWait },
  );
}

export async function getTask(apiKey: string, taskPath: string): Promise<Task> {
  return request<Task>(apiKey, "GET", `/cloud/v2/${taskPath}`);
}

/** Polls until the task finishes, or returns it unfinished once maxWaitMs has passed. */
export async function waitForTask(apiKey: string, task: Task, maxWaitMs = MAX_WAIT_MS): Promise<Task> {
  const deadline = Date.now() + maxWaitMs;
  let pause = 1000;
  while (!isFinished(task) && Date.now() + pause < deadline) {
    await sleep(pause);
    // Slow down to one check every 3 seconds. Cloudflare's free plan allows
    // 50 outgoing requests per tool call, and this stays well below that.
    pause = Math.min(pause + 1000, 3000);
    task = await getTask(apiKey, task.path);
  }
  return task;
}

/** Everything the script printed, plus engine warnings and errors. */
export async function getLogs(apiKey: string, taskPath: string): Promise<LogMessage[]> {
  let messages: LogMessage[] = [];
  let pageToken = "";
  // Errors about saving come last, so read every page. The limit is only a safety net.
  for (let count = 0; count < 5; count++) {
    const page = await request<{
      luauExecutionSessionTaskLogs?: { structuredMessages?: LogMessage[] }[];
      nextPageToken?: string;
    }>(apiKey, "GET", `/cloud/v2/${taskPath}/logs?view=STRUCTURED${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`);
    messages = messages.concat(...(page.luauExecutionSessionTaskLogs ?? []).map((chunk) => chunk.structuredMessages ?? []));
    pageToken = page.nextPageToken ?? "";
    if (!pageToken) break;
  }
  return messages;
}

// ---- Creating games ----

/** Creates a new game from a template place. */
export async function createGame(apiKey: string, templatePlaceId: number): Promise<RobloxConfig> {
  const game = await request<{ universeId: number; rootPlaceId: number }>(
    apiKey,
    "POST",
    "/universes/v1/universes/create",
    { body: { templatePlaceId }, permission: "universe:write" },
  );
  return { apiKey, universeId: String(game.universeId), placeId: String(game.rootPlaceId) };
}

/** Renames a place. A game has the same name as its main place. */
export async function renamePlace(config: RobloxConfig, displayName: string): Promise<void> {
  await request(
    config.apiKey,
    "PATCH",
    `/cloud/v2/universes/${config.universeId}/places/${config.placeId}?updateMask=displayName`,
    { body: { displayName }, permission: "universe.place:write" },
  );
}

// ---- Uploading pictures and 3D models (Assets API) ----

export interface AssetFile {
  assetType: "Image" | "Model";
  mimeType: string;
  extension: string;
  bytes: Uint8Array<ArrayBuffer>;
}

export interface UploadedAsset {
  assetId: string;
  /** Roblox reviews every upload: "Approved", "Reviewing" or "Rejected". */
  review: string;
}

/** Uploads a file to the user's account and waits until Roblox gives it an ID. */
export async function uploadAsset(apiKey: string, userId: string, name: string, file: AssetFile): Promise<UploadedAsset> {
  // Docs: https://create.roblox.com/docs/cloud/guides/usage-assets
  const form = new FormData();
  const details = {
    assetType: file.assetType,
    displayName: name,
    description: "Made with Pocket Studio",
    creationContext: { creator: { userId } },
  };
  form.set("request", JSON.stringify(details));
  form.set("fileContent", new Blob([file.bytes], { type: file.mimeType }), `upload.${file.extension}`);

  interface Operation {
    path: string;
    done?: boolean;
    error?: { message?: string };
    response?: { assetId: string | number; moderationResult?: { moderationState?: string } };
  }
  let operation = await request<Operation>(apiKey, "POST", "/assets/v1/assets", { form, permission: ASSET_PERMISSION });
  const id = lastPart(operation.path);
  // Few checks with growing pauses, about 30 seconds in total: Cloudflare's free plan
  // allows 50 outgoing requests per tool call, and several files share them.
  for (const pause of [2000, 3000, 5000, 8000, 12_000]) {
    if (operation.done) break;
    await sleep(pause);
    operation = await request<Operation>(apiKey, "GET", `/assets/v1/operations/${id}`, { permission: ASSET_PERMISSION });
  }
  if (operation.error) throw new RobloxError(`Roblox did not accept the file: ${operation.error.message ?? "no reason given"}`);
  if (!operation.done || !operation.response) {
    throw new RobloxError("Roblox is still working on this file. It may show up later in the Creator Dashboard under Development Items, so check there before uploading it again.");
  }
  return {
    assetId: String(operation.response.assetId),
    review: operation.response.moderationResult?.moderationState ?? "unknown",
  };
}

// ---- Test servers (Game Server API, in beta) ----

interface ServerTask {
  path: string;
  state: string;
  error?: { code?: string; message?: string };
  output?: { results?: unknown[] };
}

/**
 * Starts a private test server, where the game's server scripts really run, then
 * runs a script on it and stops the server again.
 */
export async function runOnTestServer(config: RobloxConfig, script: string, timeoutSeconds: number, maxWaitMs = 180_000): Promise<ServerTask> {
  const giveUp = Date.now() + maxWaitMs;
  const servers = `/game-runtime/v1/universes/${config.universeId}/places/${config.placeId}/game-servers`;
  const server = await request<{ path: string }>(config.apiKey, "POST", servers, {
    body: { serverType: "TEAM_TEST" },
    permission: LUAU_PERMISSION,
  });
  const serverId = lastPart(server.path);

  try {
    // Roblox answers 404 while the server starts up, so keep trying for a while.
    let task: ServerTask | undefined;
    const startDeadline = Date.now() + 45_000;
    while (!task) {
      await sleep(3000);
      try {
        task = await request<ServerTask>(config.apiKey, "POST", `${servers}/${serverId}/tasks`, {
          body: { script, timeoutSeconds },
          permission: LUAU_PERMISSION,
        });
      } catch (error) {
        const starting = error instanceof RobloxError && error.status === 404;
        if (!starting) throw error;
        if (Date.now() > startDeadline) throw new RobloxError("The test server took too long to start. Try again in a minute.");
      }
    }

    const taskId = lastPart(task.path);
    const deadline = Math.min(giveUp, Date.now() + (timeoutSeconds + 15) * 1000);
    while (!isFinished(task)) {
      if (Date.now() > deadline) throw new RobloxError("The test server did not finish in time. Try again with fewer seconds.");
      await sleep(3000);
      task = await request<ServerTask>(config.apiKey, "GET", `${servers}/${serverId}/tasks/${taskId}`, {
        permission: "universe.place.luau-execution-session:read",
      });
    }
    return task;
  } finally {
    // An idle server also stops by itself after three minutes, so a failure here is harmless.
    await request(config.apiKey, "DELETE", `${servers}/${serverId}`).catch(() => {});
  }
}

/** The ID at the end of a path that Roblox sent, checked before it goes into a URL. */
function lastPart(path: string | undefined): string {
  const id = path?.split("/").at(-1) ?? "";
  if (!/^[\w-]+$/.test(id)) throw new RobloxError("Roblox sent an unexpected answer.");
  return id;
}

// ---- Sending requests ----

interface RequestOptions {
  body?: unknown;
  /** Sent instead of a body, to upload a file. */
  form?: FormData;
  /** The API key permission this needs, to mention if Roblox refuses. */
  permission?: string;
  /** How long to wait for a rate limit before giving up, in milliseconds. */
  maxLimitWait?: number;
}

/** Sends one request to Roblox, retrying when that is safe. */
async function request<T>(
  apiKey: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  { body, form, permission = LUAU_PERMISSION, maxLimitWait = MAX_LIMIT_WAIT_MS }: RequestOptions = {},
): Promise<T> {
  if (!apiKey) throw new RobloxError("ROBLOX_API_KEY is not set. Add it in the Cloudflare dashboard, as described in the README.");

  // Sending these twice does no harm. A POST may have started a script or created
  // a game even if the answer got lost, so doing it again could do it twice.
  const repeatable = method !== "POST";
  const maxAttempts = 4;
  const maxLimitedAttempts = 8;
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(BASE_URL + path, {
        method,
        // A form sets its own content type.
        headers: { "x-api-key": apiKey, ...(form ? {} : { "content-type": "application/json" }) },
        body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      if (repeatable && attempt < maxAttempts) {
        await sleep(1000 * attempt);
        continue;
      }
      throw new RobloxError(
        repeatable
          ? "Could not reach Roblox. Try again in a moment."
          : "Lost the connection to Roblox while sending this. It may or may not have gone through: check before doing it again.",
      );
    }

    if (response.ok) return (await response.json().catch(() => ({}))) as T;

    const rateLimited = response.status === 429;
    const canRetry = rateLimited
      ? attempt < maxLimitedAttempts
      : repeatable && response.status >= 500 && attempt < maxAttempts;
    if (canRetry) {
      // Use the wait Roblox asks for, otherwise back off: 2, 4, 8 seconds and so on.
      const asked = rateLimited ? secondsToWait(response) : 0;
      const pause = 1000 * (asked || 2 ** attempt);
      if (waited + pause <= maxLimitWait) {
        waited += pause;
        await response.body?.cancel();
        await sleep(pause);
        continue;
      }
    }
    throw await explainFailure(response, permission);
  }
}

/** The wait that Roblox asks for after a rate limit, or 0 if it doesn't say. */
function secondsToWait(response: Response): number {
  const seconds = Number(response.headers.get("retry-after")) || Number(response.headers.get("x-ratelimit-reset"));
  return seconds > 0 ? seconds : 0;
}

/** Turns a Roblox error response into a message that says what to do about it. */
async function explainFailure(response: Response, permission: string): Promise<RobloxError> {
  const details = (await response.text().catch(() => "")).trim().slice(0, 500);
  const said = details ? ` Roblox said: ${details}` : "";
  const status = response.status;

  if (status === 429) {
    const seconds = secondsToWait(response) || 60;
    return new RobloxError(
      `Roblox's rate limit was reached, so this did NOT run. About 5 scripts can start per minute, and 10 can be unfinished at once. Wait ${seconds} seconds, then try again, and combine several edits into one script where you can.`,
      status,
    );
  }
  if (status === 401) {
    return new RobloxError(
      `Roblox rejected the API key (401). It may be mistyped, expired, disabled, or restricted to certain IP addresses.${said}`,
      status,
    );
  }
  if (status === 403) {
    return new RobloxError(
      `The API key is not allowed to do this (403). In the Creator Dashboard, check that the key has the ${permission} permission and may access this game.${said}`,
      status,
    );
  }
  if (status === 404) {
    return new RobloxError(
      `Roblox could not find that (404). Check the place ID. Task results are deleted after 24 hours.${said}`,
      status,
    );
  }
  return new RobloxError(`Roblox returned an error (${status}).${said}`, status);
}
