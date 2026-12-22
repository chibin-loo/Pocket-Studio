// The sign-in pages. Only people in ALLOWED_GITHUB_USERS get through.
//
// How connecting works:
//   1. Claude or ChatGPT sends the user's browser to /authorize.
//   2. We show a page asking whether to connect it.
//   3. On "Allow", GitHub signs the user in and sends them back to /callback.
//   4. We check the username against the list, and only then let the app in.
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
import { escapeHtml, html, htmlPage, page } from "./pages.ts";
import { finishGitHubSetup, getGitHubApp, showGitHubSetup, showNextStep, type GitHubApp } from "./setup.ts";
import { uploadPage } from "./uploads.ts";

/**
 * The only addresses that access can be sent to, so that another site can't trick
 * you into connecting it. claude.ai is the one Claude uses, and covers the mobile app.
 */
const ALLOWED_REDIRECTS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
  "https://chatgpt.com/connector_platform_oauth_redirect",
];
/**
 * ChatGPT may also use an address with an ID that is different for each connection.
 * Docs: https://developers.openai.com/apps-sdk/build/auth#redirect-url
 */
const CHATGPT_REDIRECT = /^https:\/\/chatgpt\.com\/connector\/oauth\/[\w-]+$/;

export const isAllowedRedirect = (uri: unknown): boolean =>
  typeof uri === "string" && (ALLOWED_REDIRECTS.includes(uri) || CHATGPT_REDIRECT.test(uri));

const ONLY_KNOWN_APPS = "This server only accepts connections from Claude and ChatGPT.";

/** What we remember about the signed-in user. It is stored encrypted. */
export interface UserProps {
  login: string;
  /** The app that this sign-in belongs to. Missing in sign-ins from before ChatGPT was supported. */
  app?: "claude" | "chatgpt";
}

/** Turns away apps other than Claude and ChatGPT when they try to register. */
export function rejectUnknownApps({ clientMetadata }: { clientMetadata: Record<string, unknown> }) {
  const redirects = clientMetadata.redirect_uris;
  if (Array.isArray(redirects) && redirects.length > 0 && redirects.every(isAllowedRedirect)) {
    return undefined; // allowed
  }
  return { code: "invalid_redirect_uri", description: ONLY_KNOWN_APPS };
}

/** Handles every page except /mcp and the endpoints the OAuth library provides. */
export const signInPages = {
  async fetch(request: Request, env: Cloudflare.Env): Promise<Response> {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    try {
      if (route === "GET /authorize") return await showConsentPage(request, env);
      if (route === "POST /authorize") return await handleConsent(request, env);
      if (route === "GET /callback") return await handleGitHubCallback(request, env);
      if (route === "GET /setup") return showGitHubSetup(request, env);
      if (route === "GET /setup/done") return await finishGitHubSetup(request, env);
      if (route === "GET /upload" || route === "POST /upload") return await uploadPage(request, env);
      if (route === "GET /") return await showNextStep(request, env);
      return page("Not found", "There is nothing at this address.", 404);
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
      if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
        return page("Could not connect", "This sign-in link is invalid or has expired. Go back to Claude or ChatGPT and try again.", 400);
      }
      console.error("Page failed:", error);
      return page("Something went wrong", "Go back to your chat and try again.", 500);
    }
  },
};

async function showConsentPage(request: Request, env: Cloudflare.Env): Promise<Response> {
  if (!(await getGitHubApp(env))) {
    // A new GitHub app can take up to a minute to show up everywhere, so this page
    // keeps reloading itself and then carries on.
    const { origin } = new URL(request.url);
    return htmlPage(
      html(
        "Almost ready",
        `<meta http-equiv="refresh" content="5">
<p>Just finished setting up sign-in? Keep this page open. It continues by itself within about a minute.</p>
<p>Otherwise, <a href="${escapeHtml(origin)}">set up sign-in first</a>.</p>`,
      ),
      503,
    );
  }
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  if (!isAllowedRedirect(authRequest.redirectUri)) {
    return page("Could not connect", ONLY_KNOWN_APPS, 400);
  }
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  consent.headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(consentPage(details, consent.handle), { headers: consent.headers });
}

async function handleConsent(request: Request, env: Cloudflare.Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const app = await requireGitHubApp(env);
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
    client_id: app.clientId,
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
      `The GitHub account "${user.login}" may not use this server. If this is your server, add the username to ALLOWED_GITHUB_USERS in the Cloudflare dashboard.`,
      403,
      headers,
    );
  }

  const app = new URL(authRequest.redirectUri).hostname === "chatgpt.com" ? "chatgpt" : "claude";
  const props: UserProps = { login: user.login, app };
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

async function requireGitHubApp(env: Cloudflare.Env): Promise<GitHubApp> {
  const app = await getGitHubApp(env);
  if (!app) throw new Error("The GitHub sign-in app is missing. Open /setup.");
  return app;
}

/** Exchanges GitHub's one-time code for the user's identity. The GitHub token is not kept. */
async function getGitHubUser(request: Request, env: Cloudflare.Env, code: string, verifier: string) {
  const app = await requireGitHubApp(env);
  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      redirect_uri: callbackUrl(request),
      code_verifier: verifier,
    }),
  });
  const token = (await tokenResponse.json()) as { access_token?: string; error?: string };
  if (!token.access_token) {
    throw new Error(`GitHub did not accept the sign-in (${token.error ?? tokenResponse.status}). Open /setup to make a new GitHub sign-in app.`);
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

function consentPage(details: ConsentDescription, handle: string): string {
  return html(
    `Let ${details.clientName} edit your Roblox games?`,
    `<p>It will be able to run scripts in your games, save changes to them, create new games and upload files to your Roblox account.</p>
<p>Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>. Only continue if you just started connecting this yourself.</p>
<form method="post">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <button name="decision" value="approve">Allow</button>
  <button name="decision" value="deny">Cancel</button>
</form>`,
  );
}
