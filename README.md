# Pocket Studio

Make Roblox games by chatting with Claude on your phone. You don't need a computer or Roblox Studio, not even for the setup.

> "Make me an obby with 10 stages, lava that resets you, and a stage counter. Test it and fix any errors."

Pocket Studio is a small server that you run for free on Cloudflare. Claude connects to it, and it builds in your game through Roblox's official Open Cloud API. You can also [connect ChatGPT](#use-chatgpt-too), for example to make pictures and 3D models.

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

## Use ChatGPT too

This is optional. Claude and ChatGPT can work on the same game from your phone. For example:

> **To Claude:** "In my game Pet World, add a currency system. Players earn coins and spend them on eggs."
>
> **To ChatGPT:** "@Pocket Studio In my game Pet World, make low-poly models and icons for the three pets in the Forest Egg, and add them to the game."

Every upload is remembered, so either one can use what the other made.

There are two ways to do it:

| | Way 1: connect ChatGPT | Way 2: upload link |
| --- | --- | --- |
| What you do | Just chat | Save the file, open a link, choose the file |
| Who puts it in the game | ChatGPT | Claude |
| ChatGPT plan | One that allows custom servers | Any |

### Way 1: Connect ChatGPT

**Before you start**

- Finish [steps 1 to 3](#set-up-on-your-phone) first. ChatGPT uses the same server, so you don't deploy anything again.
- **Check that your plan allows it.** OpenAI's [price list](https://chatgpt.com/pricing) includes custom servers ("developer mode") from Plus up, but its help pages only mention business plans. The button in part A shows whether you have it. Some guides also say that Plus can only *read* with custom servers. If ChatGPT can look at your game but not change or upload anything, use [way 2](#way-2-use-an-upload-link) and let Claude do the building.
- Use **Safari** (or Chrome on Android), because you can't add a server in the ChatGPT app.

**Part A: Find the button**

1. Open your server's address, the one that ends in `.workers.dev`, and scroll down to **Also use ChatGPT**.
2. Copy the address shown there. It ends in `/mcp`, and ChatGPT needs that ending.
3. Tap **ChatGPT's plugins page**, and sign in with the account that has your plan. If the ChatGPT app opens instead, go back to Safari and type `chatgpt.com/plugins`.
4. Tap **+**. You should see **Add custom MCP server**.

   If you don't, tap the page menu in Safari's address bar and choose **Request Desktop Website**, or try on a computer. If it still isn't there, your plan doesn't have it. Use [way 2](#way-2-use-an-upload-link).

**Part B: Add your server**

1. Tap **Add custom MCP server** and fill in the form:

   | Box | What to enter |
   | --- | --- |
   | Name | `Pocket Studio` |
   | Description | `Builds my Roblox games` |
   | Server URL | The address you copied, ending in `/mcp` |
   | Authentication | **OAuth**. Leave any other sign-in boxes empty. |
2. Read the warning and tap **I understand and want to continue**. ChatGPT shows it for every custom server. This one is your own.
3. Tap **Create as a plugin**.

**Part C: Install it and sign in**

1. On the plugins page, find **Pocket Studio** among your personal plugins. Open it and tap **+** to install it.
2. When your server's page asks **Let ChatGPT edit your Roblox games?**, tap **Allow**. ChatGPT may ask for this now or when you first use it.
3. Sign in to GitHub if it asks, with the username you put in `ALLOWED_GITHUB_USERS`.

**Part D: Check that it works**

1. Start a **new** chat in ChatGPT. Type `@`, choose **Pocket Studio**, and send: "Check my setup." ChatGPT should answer that your Roblox key works and has every permission.
2. Then let it build something small. This shows that ChatGPT can change your game:

   > "@Pocket Studio Build a blocky treasure chest from parts next to the spawn in my game Pet World, and save it."
3. Then try a 3D model file. This shows that ChatGPT can hand over files:

   > "@Pocket Studio Make a low-poly fox as a .glb file, upload it to Roblox, and put it next to the chest."

ChatGPT asks before it changes or uploads something. Tap to confirm.

Plugins also work in the ChatGPT app, but OpenAI doesn't say whether that includes ones you add yourself. Type `@` in the app to find out. If Pocket Studio isn't there, keep using chatgpt.com in Safari.

**If ChatGPT makes a file but can't upload it**, ask it: "Give me a Pocket Studio upload link." Then save the file to your phone and continue with step 3 of way 2.

### Way 2: Use an upload link

This works with any ChatGPT plan, and with files from any other app.

1. Ask ChatGPT for a picture or a `.glb` model, and save it to your phone.
2. Tell Claude: "Give me a Pocket Studio upload link."
3. Open the link, choose the file, give it a name such as `Forest Fox`, and tap **Upload**. You can choose up to 4 files at once.
4. Tell Claude: "Put the Forest Fox I uploaded in my game Pet World, as a pet from the Forest Egg."

The link works for one hour without signing in, so don't share it.

### Tips for using both

- **Ask for several things in one message**, such as all pets of one egg. That takes fewer runs than one pet at a time.
- **Name the game every time.** Claude and ChatGPT can't see each other's chats, but both can look inside your game.
- **Let one finish before you ask the other.** If both save at the same time, one can undo the other's changes. They also share the limit of about 5 runs per minute.
- **Say what belongs together.** Use the same names in both chats, such as "Forest Egg" and "Forest Fox".
- **Ask for models "built from parts" when simple is fine.** Blocky pets, crates and trees then need no file, no upload and no review, so they show up right away.
- **Expect simple 3D models.** ChatGPT makes model files by writing code, so they are simple too. For detailed characters, use another app that exports `.glb` or `.fbx`, and way 2.
- **Know the file types.** Models can be `.glb`, `.fbx` or `.gltf`. Pictures can be PNG or JPEG. A file can be up to 20 MB.
- **Give Roblox a few minutes.** It reviews every upload. Until that is done, a model may not load and a picture may be invisible.

## See your progress

You don't need Roblox Studio. There are three ways to look at your game:

- **Play it.** Tap the play link, signed in to the Roblox account that made the key. If you were already playing, leave the game and join again to get the newest version.
- **Ask Claude.** Say "show me what is in my game" or "playtest it and fix any errors".
- **See every save.** In the [Creator Dashboard](https://create.roblox.com/dashboard/creations), open your game, then **Places**, then the place, then **Version History**.

You can also open the game in Roblox Studio on a computer to look around. Close it before Claude saves again, because an open Team Create session blocks saving. Don't publish from a Studio window that was open while Claude made changes, because that can replace Claude's work with your older copy.

## What Claude can do

ChatGPT can do the same if you connect it.

| Tool | What it does | Can change a game? |
| --- | --- | --- |
| `create_game` | Creates a new game | Makes a new one |
| `list_games` | Finds the games Claude made and your public games | No |
| `run_luau` | Builds things, adds scripts, and saves | Yes |
| `write_scripts` | Changes the code of one or more scripts and saves once | Yes |
| `read_scripts` | Reads many scripts, or all of the game's code, at once | No |
| `inspect_place` | Lists what is in the game | No |
| `create_sprites` | Draws pixel art and uploads it to your Roblox account | No |
| `upload_files` | Uploads 3D models and pictures to your Roblox account, or makes an upload link | No |
| `list_uploads` | Finds what was uploaded before, from Claude or ChatGPT | No |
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
| `asset` **write** | Upload sprites, pictures and 3D models |

To limit the key to one game that you already have, turn on **Restrict by Experience**, choose that game, and keep only the first permission. Claude then can't create games or upload anything, and your server's page will list the other permissions as missing. That is fine.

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
| A sprite, picture or model is missing in the game | Roblox reviews every upload first. Wait a few minutes, then join the game again. |
| Uploads don't work | Your key may be from before this was added. Open your [keys](https://create.roblox.com/dashboard/credentials), edit the key, add **asset** with **write**, and save. The key itself stays the same. |
| "That is a share link" | Links from the Roblox app's Share button don't say which game they are for. Paste [this address](#work-on-a-game-you-already-have) instead. |
| "The API key is not allowed to do this (403)" | The key is missing the permission named in the message, or it is limited to another game. |
| "NOT saved" | Turn on the save setting for that place, close it in Roblox Studio, and check that it is under about 8 MB. If the message mentions syntax errors, ask Claude to fix them. |
| ChatGPT doesn't have **Add custom MCP server** | Use the website, not the app. If it isn't there either, your plan doesn't include it. [An upload link](#way-2-use-an-upload-link) works instead. |
| ChatGPT can't connect | Check that the address starts with `https://` and ends in `/mcp`, and that you chose **OAuth**. If it still fails, remove Pocket Studio on ChatGPT's plugins page and add it again. |
| ChatGPT can look at the game but not change it | Your plan may only allow reading. Ask Claude to make the change, and use [an upload link](#way-2-use-an-upload-link) for files. |
| ChatGPT says that a build is still running | ChatGPT only waits a short time for an answer. Say "check on it", and don't ask for the same change again. |
| ChatGPT ignores Pocket Studio | Start a new chat, type `@` and choose **Pocket Studio** from the list. |
| ChatGPT misses a new feature of your server | Open Pocket Studio on [ChatGPT's plugins page](https://chatgpt.com/plugins), tap **Refresh**, and start a new chat. |
| "This link has expired" | Upload links work for one hour. Ask for a new one. |
| A model is far too big or too small | Tell Claude, for example "make the chest as tall as a player". |
| Claude can't connect | Remove the connector, open your server's address, and tap **Add to Claude** again. |
| **Add to Claude** doesn't fill in anything | In Safari, go to `claude.ai/customize/connectors`, tap **Add**, then **Add custom connector**. Enter your server's address with `/mcp` at the end. |
| GitHub sign-in stopped working | Add `/setup` to your server's address and open it, to make a new GitHub app. |
| Anything else | In Cloudflare, open your server's **Logs** page, try again, and read the error it shows. |

## How it stays private

- Nobody can use the tools without signing in to GitHub with a username on your list. The list is checked on every request. If it is empty, nobody gets in.
- Anyone can open your server's page, but it only accepts a GitHub app that belongs to someone on your list.
- Only the addresses of Claude and ChatGPT can receive access, so another site can't trick you into connecting it.
- Your Roblox key is stored encrypted by Cloudflare. It is never in the code or the logs, and Claude and ChatGPT never see it.
- An upload link can only be made by someone who is signed in. It can upload files to your Roblox account for one hour, and can't do anything else.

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
| `src/tools.ts` | The tools, and the instructions that Claude and ChatGPT read |
| `src/luau.ts` | The Luau code that runs in your game |
| `src/roblox.ts` | Talks to Roblox's API |
| `src/sprites.ts` | Turns pixel art into PNG pictures |
| `src/uploads.ts` | The upload page, and the list of earlier uploads |
| `src/files.ts` | Checks and downloads files for an upload |
| `src/results.ts` | Turns a finished task into Claude's answer |
| `src/games.ts` | Finds the user's games |
| `src/pages.ts` | The look of the web pages |

`npm test` runs the tests, and `npm run typecheck` checks the types. Neither one contacts Roblox.

If you fork this project, change the address in the deploy button to your own repository. It must be public.
