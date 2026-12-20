// The settings and secrets this Worker expects. See the README.
declare namespace Cloudflare {
  interface Env {
    // Set on the deploy page, in the Cloudflare dashboard, or with
    // "npx wrangler secret put <NAME>".
    ROBLOX_API_KEY: string;
    ALLOWED_GITHUB_USERS: string;

    // Optional: the place to use when Claude doesn't name one. The universe ID is
    // looked up from the place ID if it is missing.
    ROBLOX_PLACE_ID?: string;
    ROBLOX_UNIVERSE_ID?: string;

    // Optional: your own GitHub sign-in app, instead of the one made during setup.
    GITHUB_CLIENT_ID?: string;
    GITHUB_CLIENT_SECRET?: string;

    // Storage for sign-in sessions, the GitHub app and the list of games
    OAUTH_KV: KVNamespace;

    // Added to each request by the OAuth library
    OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers;
  }
}
