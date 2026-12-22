// The entry point. The OAuth library sits in front of everything: a request only
// reaches the MCP tools at /mcp if it carries a valid sign-in token.

import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { isAllowedUser } from "./allowlist.ts";
import { rejectUnknownApps, signInPages, type UserProps } from "./auth.ts";
import { createServer } from "./tools.ts";

const DAY = 24 * 60 * 60;


const mcpEndpoint = {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext): Promise<Response> {
    // Check the list on every request, so removing someone from
    // ALLOWED_GITHUB_USERS locks them out right away.
    const user = ctx.props as UserProps | undefined;
    if (!isAllowedUser(env.ALLOWED_GITHUB_USERS, user?.login)) {
      return new Response("This GitHub account is not allowed to use this server.", { status: 403 });
    }
    // The tools need these to make links to the upload page.
    const caller = { login: user!.login, origin: new URL(request.url).origin };
    return createMcpHandler(() => createServer(caller))(request, env, ctx);
  },
};

function createOAuthProvider(origin: string) {
  return new OAuthProvider<Cloudflare.Env>({
    apiRoute: "/mcp",
    apiHandler: mcpEndpoint,
    defaultHandler: signInPages,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    // Claude and ChatGPT register themselves here the first time you connect.
    clientRegistrationEndpoint: "/register",
    clientRegistrationCallback: rejectUnknownApps,
    clientRegistrationTTL: undefined, // a registration never expires by itself
    // Tells ChatGPT that it can stay signed in.
    scopesSupported: ["offline_access"],
    // You stay signed in as long as you use the connector at least every 30 days.
    refreshTokenTTL: 30 * DAY,
    refreshTokenIdleTTL: 30 * DAY,
    // Tokens only work for this exact address.
    resourceMetadata: { resource: `${origin}/mcp`, resource_name: "Pocket Studio" },
  });
}

// The address comes from the request, so there is no URL to configure.
let provider: { origin: string; oauth: OAuthProvider<Cloudflare.Env> } | undefined;

export default {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol === "http:" && !isLocal) {
      url.protocol = "https:";
      return Response.redirect(url.href, 301);
    }
    if (provider?.origin !== url.origin) {
      provider = { origin: url.origin, oauth: createOAuthProvider(url.origin) };
    }
    return provider.oauth.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
