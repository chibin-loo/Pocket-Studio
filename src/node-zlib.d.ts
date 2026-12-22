// The parts of Node's zlib that Cloudflare provides and we use. Node's own types can't be
// loaded next to Cloudflare's, because the two disagree about things such as fetch.
declare module "node:zlib" {
  export function deflateSync(data: Uint8Array): Uint8Array;
  export function crc32(data: Uint8Array): number;
}
