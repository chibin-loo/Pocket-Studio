# Pocket Studio

Build and edit your Roblox game by chatting with Claude, even from your phone. You don't need Roblox Studio open, or a computer turned on.

Pocket Studio is a small server that you run for free on Cloudflare. Claude connects to it, and it runs Luau code in your place through Roblox's official Open Cloud API.

> "Add a row of 10 glowing lamps along the path in Workspace, and save it."

**What it can't do:** physics and your game's own scripts don't run, so Claude can build and edit but can't playtest. Open the game in Roblox to try it.

## Before you start

You need:

- A Roblox game that you own
- A free [Cloudflare account](https://dash.cloudflare.com/sign-up)
- A free [GitHub account](https://github.com/signup), used to sign in
- A [Claude account](https://claude.ai). Free accounts can have one custom connector.
- [Node.js](https://nodejs.org) 22.19 or newer (pick the LTS version)
- A computer, for the setup only

Good to know:

- **Saving changes your live game.** Each save publishes a new version that players get. Try this on a test copy of your game first.
- **You can undo a save.** Roblox keeps every version. See [Undo a save](#undo-a-save).
- **Keep your keys private.** Don't post them, share them in screenshots, or paste them into a chat.

## Step 1: Get the code

Download this project and unzip it (or use `git clone`). Open a terminal in the project folder and run:

```
npm install
```

Warnings about "install scripts" are fine. If Cloudflare's tool later suggests installing something called `cf`, you can ignore that too.

## Step 2: Find your game's two IDs

1. Open the [Creator Dashboard](https://create.roblox.com/dashboard/creations) and click your game.
2. In the menu, open **Places** and click the place you want to edit.
3. Look at the address bar. It contains both numbers:

   ```
   create.roblox.com/dashboard/creations/experiences/1234567890/places/9876543210/...
                                                     ^ universe ID      ^ place ID
   ```

4. Open `wrangler.jsonc` in a text editor and fill in the three settings. Keep the quotes:

   ```jsonc
   "ROBLOX_UNIVERSE_ID": "1234567890",
   "ROBLOX_PLACE_ID": "9876543210",
   "ALLOWED_GITHUB_USERS": "your-github-username"
   ```

To let more than one person in, separate the names with commas: `"alice,bob"`. Everyone on the list can change your game.

## Step 3: Allow saving

Roblox blocks this kind of saving until you turn it on.

1. In the Creator Dashboard, stay on the same **place** (not the whole game) and open **Permissions**.
2. Turn on **Allow place to be updated using Save Place API**.

The address of that page looks like this:
`create.roblox.com/dashboard/creations/experiences/<universe ID>/places/<place ID>/permissions`

## Step 4: Create a Roblox API key

1. Open [API Keys](https://create.roblox.com/dashboard/credentials?activeTab=ApiKeysTab) in the Creator Dashboard and click **Create API Key**.
2. Give it a name, such as `pocket-studio`.
3. Under **Access Permissions**, choose the API system for **Luau execution sessions**.
4. Keep **Restrict by Experience** on, and select only your game.
5. Under **Select Operations**, choose **write**, and also **read** if it is offered. The permission you need is called `universe.place.luau-execution-session:write`.
6. Leave **Restrict IP addresses** off. Cloudflare doesn't use one fixed address, so a restricted key would stop working.
7. Click **Save & Generate key**, and copy the key. Roblox may not show it again.

If you set an expiry date, the server stops working on that day until you [replace the key](#change-something-later).

## Step 5: Test the key

1. Make a copy of `.dev.vars.example` and name the copy `.dev.vars`.
2. Paste your key after `ROBLOX_API_KEY=` and save the file. It stays on your computer.
3. Run:

   ```
   npm run test:key
   ```

`SUCCESS: your key works.` means you can go on. If it fails, the message says what to check.

This test changes nothing. To also check that saving works, run `npm run test:save`. It **publishes a new version** of your place with the same contents as the last saved one, so close the place in Studio first.

## Step 6: Put the server online

```
npx wrangler login
npm run deploy
```

The first command opens your browser to sign in to Cloudflare. If the second asks you to register a `workers.dev` subdomain, say yes and pick any name.

At the end it prints your server's address. Copy it:

```
https://pocket-studio.your-subdomain.workers.dev
```

The deploy also adds an `id` line to `wrangler.jsonc`. That is the storage it created for sign-ins, so leave it there.

## Step 7: Create the GitHub sign-in

This is how the server knows it's you.

1. Open [GitHub's new OAuth app page](https://github.com/settings/applications/new).
2. Fill it in, using **your** address from step 6:

   | Field | Value |
   | --- | --- |
   | Application name | `Pocket Studio` |
   | Homepage URL | `https://pocket-studio.your-subdomain.workers.dev` |
   | Authorization callback URL | `https://pocket-studio.your-subdomain.workers.dev/callback` |

3. Click **Register application**.
4. Copy the **Client ID**.
5. Click **Generate a new client secret** and copy that too.

## Step 8: Give the server its secrets

Run these one at a time. Each one asks for a value: paste it and press Enter.

```
npx wrangler secret put ROBLOX_API_KEY
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
```

Cloudflare stores them encrypted. They take effect right away, so you don't need to deploy again.

## Step 9: Connect Claude

Do this on the **website**, not in the mobile app.

1. Open [claude.ai](https://claude.ai) and go to **Customize > Connectors**.
2. Click **Add**, then **Add custom connector**.
3. Paste your address with **/mcp** at the end:

   ```
   https://pocket-studio.your-subdomain.workers.dev/mcp
   ```

4. Follow the steps. If it asks for a sign-in method, choose **OAuth** with **Automatic registration (DCR)**.
5. Click **Connect**, then **Allow**, and sign in to GitHub.

On a Team or Enterprise plan, an owner has to add the connector in the organization's settings first.

The connector now also works in the Claude app on your phone, if you use the same Claude account.

## Try it

Start a new chat, make sure the connector is turned on, and ask:

- "What's in my Workspace?"
- "Read the script called Main in ServerScriptService and explain it."
- "Make a 50-stud-wide stone platform with a spawn point on it, then save."

Claude asks for permission before it uses a tool. Be careful with "always allow" for `run_luau` and `write_script`, because those two can change your game.

## What Claude can use

| Tool | What it does | Can change your game? |
| --- | --- | --- |
| `inspect_place` | Lists what is in the place | No |
| `read_script` | Reads a script's code | No |
| `write_script` | Replaces a script's code, and saves unless told not to | Yes |
| `run_luau` | Runs any Luau code, and saves only if told to | Yes |
| `get_task` | Checks on a script that is still running | No |

`run_luau` can also use your game's DataStores, which hold real player data. Changes to those happen right away, even without saving the place.

## Limits

- Roblox allows about **5 runs per minute**. If Claude goes over that, the tool tells it to wait.
- A script can run for up to 5 minutes.
- Saving may fail for places over about **8 MB**.
- Saving is blocked while someone has the place open in Studio with Team Create. Unsaved work in Studio can also overwrite Claude's changes, so close Studio while you use this.

## Undo a save

1. In the Creator Dashboard, open your game, then **Places**, then your place.
2. Open **Version History**.
3. Find the version from before the change and restore it.

## Change something later

| To change | Do this |
| --- | --- |
| Who can use it | Edit `ALLOWED_GITHUB_USERS` in `wrangler.jsonc`, then `npm run deploy`. People you remove are locked out right away. |
| Which place it edits | Edit the two IDs in `wrangler.jsonc`, then `npm run deploy`. Check that the API key covers that game and that step 3 is done for that place. |
| The Roblox API key | `npx wrangler secret put ROBLOX_API_KEY` |
| Turn it all off | `npx wrangler delete`, then delete the API key in the Creator Dashboard |

## If something goes wrong

| Problem | What to try |
| --- | --- |
| "Roblox rejected the API key (401)" | The key is mistyped, expired or restricted to certain IP addresses. Make a new one (step 4), then set it again (step 8). |
| "The API key is not allowed to do this (403)" | The key is missing the Luau execution permission, or your game isn't selected (step 4). |
| "Roblox could not find that (404)" | Check the two IDs (step 2). They are easy to swap. |
| "NOT saved" | Do step 3, close the place in Studio, and check that the place is under about 8 MB. |
| GitHub says the `redirect_uri` is wrong | The callback URL in your GitHub app must be your exact address plus `/callback` (step 7). |
| "The GitHub account ... may not use this server" | Add the username to `ALLOWED_GITHUB_USERS` and run `npm run deploy`. |
| Claude can't connect | Check that the address starts with `https://` and ends in `/mcp`. Then remove the connector and add it again. |
| Anything else | Run `npx wrangler tail`, try again, and read the error it shows. |

## How it stays private

- Nobody can reach the tools without signing in to GitHub with a username on your list. The list is checked on every request. If it is empty, nobody gets in.
- Only Claude's own address can receive access, so another site can't trick you into connecting it.
- Secrets live in Cloudflare's encrypted storage. They are never in the code or the logs, and Claude never sees them.

If someone on the list changes their GitHub username, update the list. GitHub lets other people claim old names.

## For developers

| File | What's in it |
| --- | --- |
| `src/index.ts` | Entry point: puts the sign-in check in front of `/mcp` |
| `src/auth.ts` | The consent page and GitHub sign-in |
| `src/allowlist.ts` | The username check |
| `src/tools.ts` | The tools and their descriptions |
| `src/luau.ts` | The Luau code that runs in your place |
| `src/roblox.ts` | Talks to Roblox's API |
| `src/results.ts` | Turns a finished task into Claude's answer |
| `scripts/test-roblox-key.ts` | The test from step 5 |

`npm test` runs the tests, and `npm run typecheck` checks the types. Neither one contacts Roblox.

Roblox's documentation for the API is [here](https://create.roblox.com/docs/cloud/reference/features/luau-execution).
