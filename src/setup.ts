// The setup pages. Opening the server's address always shows the next thing to do:
// set up sign-in, then add the server to Claude, and to ChatGPT if you like.
//
// Sign-in needs a small GitHub app. GitHub lets a web page propose one, called a
// "manifest", so nobody has to fill in GitHub's forms:
//   1. We show a button that sends the proposal to GitHub.
//   2. The owner approves it there, and GitHub sends them back to /setup/done.
//   3. We trade GitHub's one-time code for the app's ID and secret, and store them.
//
// Anyone can open these pages, but an app is only accepted if GitHub says that it belongs
// to someone in ALLOWED_GITHUB_USERS. The app has no permissions on GitHub: it can
// only tell us who is signing in.
// Docs: https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest

import { isAllowedUser } from "./allowlist.ts";
import { escapeHtml, html, htmlPage, page } from "./pages.ts";
import { checkKey } from "./roblox.ts";

const STORAGE_KEY = "github-app";
const COOKIE = "__Host-setup";

export interface GitHubApp {
  clientId: string;
  clientSecret: string;
}

/** The app to sign in with: your own from the settings, or the one made by /setup. */
export async function getGitHubApp(env: Cloudflare.Env): Promise<GitHubApp | null> {
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    return { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  }
  return env.OAUTH_KV.get<GitHubApp>(STORAGE_KEY, "json");
}

/** The home page: whatever step comes next. */
export async function showNextStep(request: Request, env: Cloudflare.Env): Promise<Response> {
  if (!(await getGitHubApp(env))) return showGitHubSetup(request, env);
  return htmlPage(html("Connect Claude", connectSteps(new URL(request.url).origin)));
}

/** Step 1: make the GitHub app. Opening /setup shows this again, to replace a broken app. */
export function showGitHubSetup(request: Request, env: Cloudflare.Env): Response {
  for (const name of ["ROBLOX_API_KEY", "ALLOWED_GITHUB_USERS"] as const) {
    if (!env[name]?.trim()) {
      return page(
        "One setting is missing",
        `In the Cloudflare dashboard, open this server's Settings, then Variables and Secrets, and add ${name}. Then open this page again.`,
        503,
      );
    }
  }
  const { origin } = new URL(request.url);
  const state = crypto.randomUUID();
  const manifest = {
    // Names must be unique on GitHub, so add a few random characters.
    name: `Pocket Studio ${state.slice(0, 8)}`,
    url: origin,
    description: "Signs you in to your own Pocket Studio server.",
    hook_attributes: { url: origin, active: false },
    redirect_url: `${origin}/setup/done`,
    callback_urls: [`${origin}/callback`],
    public: true, // so that everyone on your list can sign in, not only you
    default_permissions: {},
    default_events: [],
  };
  // The cookie ties GitHub's answer to this browser.
  const headers = new Headers({
    "Set-Cookie": `${COOKIE}=${state}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=3600`,
  });
  return htmlPage(
    html(
      "Step 1 of 2: set up sign-in",
      `<p>This makes sure that only you can use this server. It creates a small GitHub app that tells the server who is signing in. The app can't see or change anything in your GitHub account.</p>
<form method="post" action="https://github.com/settings/apps/new?state=${state}">
  <input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
  <button>Continue to GitHub</button>
</form>`,
    ),
    200,
    headers,
  );
}

/** GitHub sends the owner back here with the new app. */
export async function finishGitHubSetup(request: Request, env: Cloudflare.Env): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = (request.headers.get("Cookie") ?? "").split(";").map((cookie) => cookie.trim());
  if (!code || !state || !cookies.includes(`${COOKIE}=${state}`)) {
    return page("Please start again", `This link has expired or was opened in another browser. Open ${url.origin}/setup again.`, 400);
  }

  const response = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: "POST",
    headers: { accept: "application/vnd.github+json", "user-agent": "pocket-studio" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    return page("GitHub did not finish the setup", `Open ${url.origin}/setup and try again.`, 502);
  }
  const app = (await response.json()) as {
    client_id: string;
    client_secret: string;
    owner?: { login?: string };
  };

  if (!isAllowedUser(env.ALLOWED_GITHUB_USERS, app.owner?.login)) {
    return page(
      "Not allowed",
      `The GitHub account "${app.owner?.login}" is not in ALLOWED_GITHUB_USERS, so this app was not used. If this is your server, correct that setting in the Cloudflare dashboard and open ${url.origin}/setup again.`,
      403,
    );
  }

  const stored: GitHubApp = { clientId: app.client_id, clientSecret: app.client_secret };
  await env.OAUTH_KV.put(STORAGE_KEY, JSON.stringify(stored));
  return htmlPage(html("Step 2 of 2: connect Claude", (await keyReport(env.ROBLOX_API_KEY)) + connectSteps(url.origin)));
}

/** Says whether the Roblox key works, so that mistakes show up now and not in the first chat. */
async function keyReport(apiKey: string): Promise<string> {
  try {
    const { problems } = await checkKey(apiKey);
    if (problems.length === 0) return "<p>Sign-in is ready, and your Roblox key works.</p>";
    const list = problems.map((problem) => `<li>${escapeHtml(problem)}</li>`).join("");
    return `<p>Sign-in is ready, but your Roblox key needs attention:</p><ul>${list}</ul><p>You can connect Claude now and fix this later.</p>`;
  } catch {
    return "<p>Sign-in is ready. Your Roblox key could not be checked right now. Claude can check it later.</p>";
  }
}

const connectSteps = (origin: string) => addToClaude(origin) + addToChatGPT(origin);

/**
 * Step 2: a link that opens Claude's "Add custom connector" window, already filled in.
 * Docs: https://claude.com/docs/connectors/building/directory-vs-custom
 *
 * On a phone the link opens the Claude app, if it is installed. The second link has an
 * ending that tells iPhones to stay in the browser, in case the app can't add it.
 */
function addToClaude(origin: string): string {
  const address = `${origin}/mcp`;
  const link = `https://claude.ai/customize/connectors?${new URLSearchParams({
    modal: "add-custom-connector",
    connectorName: "Pocket Studio",
    connectorUrl: address,
  })}`.replaceAll("+", "%20");
  return `<p><a class="button" href="${escapeHtml(link)}">Add to Claude</a></p>
<p>Tap <strong>Add</strong>, then <strong>Connect</strong>, then <strong>Allow</strong>. Leave the settings as they are.</p>
<p>Nothing happened in the Claude app? <a href="${escapeHtml(link)}#no_universal_links">Add it in the browser instead</a>. It shows up in the app too.</p>
<p>Then start a new chat in Claude and say: <strong>Use Pocket Studio to make me a Roblox game.</strong></p>
<p><small>Your server's address, if you ever need it: <code>${escapeHtml(address)}</code></small></p>`;
}

/**
 * ChatGPT has no link that fills in the address, so this lists the steps.
 * Docs: https://developers.openai.com/api/docs/guides/developer-mode
 *
 * The ending of the link tells iPhones to stay in the browser, because custom servers
 * can only be added on ChatGPT's website.
 */
function addToChatGPT(origin: string): string {
  return `<h2>Also use ChatGPT (optional)</h2>
<p>You can add the same server to ChatGPT, for example to make pictures and 3D models. This needs a paid plan that allows custom servers. You add it on ChatGPT's website, not in its app.</p>
<ol>
  <li>Copy this address: <code>${escapeHtml(origin)}/mcp</code></li>
  <li>Open <a href="https://chatgpt.com/plugins#no_universal_links">ChatGPT's plugins page</a> and sign in.</li>
  <li>Tap <strong>+</strong>, then <strong>Add custom MCP server</strong>. Enter the name Pocket Studio and paste the address.</li>
  <li>Choose <strong>OAuth</strong>, accept the warning, and tap <strong>Create as a plugin</strong>. Then install it, and tap <strong>Allow</strong>.</li>
</ol>
<p>In a chat, type <strong>@Pocket Studio</strong> and say what you want to make.</p>
<p>No <strong>Add custom MCP server</strong>? Then make the files in ChatGPT and save them to your phone. Ask Claude for a <strong>Pocket Studio upload link</strong>, and upload them there.</p>`;
}
