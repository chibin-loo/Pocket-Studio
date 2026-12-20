// The sign-in pages. Only people in ALLOWED_GITHUB_USERS get through.
//
// How connecting works:
//   1. Claude sends the user's browser to /authorize.
//   2. We show a page asking whether to connect Claude.
//   3. On "Allow", GitHub signs the user in and sends them back to /callback.
//   4. We check the username against the list, and only then let Claude in.
//
// The OAuth library handles the security details: tokens, one-time codes, and
// cookies that tie each step to the same browser.

import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  type ConsentDescription,
} from "@cloudflare/workers-oauth-provider";
import { isAllowedUser } from "./allowlist.ts";

/**
 * The only addresses that access can be sent to, so that another site can't trick
 * you into connecting it. claude.ai is the one Claude uses, and covers the mobile app.
 */
const ALLOWED_REDIRECTS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];

/** What we remember about the signed-in user. It is stored encrypted. */
export interface UserProps {
  login: string;
}

/** Turns away apps that aren't Claude when they try to register. */
export function rejectUnknownApps({ clientMetadata }: { clientMetadata: Record<string, unknown> }) {
  const redirects = clientMetadata.redirect_uris;
  if (Array.isArray(redirects) && redirects.length > 0 && redirects.every((uri) => ALLOWED_REDIRECTS.includes(uri))) {
    return undefined; // allowed
  }
  return { code: "invalid_redirect_uri", description: "This server only accepts connections from Claude." };
}

/** Handles every page except /mcp and the endpoints the OAuth library provides. */
export const signInPages = {
  async fetch(request: Request, env: Cloudflare.Env): Promise<Response> {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    try {
      if (route === "GET /authorize") return await showConsentPage(request, env);
      if (route === "POST /authorize") return await handleConsent(request, env);
      if (route === "GET /callback") return await handleGitHubCallback(request, env);
      if (route === "GET /") {
        return page("Pocket Studio is running", "Add this address, ending in /mcp, as a custom connector in Claude.");
      }
      return page("Not found", "There is nothing at this address.", 404);
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
      if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
        return page("Could not connect", "This sign-in link is invalid or has expired. Go back to Claude and try again.", 400);
      }
      console.error("Sign-in failed:", error);
      return page("Something went wrong", "Go back to Claude and try again.", 500);
    }
  },
};

async function showConsentPage(request: Request, env: Cloudflare.Env): Promise<Response> {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return page("Setup is not finished", "Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, as described in the README.", 500);
  }
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  if (!ALLOWED_REDIRECTS.includes(authRequest.redirectUri)) {
    return page("Could not connect", "This server only accepts connections from Claude.", 400);
  }
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  consent.headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(consentPage(details, consent.handle), { headers: consent.headers });
}

async function handleConsent(request: Request, env: Cloudflare.Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get("handle"));
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }

  const approved = await oauth.approveConsent(request, handle);
  // The verifier proves to GitHub that the same server starts and finishes the sign-in (PKCE).
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { verifier },
    headers: approved.headers,
  });

  const github = new URL("https://github.com/login/oauth/authorize");
  github.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: callbackUrl(request),
    state,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
    // No "scope": we only need the public username.
  }).toString();
  headers.set("Location", github.href);
  return new Response(null, { status: 302, headers });
}

async function handleGitHubCallback(request: Request, env: Cloudflare.Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const { request: authRequest, data, headers } = await oauth.finishUpstream<{ verifier: string }>(request);

  const code = new URL(request.url).searchParams.get("code");
  if (!code) {
    // The user pressed Cancel on GitHub.
    headers.set("Location", authorizationErrorRedirect(authRequest, "access_denied"));
    return new Response(null, { status: 302, headers });
  }

  const user = await getGitHubUser(request, env, code, data.verifier);
  if (!isAllowedUser(env.ALLOWED_GITHUB_USERS, user.login)) {
    return page(
      "Not allowed",
      `The GitHub account "${user.login}" may not use this server. If this is your server, add the username to ALLOWED_GITHUB_USERS and deploy again.`,
      403,
      headers,
    );
  }

  const props: UserProps = { login: user.login };
  const { redirectTo } = await oauth.completeAuthorization({
    request: authRequest,
    userId: String(user.id),
    metadata: {},
    scope: authRequest.scope,
    props,
  });
  headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers });
}

/** Exchanges GitHub's one-time code for the user's identity. The GitHub token is not kept. */
async function getGitHubUser(request: Request, env: Cloudflare.Env, code: string, verifier: string) {
  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl(request),
      code_verifier: verifier,
    }),
  });
  const token = (await tokenResponse.json()) as { access_token?: string; error?: string };
  if (!token.access_token) {
    throw new Error(`GitHub did not accept the sign-in (${token.error ?? tokenResponse.status}). Check GITHUB_CLIENT_SECRET.`);
  }

  const userResponse = await fetch("https://api.github.com/user", {
    headers: {
      authorization: `Bearer ${token.access_token}`,
      accept: "application/vnd.github+json",
      "user-agent": "pocket-studio",
    },
  });
  if (!userResponse.ok) throw new Error(`GitHub did not return the user (${userResponse.status}).`);
  return (await userResponse.json()) as { id: number; login: string };
}

const callbackUrl = (request: Request) => new URL("/callback", request.url).href;

async function sha256Base64Url(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return btoa(String.fromCharCode(...hash)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// ---- Pages ----

/** Makes text safe to put in a page. Names sent by other apps must always go through this. */
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function html(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 1rem/1.5 system-ui, sans-serif; max-width: 30rem; margin: 15vh auto; padding: 0 1.25rem; }
  h1 { font-size: 1.4rem; }
  button { font: inherit; padding: .6rem 1.4rem; margin-right: .5rem; cursor: pointer; }
</style>
<h1>${escapeHtml(title)}</h1>
${body}
</html>`;
}

function page(title: string, text: string, status = 200, headers = new Headers()): Response {
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(html(title, `<p>${escapeHtml(text)}</p>`), { status, headers });
}

function consentPage(details: ConsentDescription, handle: string): string {
  return html(
    `Let ${details.clientName} edit your Roblox place?`,
    `<p>It will be able to run scripts in your place and save changes to it.</p>
<p>Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>. Only continue if you just started connecting this from Claude.</p>
<form method="post">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <button name="decision" value="approve">Allow</button>
  <button name="decision" value="deny">Cancel</button>
</form>`,
  );
}
