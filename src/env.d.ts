// The settings and secrets this Worker expects. See wrangler.jsonc and the README.
declare namespace Cloudflare {
  interface Env {
    // Secrets, set with "npx wrangler secret put <NAME>"
    ROBLOX_API_KEY: string;
    GITHUB_CLIENT_ID: string;
    GITHUB_CLIENT_SECRET: string;

    // Settings, from "vars" in wrangler.jsonc
    ROBLOX_UNIVERSE_ID: string;
    ROBLOX_PLACE_ID: string;
    ALLOWED_GITHUB_USERS: string;

    // Storage for sign-in sessions
    OAUTH_KV: KVNamespace;

    // Added to each request by the OAuth library
    OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers;
  }
}
