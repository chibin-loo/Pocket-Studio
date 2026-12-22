# Pocket Studio

Make Roblox games by chatting with Claude on your phone. You don't need a computer or Roblox Studio, not even for the setup.

> "Make me an obby with 10 stages, lava that resets you, and a stage counter. Test it and fix any errors."

Pocket Studio is a small server that you run for free on Cloudflare. Claude connects to it, and it builds in your game through Roblox's official Open Cloud API.

**Setup has three steps, all on your phone:** [make a key](#step-1-make-a-roblox-key), [deploy](#step-2-put-your-server-online), [connect Claude](#step-3-connect-claude).

## Before you start

You need free accounts on these sites:

- [Roblox](https://www.roblox.com)
- [GitHub](https://github.com/signup), which you use to sign in to your server
- [Cloudflare](https://dash.cloudflare.com/sign-up), which runs your server
- [Claude](https://claude.ai). Free accounts can have one custom connector.

Good to know:

- **Saving changes your live game.** Each save publishes a new version that players get. If you have a game with players, practice on a new game first.
- **You can undo a save.** Roblox keeps every version. See [Undo a save](#undo-a-save).
- **Keep your Roblox key private.** Don't post it, show it in screenshots, or paste it into a chat, including a chat with Claude.

## Set up on your phone

Start in **Safari** (or Chrome on Android), not inside another app. If a link in step 1 or 2 opens an app, go back and type the address into Safari instead.

### Step 1: Make a Roblox key

1. Open **[this link](https://create.roblox.com/dashboard/credentials?prefill=1&scope=universe.place.luau-execution-session%3A*%3Aread%2Cwrite&scope=universe%3A*%3Awrite&scope=universe.place%3A*%3Awrite&scope=asset%3AU%3Awrite)** and sign in to Roblox. It opens the form for a new key with the right permissions chosen.
2. Enter a name, such as `pocket-studio`.
3. Tap **Save & Generate key**, then copy the key.

Leave **Restrict IP addresses** off, because Cloudflare doesn't use one fixed address. If the form shows no permissions, add the ones [listed here](#key-permissions).

This key works on **all** of your games, including ones that Claude creates later. You can also [limit it to one game](#key-permissions).

### Step 2: Put your server online

1. Tap this button:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chibin-loo/Pocket-Studio)
2. Sign in to Cloudflare, and connect your GitHub account when it asks. Cloudflare puts your own copy of this project there.
3. Fill in two boxes, and leave everything else as it is:

   | Box | What to enter |
   | --- | --- |
   | `ROBLOX_API_KEY` | The key from step 1 |
   | `ALLOWED_GITHUB_USERS` | Your GitHub **username**, not your email |
4. Tap the deploy button and wait until the build shows a green check mark. This takes about a minute.
5. Tap the **Overview** tab. Your server's address is at the top, and looks like `pocket-studio.something.workers.dev`. Tap it.

   - **If it says "No URLs enabled"**, reload the page. If that doesn't help, open the **Domains** tab (swipe the row of tabs to find it) and turn on the switch next to **Production**. If Cloudflare asks for a subdomain, choose any short name.
   - **If the address doesn't open**, wait five minutes and try again. A new address needs a little time before it works.

You should now see a page called **Step 1 of 2: set up sign-in**. You are done with Cloudflare, and don't need its **Add Domain**, **Add Route** or **Enable Access** buttons. Save your server's address, for example as a bookmark.

### Step 3: Connect Claude

Your server's page walks you through this:

1. Tap **Continue to GitHub**, then the green **Create GitHub App** button. This makes sure that only you can use your server. You come back to a page that also tells you whether your Roblox key works.
2. Tap **Add to Claude**. Claude opens with everything filled in. Tap **Add**.
3. Tap **Connect**, then **Allow**, and sign in to GitHub if it asks.

If nothing happens in the Claude app, go back and tap **Add it in the browser instead**. The connector shows up in the app too, if you use the same Claude account.

### Check that it works

Start a new chat in the Claude app and send:

> "Use Pocket Studio to check my setup."

Claude should answer that your Roblox key works and has every permission. If Claude doesn't find Pocket Studio, turn on the connector in the chat's **+** menu.

## Make your first game

Start a new chat in the Claude app and say what you want:

> "Use Pocket Studio to create a new game called Lava Run. Make a short obby with checkpoints."

**For each new game, there is one thing Claude can't do for you.** Roblox only lets the server save after you turn on a setting. Claude gives you a link to the page. Open it and turn on **Allow place to be updated using Save Place API**, then tell Claude it's done.

When Claude has saved the game, tap the play link to try it in the Roblox app. Tell Claude what you see, and it can change it:

- "The jumps on stage 3 are too far."
- "Add a shop where players spend coins on speed."
- "The button is hidden behind my thumb. Move it up."
- "Draw a green slime as pixel art and add it as an enemy on stage 2."

Claude asks before it uses a tool. Be careful with "always allow" for `run_luau` and `write_scripts`, because those two can change your games.

New games are private at first. To let others play, change that in the [Creator Dashboard](https://create.roblox.com/dashboard/creations). Roblox asks for an age check before you can share a game with trusted friends and players over 16. Reaching younger players takes more, such as a verified account, a paid subscription or a fee, and a review. See [Roblox's publishing requirements](https://create.roblox.com/docs/production/publishing/kids-and-select).

To continue another day, just say "continue my game Lava Run". Claude can find the games it made and your public games. For a private game that was made elsewhere, paste its link into the chat, and [turn on saving](#work-on-a-game-you-already-have) first.

## See your progress

You don't need Roblox Studio. There are three ways to look at your game:

- **Play it.** Tap the play link, signed in to the Roblox account that made the key. If you were already playing, leave the game and join again to get the newest version.
- **Ask Claude.** Say "show me what is in my game" or "playtest it and fix any errors".
- **See every save.** In the [Creator Dashboard](https://create.roblox.com/dashboard/creations), open your game, then **Places**, then the place, then **Version History**.

You can also open the game in Roblox Studio on a computer to look around. Close it before Claude saves again, because an open Team Create session blocks saving. Don't publish from a Studio window that was open while Claude made changes, because that can replace Claude's work with your older copy.

## What Claude can do

| Tool | What it does | Can change a game? |
| --- | --- | --- |
| `create_game` | Creates a new game | Makes a new one |
| `list_games` | Finds the games Claude made and your public games | No |
| `run_luau` | Builds things, adds scripts, and saves | Yes |
| `write_scripts` | Changes the code of one or more scripts and saves once | Yes |
| `read_scripts` | Reads many scripts, or all of the game's code, at once | No |
| `inspect_place` | Lists what is in the game | No |
| `create_sprites` | Draws pixel art and uploads it to your Roblox account | No |
| `playtest` | Runs the game on a private test server and reports errors | No |
| `get_task` | Checks on a build that takes longer | No |
| `check_setup` | Checks your Roblox key and says how to fix it | No |

`playtest` runs your game's server scripts, but nobody joins the game. It can't check how the game feels, what the screen looks like, or whether the controls work. That part is up to you.

If your scripts use DataStores, which hold real player data, then `run_luau` and `playtest` can change that data even without saving the game.

## Limits

- Roblox allows about **5 runs per minute**. Building, reading code and changing code all count, but playtests don't. Pocket Studio combines work into few runs and waits for up to a minute when it has to. You can help by asking for several changes in one message.
- Saving may fail for games over about **8 MB**.
- Saving is blocked while someone has the game open in Roblox Studio with Team Create.
- `playtest` uses a Roblox feature that is still in beta, so it may stop working or change.

## Undo a save

1. In the [Creator Dashboard](https://create.roblox.com/dashboard/creations), open your game, then **Places**, then the place.
2. Open **Version History**.
3. Find the version from before the change and restore it.

## Work on a game you already have

1. In the [Creator Dashboard](https://create.roblox.com/dashboard/creations), open your game, then **Places**, then the place.
2. On its **Permissions** page, turn on **Allow place to be updated using Save Place API**.
3. Copy the address from your browser and paste it into your chat with Claude. The number after `places/` is the place ID:

   ```
   https://create.roblox.com/dashboard/creations/experiences/1234567890/places/9876543210/...
   ```

## Key permissions

| Permission | Used to |
| --- | --- |
| `universe.place.luau-execution-session` **read** and **write** | Build, edit and test |
| `universe` **write** | Create new games |
| `universe.place` **write** | Name new games |
| `asset` **write** | Upload sprites that Claude draws |

To limit the key to one game that you already have, turn on **Restrict by Experience**, choose that game, and keep only the first permission. Claude then can't create games or sprites, and your server's page will list the other permissions as missing. That is fine.

## Change something later

Open the [Cloudflare dashboard](https://dash.cloudflare.com), then **Workers & Pages**, then your server.

| To change | Do this |
| --- | --- |
| Your Roblox key | **Settings > Variables and Secrets**, edit `ROBLOX_API_KEY` |
| Who can use it | The same page, edit `ALLOWED_GITHUB_USERS`. Separate names with commas: `alice,bob`. Everyone on the list can use your Roblox key through the server. People you remove are locked out right away. |
| A default game | The same page, add `ROBLOX_PLACE_ID` with the [place ID](#work-on-a-game-you-already-have). Claude then uses that game when you don't name one. |
| Turn it all off | **Settings**, scroll down and delete the server. Then delete the key in the Roblox Creator Dashboard. |

## If something goes wrong

| Problem | What to try |
| --- | --- |
| "No URLs enabled" in Cloudflare | Reload the page. If it stays, open the **Domains** tab and turn on the switch next to **Production**. |
| Your server's address doesn't open | If it is new, wait five minutes and try again. You don't need to deploy again. |
| "Almost ready" | Keep the page open for a minute. If it stays, open your server's address and tap **Continue to GitHub** again. |
| "The GitHub account ... may not use this server" | `ALLOWED_GITHUB_USERS` must be your exact GitHub username. Correct it in Cloudflare. |
| It worked before, but not after a long break | Roblox turns off keys that weren't used for 60 days. Open your [keys](https://create.roblox.com/dashboard/credentials), edit the key, turn it off and on again, and save. |
| "Roblox rejected the API key (401)" | The key has expired or is mistyped. Try the step above first. If that doesn't help, make a new key and replace it in Cloudflare. |
| A sprite is invisible in the game | Roblox reviews every picture first. Wait a few minutes, then join the game again. |
| Claude can't upload sprites | Your key may be from before this was added. Open your [keys](https://create.roblox.com/dashboard/credentials), edit the key, add **asset** with **write**, and save. The key itself stays the same. |
| "That is a share link" | Links from the Roblox app's Share button don't say which game they are for. Paste [this address](#work-on-a-game-you-already-have) instead. |
| "The API key is not allowed to do this (403)" | The key is missing the permission named in the message, or it is limited to another game. |
| "NOT saved" | Turn on the save setting for that place, close it in Roblox Studio, and check that it is under about 8 MB. If the message mentions syntax errors, ask Claude to fix them. |
| Claude can't connect | Remove the connector, open your server's address, and tap **Add to Claude** again. |
| **Add to Claude** doesn't fill in anything | In Safari, go to `claude.ai/customize/connectors`, tap **Add**, then **Add custom connector**. Enter your server's address with `/mcp` at the end. |
| GitHub sign-in stopped working | Add `/setup` to your server's address and open it, to make a new GitHub app. |
| Anything else | In Cloudflare, open your server's **Logs** page, try again, and read the error it shows. |

## How it stays private

- Nobody can use the tools without signing in to GitHub with a username on your list. The list is checked on every request. If it is empty, nobody gets in.
- Anyone can open your server's page, but it only accepts a GitHub app that belongs to someone on your list.
- Only Claude's own address can receive access, so another site can't trick you into connecting it.
- Your Roblox key is stored encrypted by Cloudflare. It is never in the code or the logs, and Claude never sees it.

If someone on the list changes their GitHub username, update the list. GitHub lets other people claim old names.

## For developers

To deploy from a computer, you need [Node.js](https://nodejs.org) 22.19 or newer:

```
npm install
npx wrangler login
npm run deploy
npx wrangler secret put ROBLOX_API_KEY
npx wrangler secret put ALLOWED_GITHUB_USERS
```

Then do step 3 above.

To test your Roblox key without deploying, copy `.dev.vars.example` to `.dev.vars`, fill it in (including `ROBLOX_PLACE_ID`), and run `npm run test:key`. It changes nothing. `npm run test:save` also checks that saving works, by publishing a new version of the place with the same contents.

Optional settings:

- `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` use your own GitHub app instead of the one made during setup. Its callback URL must be your server's address plus `/callback`.
- `ROBLOX_UNIVERSE_ID` skips looking up the default place's game ID.

| File | What's in it |
| --- | --- |
| `src/index.ts` | Entry point: puts the sign-in check in front of `/mcp` |
| `src/auth.ts` | The consent page and GitHub sign-in |
| `src/setup.ts` | The guided setup pages |
| `src/allowlist.ts` | The username check |
| `src/tools.ts` | The tools, and the instructions Claude reads |
| `src/luau.ts` | The Luau code that runs in your game |
| `src/roblox.ts` | Talks to Roblox's API |
| `src/sprites.ts` | Turns pixel art into PNG pictures |
| `src/results.ts` | Turns a finished task into Claude's answer |
| `src/games.ts` | Finds the user's games |
| `src/pages.ts` | The look of the web pages |

`npm test` runs the tests, and `npm run typecheck` checks the types. Neither one contacts Roblox.

If you fork this project, change the address in the deploy button to your own repository. It must be public.
