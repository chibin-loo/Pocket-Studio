// Reads files for an upload: checks what they are, and downloads them if needed.

import { RobloxError, type AssetFile } from "./roblox.ts";

export const MB = 1024 * 1024;
/** Roblox's limit for one file. */
const MAX_FILE_BYTES = 20 * MB;
/** The files of one upload are in memory together, and Cloudflare allows 128 MB for everything. */
export const MAX_TOTAL_BYTES = 40 * MB;
export const TOO_LARGE = "The files are too large. One file can be up to 20 MB, and all files together up to 40 MB.";

/** Works out what a file is from its content, because names and types are often missing or wrong. */
export function readFile(bytes: Uint8Array<ArrayBuffer>): AssetFile {
  const start = String.fromCharCode(...bytes.subarray(0, 32));
  const image = (mimeType: string, extension: string): AssetFile => ({ assetType: "Image", mimeType, extension, bytes });
  const model = (mimeType: string, extension: string): AssetFile => ({ assetType: "Model", mimeType, extension, bytes });

  if (bytes.length === 0) throw new RobloxError("The file is empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new RobloxError("The file is larger than 20 MB, which is the most Roblox accepts.");
  if (start.startsWith("\x89PNG")) return image("image/png", "png");
  if (start.startsWith("\xff\xd8\xff")) return image("image/jpeg", "jpg");
  if (start.startsWith("BM")) return image("image/bmp", "bmp");
  if (start.startsWith("glTF")) return model("model/gltf-binary", "glb");
  if (start.startsWith("Kaydara FBX Binary")) return model("model/fbx", "fbx");
  if (/^(\xef\xbb\xbf)?\s*\{/.test(start)) {
    const text = new TextDecoder().decode(bytes);
    if (/"asset"\s*:/.test(text)) {
      if (/"uri"\s*:\s*"(?!data:)/.test(text)) {
        throw new RobloxError("This .gltf file keeps parts of the model in other files. Export the model as one .glb file instead.");
      }
      return model("model/gltf+json", "gltf");
    }
  }
  if (/^RIFF[^]{4}WEBP/.test(start) || start.startsWith("GIF8") || /^[^]{4}ftyp/.test(start)) {
    throw new RobloxError("Roblox doesn't accept this kind of picture (WebP, GIF or HEIC). Save it as PNG or JPEG. On a phone, taking a screenshot of the picture usually works.");
  }
  if (start.startsWith("PK\x03\x04")) throw new RobloxError("This is a zip file. Open it, then upload the .glb or .fbx file inside.");
  throw new RobloxError("Roblox can't use this file. 3D models must be .glb, .fbx or .gltf, and pictures must be PNG or JPEG.");
}

/** A tidy name for a file: what the user called it, or else the file's own name. */
export function nameFor(given: string | undefined, fileName: string | undefined): string {
  const name = given?.trim() || (fileName ?? "").replace(/^.*[\\/]/, "").replace(/\.\w{2,5}$/, "").replaceAll("_", " ").trim();
  return [...(name || "Upload")].slice(0, 50).join("");
}

/** Downloads files one after the other, and stops before they fill up the memory. */
export function downloader(): (link: string) => Promise<AssetFile> {
  let left = MAX_TOTAL_BYTES;
  let previous: Promise<unknown> = Promise.resolve();
  return (link) => {
    const file = previous.then(async () => {
      const bytes = await download(link, Math.min(left, MAX_FILE_BYTES));
      left -= bytes.length;
      return readFile(bytes);
    });
    previous = file.catch(() => {});
    return file;
  };
}

async function download(link: string, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!URL.canParse(link) || new URL(link).protocol !== "https:") {
    // ChatGPT sometimes sends the file's path on its own computer, such as /mnt/data/pet.glb.
    throw new RobloxError(
      "This is not an https:// link, so the file itself didn't arrive. Pass the file from the chat, not its path. If that doesn't work, call upload_files without files, and give the user the upload link and the file to save.",
    );
  }
  let response: Response;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  try {
    response = await fetch(link, { signal: AbortSignal.timeout(20_000) });
    if (response.ok && response.body) {
      // Reading it in one go takes much less processing time, but is only safe if the size is known.
      const announced = Number(response.headers.get("Content-Length"));
      if (announced > maxBytes) throw new RobloxError(TOO_LARGE);
      if (announced > 0 && !response.headers.has("Content-Encoding")) return new Uint8Array(await response.arrayBuffer());
      let size = 0;
      for await (const part of response.body as ReadableStream<Uint8Array<ArrayBuffer>>) {
        size += part.length;
        if (size > maxBytes) throw new RobloxError(TOO_LARGE);
        parts.push(part);
      }
      return new Uint8Array(await new Blob(parts).arrayBuffer());
    }
  } catch (error) {
    if (error instanceof RobloxError) throw error;
    throw new RobloxError("Could not download the file. Try again, or use an upload link.");
  }
  await response.body?.cancel();
  throw new RobloxError(`Could not download the file (${response.status}). Its link may have expired. Try again, or use an upload link.`);
}
