// Pictures and 3D models that were made somewhere else, such as in ChatGPT.
//
// There are two ways in:
//   - ChatGPT can hand files to the upload_files tool. It sends a link to each file.
//   - Anyone can use the upload page. Its link is made by the same tool, and it works
//     for an hour without signing in, so that it opens in any browser on the phone.
//
// Every upload is remembered, so that Claude can use what ChatGPT made.

import { isAllowedUser } from "./allowlist.ts";
import { MAX_TOTAL_BYTES, MB, nameFor, readFile, TOO_LARGE } from "./files.ts";
import { escapeHtml, html, htmlPage, page } from "./pages.ts";
import { checkKey, RobloxError, uploadAsset, type AssetFile } from "./roblox.ts";

export const MAX_FILES = 4;

const LINK_LIFETIME_MS = 60 * 60 * 1000;
const PREFIX = "upload:";

export interface Upload {
  name: string;
  type: AssetFile["assetType"];
  assetId: string;
  /** Roblox's review when it was uploaded: "Approved", "Reviewing" or "Rejected". */
  review: string;
}
export type UploadResult = Upload | { name: string; error: string };

// ---- Uploading ----

/** Something to upload. Reading it may fail, and then only this file is reported as failed. */
export interface Source {
  name: string;
  read: () => Promise<AssetFile>;
}

/** Uploads everything at once. One file that fails must not hide the IDs of the others. */
export async function uploadAll(env: Cloudflare.Env, sources: Source[]): Promise<UploadResult[]> {
  const apiKey = env.ROBLOX_API_KEY;
  const { userId, problems } = await checkKey(apiKey);
  if (!userId) throw new RobloxError(`The Roblox key doesn't work, so nothing was uploaded. ${problems.join(" ")}`);

  const uploads = sources.map(async ({ name, read }, index): Promise<UploadResult> => {
    try {
      const file = await read();
      const upload: Upload = { name, type: file.assetType, ...(await uploadAsset(apiKey, userId, name, file)) };
      // The upload worked, so a problem with remembering it is not worth an error.
      await rememberUpload(env.OAUTH_KV, upload, index).catch((error) => console.error("Could not remember an upload:", error));
      return upload;
    } catch (error) {
      if (!(error instanceof RobloxError)) console.error("Upload failed:", error);
      return { name, error: error instanceof RobloxError ? error.message : "Something went wrong. Try again." };
    }
  });
  return Promise.all(uploads);
}

// ---- Remembering uploads ----

async function rememberUpload(storage: KVNamespace, upload: Upload, index: number): Promise<void> {
  // Storage lists keys in alphabetical order, so counting down puts the newest first.
  const order = String(1e14 - Date.now() * 10 - index);
  await storage.put(`${PREFIX}${order}:${upload.assetId}`, "", { metadata: upload });
}

/** The newest uploads first. */
export async function listUploads(storage: KVNamespace): Promise<Upload[]> {
  const { keys } = await storage.list<Upload>({ prefix: PREFIX, limit: 50 });
  return keys.flatMap((key) => (key.metadata ? [key.metadata] : []));
}

// ---- The upload page ----

/** Makes a link to the upload page. It carries a signature, so nobody can make their own. */
export async function uploadLink(env: Cloudflare.Env, origin: string, login: string): Promise<string> {
  const ticket = `${Date.now() + LINK_LIFETIME_MS}.${login}`;
  const signature = await crypto.subtle.sign("HMAC", await signingKey(env), ticketBytes(ticket));
  const hex = [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${origin}/upload?ticket=${ticket}.${hex}`;
}

/** True if the link is real, still fresh, and made for someone who may still use this server. */
async function isValidTicket(env: Cloudflare.Env, signed: string): Promise<boolean> {
  const [, ticket, expires, login, hex] = /^((\d+)\.([\w-]+))\.([\da-f]{64})$/.exec(signed) ?? [];
  if (!ticket || !hex || Number(expires) < Date.now() || !isAllowedUser(env.ALLOWED_GITHUB_USERS, login)) return false;
  const signature = Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", await signingKey(env), signature, ticketBytes(ticket));
}

// Only this server knows the Roblox key, so it doubles as the secret for signing.
// It can't be worked out from a signature.
const signingKey = (env: Cloudflare.Env) =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(env.ROBLOX_API_KEY.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const ticketBytes = (ticket: string) => new TextEncoder().encode(`pocket-studio upload link ${ticket}`);

/** Shows the upload page, and takes the files that are sent from it. */
export async function uploadPage(request: Request, env: Cloudflare.Env): Promise<Response> {
  // The link works like a password, so keep it out of other sites and caches.
  const headers = () => new Headers({ "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" });
  const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
  if (!env.ROBLOX_API_KEY?.trim() || !(await isValidTicket(env, ticket))) {
    return page("This link has expired", "Upload links work for one hour. Go back to your chat and ask for a new upload link.", 403, headers());
  }
  if (request.method === "GET") return htmlPage(html("Upload to Roblox", uploadForm()), 200, headers());

  const problem = (text: string, status = 400) =>
    htmlPage(html("Nothing was uploaded", `<p>${escapeHtml(text)}</p>${uploadForm()}`), status, headers());
  // A little more than the files themselves, for the rest of the form.
  if (Number(request.headers.get("Content-Length")) > MAX_TOTAL_BYTES + MB) {
    await request.body?.cancel();
    return problem(TOO_LARGE, 413);
  }
  const form = await request.formData();
  // A form without a chosen file still sends one empty file.
  const files = form.getAll("files").filter((file): file is File => typeof file !== "string" && file.size > 0);
  if (files.length === 0) return problem("Choose a file first.");
  if (files.length > MAX_FILES) return problem(`Choose up to ${MAX_FILES} files at a time.`);

  const given = String(form.get("name") ?? "").trim();
  const sources = files.map((file, index) => ({
    name: nameFor(given && files.length > 1 ? `${given.slice(0, 45)} ${index + 1}` : given, file.name),
    read: async () => readFile(new Uint8Array(await file.arrayBuffer())),
  }));
  try {
    return htmlPage(html("Upload finished", uploadReport(await uploadAll(env, sources))), 200, headers());
  } catch (error) {
    if (error instanceof RobloxError) return problem(error.message, 502);
    throw error;
  }
}

// There is no list of allowed file types on the button, because iPhones then gray out .glb files.
const uploadForm = () => `<form method="post" enctype="multipart/form-data">
  <p><label>3D models (.glb, .fbx, .gltf) or pictures (PNG, JPEG)<br><input type="file" name="files" multiple required></label></p>
  <p><label>Name (optional)<br><input name="name" maxlength="50" placeholder="Dragon"></label></p>
  <button>Upload</button>
</form>
<p>After you tap Upload, keep this page open. It can take up to a minute.</p>
<p><small>The files go to your own Roblox account, up to ${MAX_FILES} at a time. Roblox reviews everything, so only upload what follows its rules.</small></p>`;

function uploadReport(results: UploadResult[]): string {
  const items = results.map((result) =>
    "error" in result
      ? `<li><strong>${escapeHtml(result.name)}</strong> was not uploaded. ${escapeHtml(result.error)}</li>`
      : `<li><strong>${escapeHtml(result.name)}</strong> is in your Roblox account as ${describe(result)}.</li>`,
  );
  const uploaded = results.filter((result) => !("error" in result)) as Upload[];
  const message = `Use Pocket Studio to put my upload in the game: ${uploaded.map((upload) => `${upload.name} (${describe(upload)})`).join(", ")}`;
  return `<ul>${items.join("")}</ul>
${uploaded.length > 0 ? `<p>Go back to your chat with Claude or ChatGPT and say:</p><p><code>${escapeHtml(message)}</code></p>` : ""}
<h2>Upload something else</h2>${uploadForm()}`;
}

const describe = (upload: Upload) => `${upload.type === "Model" ? "model" : "picture"} ${upload.assetId}`;
