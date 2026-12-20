// A small client for Roblox's Open Cloud "Luau Execution" API.
// Docs: https://create.roblox.com/docs/cloud/reference/features/luau-execution
//
// The flow is: create a task, poll it until it finishes, then fetch its logs.

const BASE_URL = "https://apis.roblox.com/cloud/v2";

/** Roblox's maximum run time for one script. */
const SCRIPT_TIMEOUT = "300s";

/** How long a tool call waits for a script before telling Claude to check back later. */
const MAX_WAIT_MS = 60_000;

/** The longest single pause before retrying a request that Roblox turned away. */
const MAX_RETRY_PAUSE_MS = 20_000;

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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function isFinished(task: Task): boolean {
  return task.state === "COMPLETE" || task.state === "FAILED" || task.state === "CANCELLED";
}

/** The place version a task ran against. Roblox puts it in the task's path. */
export function placeVersion(taskPath: string): number | undefined {
  const match = /\/versions\/(\d+)\//.exec(taskPath);
  return match ? Number(match[1]) : undefined;
}

/**
 * Checks a task path that came from outside before it goes into a URL. It must be a
 * task of the configured place, so this can't be used to reach other Roblox APIs.
 */
export function checkTaskPath(config: RobloxConfig, taskPath: string): string {
  const path = taskPath.trim().replace(/^\/+/, "");
  const match =
    /^universes\/(\d+)\/places\/(\d+)(?:\/versions\/\d+)?\/(?:luau-execution-session-tasks|luau-execution-sessions\/[\w-]+\/tasks)\/[\w-]+$/.exec(
      path,
    );
  if (!match) {
    throw new RobloxError("That is not a task path. Use the taskPath value returned by run_luau.");
  }
  if (match[1] !== config.universeId || match[2] !== config.placeId) {
    throw new RobloxError("That task belongs to a different place from the one this server is set up for.");
  }
  return path;
}

/** Starts a script on the latest version of the place. */
export async function createTask(config: RobloxConfig, script: string): Promise<Task> {
  for (const [name, value] of [
    ["ROBLOX_UNIVERSE_ID", config.universeId],
    ["ROBLOX_PLACE_ID", config.placeId],
  ]) {
    if (!/^\d+$/.test(value ?? "")) {
      throw new RobloxError(`${name} is missing or is not a number. Set it in wrangler.jsonc, then deploy again.`);
    }
  }
  return request<Task>(
    config,
    "POST",
    `universes/${config.universeId}/places/${config.placeId}/luau-execution-session-tasks`,
    { script, timeout: SCRIPT_TIMEOUT },
  );
}

export async function getTask(config: RobloxConfig, taskPath: string): Promise<Task> {
  return request<Task>(config, "GET", taskPath);
}

/** Polls until the task finishes, or returns it unfinished once maxWaitMs has passed. */
export async function waitForTask(config: RobloxConfig, task: Task, maxWaitMs = MAX_WAIT_MS): Promise<Task> {
  const deadline = Date.now() + maxWaitMs;
  let pause = 1000;
  while (!isFinished(task) && Date.now() + pause < deadline) {
    await sleep(pause);
    // Slow down to one check every 3 seconds. Cloudflare's free plan allows
    // 50 outgoing requests per tool call, and this stays well below that.
    pause = Math.min(pause + 1000, 3000);
    task = await getTask(config, task.path);
  }
  return task;
}

/** Everything the script printed, plus engine warnings and errors. */
export async function getLogs(config: RobloxConfig, taskPath: string): Promise<LogMessage[]> {
  const page = await request<{
    luauExecutionSessionTaskLogs?: { structuredMessages?: LogMessage[] }[];
  }>(config, "GET", `${taskPath}/logs?view=STRUCTURED`);
  return (page.luauExecutionSessionTaskLogs ?? []).flatMap((chunk) => chunk.structuredMessages ?? []);
}

/** Sends one request to Roblox, retrying when that is safe. */
async function request<T>(config: RobloxConfig, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  if (!config.apiKey) {
    throw new RobloxError("ROBLOX_API_KEY is not set. Run: npx wrangler secret put ROBLOX_API_KEY");
  }

  const maxAttempts = 4;
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/${path}`, {
        method,
        headers: { "x-api-key": config.apiKey, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      // No answer. Reading again is harmless, but a POST may have started the
      // script, so sending it twice could apply the same edit twice.
      if (method === "GET" && attempt < maxAttempts) {
        await sleep(1000 * attempt);
        continue;
      }
      throw new RobloxError(
        method === "GET"
          ? "Could not reach Roblox. Try again in a moment."
          : "Lost the connection to Roblox while starting the script. It may or may not have run: check the place before running it again.",
      );
    }

    if (response.ok) return (await response.json()) as T;

    const rateLimited = response.status === 429;
    const canRetry = rateLimited || (method === "GET" && response.status >= 500);
    if (canRetry && attempt < maxAttempts) {
      // Use the wait Roblox asks for, otherwise back off: 2, 4, then 8 seconds.
      const retryAfter = Number(response.headers.get("retry-after"));
      const pause = retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
      if (pause <= MAX_RETRY_PAUSE_MS) {
        await response.body?.cancel();
        await sleep(pause);
        continue;
      }
    }
    throw await explainFailure(response);
  }
}

/** Turns a Roblox error response into a message that says what to do about it. */
async function explainFailure(response: Response): Promise<RobloxError> {
  const details = (await response.text().catch(() => "")).trim().slice(0, 500);
  const said = details ? ` Roblox said: ${details}` : "";
  const status = response.status;

  if (status === 429) {
    const seconds = Number(response.headers.get("retry-after")) || 60;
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
      `The API key is not allowed to do this (403). In the Creator Dashboard, check that it has the universe.place.luau-execution-session:write permission for this experience.${said}`,
      status,
    );
  }
  if (status === 404) {
    return new RobloxError(
      `Roblox could not find that (404). Check ROBLOX_UNIVERSE_ID and ROBLOX_PLACE_ID. Task results are deleted after 24 hours.${said}`,
      status,
    );
  }
  return new RobloxError(`Roblox returned an error (${status}).${said}`, status);
}
