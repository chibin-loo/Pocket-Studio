// Turns a Roblox task into the answer that Claude sees.

import { SAVE_REPORT_KEY } from "./luau.ts";
import { getLogs, isFinished, placeVersion, type LogMessage, type Task } from "./roblox.ts";

const MAX_LOG_CHARS = 20_000;
const MAX_RESULT_CHARS = 100_000;

export interface SaveOutcome {
  saved: boolean;
  message: string;
}

/** What withSave() in luau.ts reports. */
interface SaveReport {
  ok?: boolean;
  error?: string;
  brokenScripts?: string[];
}

const SAVE_HELP =
  'Common causes: "Allow place to be updated using Save Place API" is turned off in the place\'s Permissions page in the Creator Dashboard, someone has the place open in a Team Create session in Studio, or the place is larger than about 8 MB.';

/**
 * Works out whether a save really happened. Roblox can report success even when the
 * upload failed, and then the only sign is an error in the logs, so we check both.
 */
export function readSaveOutcome(report: SaveReport, logs: LogMessage[] | undefined): SaveOutcome {
  if (report.brokenScripts) {
    return {
      saved: false,
      message: `NOT saved, because these scripts have syntax errors: ${report.brokenScripts.join(", ")}. The logs show the line numbers. None of the changes were kept, so fix the code and run everything again.`,
    };
  }
  if (!report.ok) {
    return { saved: false, message: `NOT saved. Roblox said: ${report.error ?? "unknown error"}. ${SAVE_HELP}` };
  }
  const uploadError = logs?.find((log) =>
    /AssetUpload failed|Form data is null|asset create call failed/i.test(log.message ?? ""),
  );
  if (uploadError) {
    return { saved: false, message: `NOT saved. Roblox said: ${uploadError.message}. ${SAVE_HELP}` };
  }
  if (!logs) {
    return {
      saved: true,
      message: "Roblox accepted the save, but the logs could not be read to rule out an upload error.",
    };
  }
  return {
    saved: true,
    message: "Saved as a new place version. The next task should show a higher placeVersion.",
  };
}

export interface TaskSummary {
  taskPath: string;
  state: string;
  placeVersion?: number;
  returnValues?: unknown[];
  error?: { code?: string; message?: string };
  save?: SaveOutcome;
  logs?: string[];
  note?: string;
}

/** Collects the state, return values, save outcome and logs of a task. */
export async function summarize(apiKey: string, task: Task): Promise<TaskSummary> {
  const summary: TaskSummary = { taskPath: task.path, state: task.state, placeVersion: placeVersion(task.path) };

  if (!isFinished(task)) {
    summary.note =
      "Still running. Call get_task with this taskPath, which waits up to a minute for it to finish. Do not run the script again, or its edits could be applied twice.";
    return summary;
  }

  let logs: LogMessage[] | undefined;
  try {
    logs = await getLogs(apiKey, task.path);
    summary.logs = formatLogs(logs);
  } catch (error) {
    // The result matters more than the logs, so still return it.
    summary.note = `Could not fetch the logs: ${error instanceof Error ? error.message : "unknown error"}`;
  }

  if (task.state !== "COMPLETE") {
    summary.error = task.error ?? { message: "The task was cancelled." };
    summary.note = [
      summary.note,
      task.error?.code === "SCRIPT_ERROR"
        ? "The script stopped at this error, so a save requested with save=true did not happen."
        : "If a save was requested, it may or may not have happened. Check with inspect_place before running this again.",
    ]
      .filter(Boolean)
      .join(" ");
    return summary;
  }

  const results = [...(task.output?.results ?? [])];
  const first = results[0];
  if (typeof first === "object" && first !== null && SAVE_REPORT_KEY in first) {
    // Added by withSave() in luau.ts. The script's own results come after it.
    results.shift();
    summary.save = readSaveOutcome((first as Record<string, SaveReport>)[SAVE_REPORT_KEY]!, logs);
  }
  summary.returnValues = results;
  return summary;
}

/** True when Claude should treat the result as a failure. */
export function isFailure(summary: TaskSummary): boolean {
  return summary.error !== undefined || summary.save?.saved === false;
}

/**
 * Writes the summary as JSON, cutting off return values that are too long to read.
 * There are no line breaks or indents, because they use up the user's Claude limits.
 */
export function formatSummary(summary: TaskSummary): string {
  const values = JSON.stringify(summary.returnValues ?? []);
  if (values.length <= MAX_RESULT_CHARS) return JSON.stringify(summary);
  return JSON.stringify({
    ...summary,
    returnValues: `${values.slice(0, MAX_RESULT_CHARS)}... (TRUNCATED: ${values.length} characters in total. Return less data.)`,
  });
}

/** Test servers return text, so unpack the JSON that playtestScript() in luau.ts sent. */
export function formatPlaytest(result: unknown): string {
  let value = result;
  try {
    // Roblox may put quotes around text results, which makes it JSON inside JSON.
    for (let layer = 0; layer < 2 && typeof value === "string"; layer++) value = JSON.parse(value);
  } catch {
    return String(result);
  }
  return JSON.stringify(value ?? null);
}

function formatLogs(logs: LogMessage[]): string[] {
  const lines = logs.map((log) => {
    const isProblem = log.messageType === "WARNING" || log.messageType === "ERROR";
    return isProblem ? `${log.messageType}: ${log.message ?? ""}` : (log.message ?? "");
  });
  // Keep the newest lines, because errors are usually at the end.
  const kept: string[] = [];
  let length = 0;
  for (const line of lines.reverse()) {
    length += line.length;
    if (length > MAX_LOG_CHARS) {
      kept.push("(earlier logs were left out)");
      break;
    }
    kept.push(line);
  }
  return kept.reverse();
}
