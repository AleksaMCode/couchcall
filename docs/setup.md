# Setup

Follow these steps once on the server, in order. At the end:

- a film and a season added by hand in Radarr and Sonarr download and appear in your media server;
- a message such as "get me Metropolis" sent to your Telegram bot adds the film to Radarr, which downloads it.

Replace `<server>` with the server's address on your network. Menu names can differ slightly between app versions.

## 1. Prepare the drive

> [!NOTE]
> `/media/rpi5` is where the media drive is mounted on my server, and this guide uses it throughout. Your drive can be mounted anywhere, under any name: use your own mount point wherever `/media/rpi5` appears in the commands below, and set `DATA_ROOT` in `.env` to it. The stack itself reads the path only from `DATA_ROOT`.

The media drive is mounted at `/media/rpi5` and already has the `Media` folder. The download folders go next to it, on the same drive, so Radarr and Sonarr can hardlink finished files into the library instead of copying them.

`/media/rpi5` is an ordinary empty folder on the SSD whenever the drive is not mounted. Anything created there at that moment lands on the SSD, and Docker cannot tell the difference. So the drive is checked before the folders are created and before Docker is allowed to start.

**Confirm the drive is mounted.** This must print one line naming the drive (for example `/dev/sda1`). If it prints nothing, mount the drive before going on.

```bash
findmnt /media/rpi5
```

**Create the download folders.** The command does nothing if the drive is not mounted.

```bash
if mountpoint -q /media/rpi5; then mkdir -p /media/rpi5/torrents/movies /media/rpi5/torrents/tv; else echo "Drive not mounted: nothing created"; fi
```

**Make Docker depend on the drive (required).** With this, Docker does not start at boot unless the drive is mounted, so the containers can never come up on the empty folder.

```bash
sudo systemctl edit docker.service
```

Add these two lines and save:

```
[Unit]
RequiresMountsFor=/media/rpi5
```

Check that it is in place; the output must show `/media/rpi5`:

```bash
systemctl show docker.service -p RequiresMountsFor
```

## 2. Create the Telegram bot

1. In Telegram, open a chat with **@BotFather** and send `/newbot`.
2. Choose a display name and a username (the username must end in `bot`).
3. BotFather replies with a **token**. Keep it private: anyone who has it controls the bot. You need it in the next step.

Use this token only here. Telegram allows one receiver per token, so a second program polling with the same token makes both fail.

## 3. Configure and start the stack

```bash
git clone https://github.com/AleksaMCode/couchcall.git
cd couchcall
cp .env.example .env
```

Edit `.env`:

| Setting | Value |
| --- | --- |
| `TELEGRAM_TOKEN` | the token from BotFather |
| `ALLOWED_CHAT_IDS` | leave empty for now; step 11 fills it in |
| `N8N_WEBHOOK_SECRET` | a long random string |
| `N8N_ENCRYPTION_KEY` | another long random string; never change it later, or n8n can no longer read its saved credentials |

Run this twice to generate the two random strings:

```bash
openssl rand -hex 32
```

The remaining values (user IDs, drive path, ports) default to this server's setup. Then start everything:

```bash
if mountpoint -q /media/rpi5; then docker compose up -d --build; else echo "Drive not mounted: stack not started"; fi
docker compose ps
```

Always start the stack by hand this way, with the mount check in front. All eight services should show as running. If Compose stops with "set ... in .env", that setting is still empty. If qBittorrent fails with "bind source path does not exist", the `torrents` folder from step 1 is missing.

Each web UI's port comes from `.env`. The table shows the defaults; if you changed a value, use yours.

| App | Address | Port setting in `.env` |
| --- | --- | --- |
| qBittorrent | `http://<server>:18080` | `QBT_WEBUI_PORT` |
| Prowlarr | `http://<server>:9696` | `PROWLARR_PORT` |
| Radarr | `http://<server>:7878` | `RADARR_PORT` |
| Sonarr | `http://<server>:8989` | `SONARR_PORT` |
| n8n | `http://<server>:5678` | `N8N_PORT` |
| Bazarr | `http://<server>:6767` | `BAZARR_PORT` |

The relay and Valkey have no web UI and publish no ports. The optional MCP server of step 16 has no web UI either; an LLM client reaches it on `MCP_PORT`, 8090 by default.

These settings behave differently when the apps talk to each other inside Docker:

- `QBT_WEBUI_PORT` also changes the port qBittorrent listens on inside its container. Radarr and Sonarr must connect to that same value.
- `PROWLARR_PORT`, `RADARR_PORT`, `SONARR_PORT`, `N8N_PORT` and `BAZARR_PORT` only change the port on the server. Between containers these apps always use 9696, 7878, 8989, 5678 and 6767.

## 4. qBittorrent

1. Get the temporary password:

   ```bash
   docker compose logs qbittorrent | grep -i password
   ```

2. Log in as `admin` with that password.
3. **Tools > Options > Web UI**: set a permanent password. Save.
4. **Tools > Options > Downloads**:
   - Default Save Path: `/data/torrents`
   - Excluded file names: turn on and add `*.exe`, `*.scr`, `*.lnk`, `*.bat`, `*.cmd`, `*.msi`
5. **Tools > Options > BitTorrent > Seeding Limits**: set a ratio or a seeding time, and choose "Stop torrent" when it is reached.
6. In the left sidebar, right-click **Categories > Add category**, twice:

   | Category | Save path |
   | --- | --- |
   | `movies` | `/data/torrents/movies` |
   | `tv` | `/data/torrents/tv` |

## 5. Radarr

1. Open Radarr. It asks you to set up authentication first: choose Forms, and a username and password.
2. **Settings > Media Management > Root Folders > Add Root Folder**: `/data/Media/Films`.
3. **Settings > Download Clients > + > qBittorrent**:
   - Host: `qbittorrent`
   - Port: the value of `QBT_WEBUI_PORT` in `.env` (`18080` by default)
   - Username and password: the qBittorrent login
   - Category: `movies`
   - Test, then Save.
4. **Settings > Profiles**: create two quality profiles.

   | Name | Qualities ticked | Upgrades allowed | Upgrade until |
   | --- | --- | --- | --- |
   | `Couchcall-1080p` | all 1080p and 720p (not Remux) | yes | the best 1080p quality |
   | `Couchcall-2160p` | all 2160p, 1080p and 720p (not Remux) | yes | the best 2160p quality |

   Drag the qualities so higher resolutions are above lower ones. The names must match exactly; the bot will look the profiles up by name.
5. **Settings > Quality**: set a maximum size for each quality you ticked. Sizes are in MB per minute of runtime. As a guide, 100 MB per minute allows a two-hour film of about 12 GB.
6. **Settings > Media Management**: before importing, set the folder and file naming to match how `Films` is organised today, so new films look like the existing ones.
7. **Settings > General**: note the **API Key**. Prowlarr needs it in step 7.

## 6. Sonarr

Same as Radarr, with these differences:

1. Root folder: `/data/Media/TV Shows/Shows`.
2. Download client: the same host and port as in Radarr (`qbittorrent`, and the value of `QBT_WEBUI_PORT`), with category `tv`.
3. The same two profiles, `Couchcall-1080p` and `Couchcall-2160p`.
4. Size limits apply per episode.
5. **Settings > Media Management**: set the season folder format to match the existing library (`Season {season}` gives "Season 1", `Season {season:00}` gives "Season 01").
6. Note the **API Key** under Settings > General.

## 7. Prowlarr

1. Open Prowlarr and set up authentication as with the others.
2. **Indexers > Add Indexer**: add the public trackers you want. If one fails with a Cloudflare error, skip it for now.
3. **Settings > Apps > + > Radarr**:
   - Prowlarr Server: `http://prowlarr:9696`
   - Radarr Server: `http://radarr:7878`
   - API Key: Radarr's key
   - These two addresses are between containers, so the ports stay 9696 and 7878 whatever `.env` says.
   - Test, then Save.
4. **Settings > Apps > + > Sonarr**: the same with `http://sonarr:8989` and Sonarr's key.
5. In Radarr and Sonarr, **Settings > Indexers** should now list the indexers from Prowlarr.

## 8. Import the existing library

This tells Radarr and Sonarr what is already on the drive, so they do not download it again. It does not move or rename existing files.

- **Radarr > Movies > Library Import**: choose `/data/Media/Films`. Set Monitor to **None** for everything, check the matches, then import.
- **Sonarr > Series > Library Import**: choose `/data/Media/TV Shows/Shows`. Set Monitor to **None**, check the matches, then import.

With Monitor set to None, nothing is downloaded or upgraded for the existing library.

## 9. Test the media stack by hand

1. **Radarr > Movies > Add New**: search for a film you do not have. Root folder `/data/Media/Films`, profile `Couchcall-1080p`, tick "Start search for missing movie". Add.
2. **Radarr > Activity > Queue**: the download appears. It also shows in qBittorrent under the `movies` category.
3. When it finishes, the film appears under `/media/rpi5/Media/Films/` and, shortly after, in your media server.
4. **Sonarr > Series > Add New**: add a show with Monitor set to **None**. Open the show, then use the search icon next to one season. Confirm it downloads into `TV Shows/Shows/<Show>/` and appears in your media server.

Check that hardlinks work: the two paths below should show the same inode number in the first column.

```bash
ls -i "/media/rpi5/torrents/movies/<download folder>/<file>" "/media/rpi5/Media/Films/<film folder>/<file>"
```

If your media server does not pick up new files by itself, add a connection to it under **Settings > Connect** in Radarr and Sonarr, with a path mapping from `/data/Media` to `/media/rpi5/Media`.

## 10. n8n

n8n runs the workflows in `n8n/workflows/`. The first handles each message. The relay posts every accepted Telegram message to `http://n8n:5678/webhook/couchcall`, with the shared secret in a header named `X-Couchcall-Secret`:

```json
{
  "chat_id": 123456789,
  "message_id": 42,
  "text": "get me Metropolis",
  "from": "AM"
}
```

The workflow asks a model, through [OpenRouter](https://openrouter.ai/), which film, season or episode the message means. It then looks it up in Radarr or Sonarr, adds it, starts the search, and replies in the chat. It is kept in this repository as `n8n/workflows/request.json`.

The second, `n8n/workflows/events.json`, is called by Radarr and Sonarr when a download starts, finishes or fails, and tells the chat that asked. Step 12 connects the two applications to it.

A third, `n8n/workflows/progress.json`, runs every minute and writes into the message about a download how far it is. It needs no setup beyond the import below.

A fourth, `n8n/workflows/commands.json`, answers the `/films` and `/tv` commands (see step 11). The relay checks a command and posts it to `http://n8n:5678/webhook/couchcall-commands`, with the same secret.

A fifth, `n8n/workflows/subtitles.json`, translates subtitles with a model. It is optional and is set up in step 14.

A sixth, `n8n/workflows/subtitle-commands.json`, answers the `/subtitles`, `/translate` and `/transcribe` commands. It is optional too, and is set up at the end of step 14, because it needs the fifth.

The optional MCP server of step 16 calls the same workflows, through webhooks of their own.

1. Open n8n and create the owner account. It exists only on this server.
2. Create an API key at [openrouter.ai](https://openrouter.ai/) and add a little credit. Each request costs a fraction of a cent with the default model.
3. In n8n, create these six credentials. **The names must match exactly**: the workflow finds its credentials by name when it is imported.

   | Credential name | Credential type | Values |
   | --- | --- | --- |
   | `Couchcall webhook secret` | Header Auth | Name: `X-Couchcall-Secret`. Value: `N8N_WEBHOOK_SECRET` from `.env` |
   | `OpenRouter` | OpenRouter | API Key: the key from OpenRouter |
   | `Radarr API key` | Header Auth | Name: `X-Api-Key`. Value: Radarr's API key (Radarr > Settings > General) |
   | `Sonarr API key` | Header Auth | Name: `X-Api-Key`. Value: Sonarr's API key (Sonarr > Settings > General) |
   | `Valkey` | Redis | Host: `valkey`. Port: `6379`. Leave user and password empty |
   | `Couchcall bot` | Telegram API | Access Token: the bot token from BotFather. Leave Base URL as it is |

   These secrets are stored encrypted inside n8n and are not part of the workflow file.
4. Import the workflows:

   ```bash
   docker compose exec n8n n8n import:workflow --input=/workflows/request.json
   docker compose exec n8n n8n import:workflow --input=/workflows/events.json
   docker compose exec n8n n8n import:workflow --input=/workflows/progress.json
   docker compose exec n8n n8n import:workflow --input=/workflows/commands.json
   ```

5. Publish them. Only a published workflow listens on its `/webhook/` address.

   ```bash
   docker compose exec n8n n8n publish:workflow --id=couchcallRequest
   docker compose exec n8n n8n publish:workflow --id=couchcallEvents
   docker compose exec n8n n8n publish:workflow --id=couchcallProgress
   docker compose exec n8n n8n publish:workflow --id=couchcallCommands
   ```

   If this reports that a credential does not exist, a name from the table is misspelled. Correct it, then run the imports and these commands again.
6. Open **Couchcall: request** or **Couchcall: events** in n8n to see a workflow. Each step is a node, and **Executions** shows every message that was handled and where a failed one stopped.

The workflows read these settings from `.env`. The defaults fit the setup in this guide.

| Setting | Meaning |
| --- | --- |
| `OPENROUTER_MODEL` | The model that reads each request. It must support structured outputs |
| `MOVIES_ROOT` | Radarr's root folder for films |
| `TV_ROOT` | Sonarr's root folder for shows |
| `PROFILE_DEFAULT`, `PROFILE_4K` | Names of the two quality profiles from steps 5 and 6. Radarr and Sonarr must both have them |
| `MIN_FREE_GB_FILM`, `MIN_FREE_GB_SHOW` | Free space in GB that the drive must have before a film or a show is requested, 30 and 60 unless set. With less, the request is refused and the reply says how much is free. `0` turns a check off |
| `LIST_PER_MESSAGE` | How many films or shows one message holds when the bot lists them, 50 unless set. A longer list is split over several messages |
| `LOCK_TTL_SECONDS` | How long a second request for the same film, season or episode is refused |
| `NOTHING_FOUND_MINUTES` | How long after a request the bot looks whether a release was found, and says so if none was. `0` turns this off |
| `DOWNLOAD_PROGRESS` | `true` unless set: the message about a download is updated every minute with how far it is. `false` turns this off |
| `DOWNLOAD_STALLED_MINUTES` | How long a download has to stay stalled before the chat gets a message about it. `0` turns the message off |
| `SUBTITLES_OFF_TAG`, `SUBTITLES_ON_TAG` | The tags a request without subtitles uses, `no-subs` and `subs` unless set. Step 13 sets up Bazarr for them |
| `ALLOWED_CHAT_IDS` | The same list the relay uses. The first chat on it is told about downloads that no request can be found for |

The two free-space limits work together with the maximum sizes from steps 5 and 6. The bot does not know how large a release will be when a request arrives, so it only checks that the drive has enough room for a large one. Keep each limit above the largest download you allow: with 4K films of 40 GB, for example, raise `MIN_FREE_GB_FILM`. The limit for shows is the same for one episode and for a whole season. Radarr and Sonarr report the free space themselves. For a show Sonarr already has, the drive that holds the show counts, even when `TV_ROOT` is on another one. Downloads that are still running are not counted, so several requests in a row can still fill the drive.

After changing one, apply it with `docker compose up -d n8n` (and `relay`, for `ALLOWED_CHAT_IDS`).

After an update of this repository:

1. Recreate the containers, so n8n gets the settings the current workflows read (for example `SONARR_URL`):

   ```bash
   if mountpoint -q /media/rpi5; then docker compose up -d --build; else echo "Drive not mounted: stack not started"; fi
   ```

2. Compare the credentials in n8n with the table in step 3 above and create any that is missing, for example `Sonarr API key`.
3. Import the workflows again and publish them again, with the commands above. An import replaces the workflow in n8n, including any change made to it there. A workflow that is new in the update, such as `events.json`, also needs its step in this guide (step 12).

## 11. Allow your chat and test the bot

The relay ignores every chat that is not listed in `ALLOWED_CHAT_IDS`, without replying. It logs the chat ID of each message it ignores, which is how you find yours.

1. Send any message to your bot in Telegram. It does not answer.
2. Read the chat ID from the relay's log:

   ```bash
   docker compose logs relay | grep chat_id
   ```

3. Put that number in `.env` as `ALLOWED_CHAT_IDS` (several IDs are separated by commas), then apply it:

   ```bash
   docker compose up -d relay
   ```

4. Send the bot these messages. Every accepted message is first answered with "Got it, looking…"; the table shows the reply that follows. The films in the examples are old enough to be in the public domain; "Lantern Keeper" is a made-up show, so use a real one in its place.

   | Message | Expected reply |
   | --- | --- |
   | "get me" and a film you do not have | "Added <title> (<year>). Searching for a release." The film appears in Radarr and starts downloading |
   | The same film again | "<title> (<year>) was already requested. Radarr is still looking for it." Once the film has been downloaded, the reply is the "already in the library" one below |
   | A film in Serbian, for example "skini mi Poteru za zlatom" | "Added The Gold Rush (1925). Searching for a release." |
   | A film already in the library | "<title> (<year>) is already in the library." |
   | A title shared by several films, for example "get me Nosferatu" | "Several films match…", asking for the year |
   | The same with the year and "in 4K" | "Added <title> (<year>), up to 4K. Searching for a release." |
   | A season, for example "get me Lantern Keeper season 2" | "Added Lantern Keeper (2022) season 2. Searching for a release." The show appears in Sonarr with only that season monitored |
   | The same season again | "Lantern Keeper (2022) season 2 was already requested a short while ago." |
   | A film without subtitles, for example "get me The General, no subs" | "Added The General (1926), without subtitles. Searching for a release." See step 13 |
   | A film whose subtitles should be translated when none is found in your language, for example "get me The General, translate the subtitles" | "Added The General (1926), with AI translation. Searching for a release." See step 14 |
   | One episode, for example "get me Lantern Keeper S01E01" | "Added Lantern Keeper (2022) S01E01. Searching for a release." Only that episode is monitored |
   | A show without a season, for example "get me Lantern Keeper" | A reply asking for the season |
   | A season the show does not have | "<show> (<year>) has no season <number>." |
   | "thanks" | A short reason why this is not a request |
   | A message from another Telegram account | No reply, and its chat ID in the relay log |

Sending `/start` or `/help` returns a short usage hint and is not forwarded.

These commands list what is in the library and what is on its way. They use no model, and the answer goes only to the chat that asked:

| Command | Answer |
| --- | --- |
| `/films all`, `/tv all` | Everything in the library, A to Z |
| `/films 20`, `/tv 20` | The 20 latest downloaded films, or the 20 shows with the latest downloaded episode, newest first. Any number works |
| `/films count`, `/tv count` | How many films or shows are in the library |
| `/films status`, `/tv status` | What is being downloaded now, how far it is and how long it will take |
| `/films`, `/tv`, or anything else after them | The forms above |

Three more commands, `/subtitles`, `/translate` and `/transcribe`, work on the subtitles of a title in the library. Step 14 sets them up.

A show is listed with the seasons you have: "Lantern Keeper (2022): S1, S2 (4 of 8)". A season without a number in brackets is complete; the number counts all its episodes, including those that have not aired yet.

The lists come from Radarr and Sonarr, so a file in the library folders that was never imported there (step 8) is missing from them. "Latest" goes by the day a file arrived: a library imported in step 8 has the day of the import, and a film replaced by a better version counts as new. If Sonarr does not answer for some shows, `/tv 20` names them under the list instead of guessing their place. A torrent added to qBittorrent by hand does not show under `status`.

"Searching for a release" does not mean that one exists: Radarr and Sonarr accept a request either way. So the bot looks again after `NOTHING_FOUND_MINUTES` (10 by default). If nothing is downloading by then, it writes "Nothing found yet for <title>. Radarr keeps looking, and I'll tell you when a download starts." If a release was found, it says nothing at that point; step 12 sets up the messages about the download itself.

A show that is new to Sonarr is added with nothing monitored except what was asked for. A season request also covers episodes of that season that have not aired yet: Sonarr fetches each one when it is released. A season that comes out later is not fetched until it is asked for. A show that is already in Sonarr keeps its quality profile, and the reply says so when the message asked for a different one.

If something goes wrong:

- **"Couchcall is unavailable right now."** The relay could not deliver the message to n8n, and its log says why. A status of 403 means the secret in the `Couchcall webhook secret` credential does not match `.env`; 404 means the workflow is not published.
- **"Got it, looking…" and nothing after it.** The workflow failed part-way. Open **Executions** in n8n: the failed run shows the node that stopped and its error.
- **"I couldn't reach the model…"** Check the OpenRouter key, its credit, and the model name in `OPENROUTER_MODEL`.
- **"I couldn't reach Radarr."** or **"I couldn't reach Sonarr."** Check the `Radarr API key` or `Sonarr API key` credential and that the application is running.
- **Nothing comes back after `/films` or `/tv`.** The command reached n8n, but the workflow failed. Open **Executions** of **Couchcall: commands** in n8n.
- **"Couchcall is unavailable right now." only after `/films` or `/tv`.** The commands workflow is not imported or not published; step 10 has both commands for `commands.json`.
- **"Not enough free space for…"** The drive has less free space than `MIN_FREE_GB_FILM` or `MIN_FREE_GB_SHOW` asks for. Nothing was requested. Free some space, or lower the limit in `.env`, then send the request again.
- **"Radarr has no root folder…"** or **"Sonarr has no root folder…"** `MOVIES_ROOT` or `TV_ROOT` does not match a folder under Settings > Media Management > Root Folders in that application. For a show Sonarr already has, the folder that holds the show is missing there; the reply names where the show is.
- **"…could not tell how much space is free…"** Radarr or Sonarr cannot reach its root folder. Check that the media drive is mounted.
- **"Sonarr could not add…"** Sonarr refused the show. Check that `TV_ROOT` is a root folder in Sonarr, then read Sonarr's log (System > Logs).
- **"I could not finish the request for…"** The show is in Sonarr, but a step after that failed before anything was searched for: Sonarr refused the change to what it monitors, or did not answer. Send the request again. If it keeps failing, Sonarr's log (System > Logs) says why. n8n does not mark this execution as failed, because the workflow handled the error and replied. Open **Executions** in n8n, find the run for your message among the successful ones, and look for the node that shows an error: that is the step that failed.
- **"Sonarr no longer lists…"** The episode or season was there when the request was checked and gone a moment later, for example because the show was removed or refreshed in Sonarr meanwhile. Send the request again.
- **"Sonarr could not mark the episodes of… as monitored…"** Sonarr accepted the change to the show and its season, then refused the change to the episodes. Nothing is searched for until the episodes are monitored. Send the request again, or turn monitoring on for the episodes in Sonarr; its log (System > Logs) says why it refused.
- **"Sonarr is now monitoring…, but it could not start the search."** The show and the season or episode are set up in Sonarr; only the search was refused. Send the request again, or use the search icon next to the season or episode in Sonarr.
- **"I could not check whether anything was found for…"** The request went through, but Radarr or Sonarr did not answer when the bot looked again, after three attempts. Whether a release was found shows in **Activity > Queue** of that application. Messages about the download itself are not affected.
- **"…I also couldn't reach Valkey to clear the request…"** Radarr or Sonarr refused the request, and Valkey failed right after. The request stays marked as made, so asking again is refused until `LOCK_TTL_SECONDS` has passed. To retry sooner, remove the marks once Valkey is running: `docker compose exec valkey valkey-cli --scan --pattern 'couchcall:req:*'` lists them, and `docker compose exec valkey valkey-cli del <key>` removes one.
- **"I couldn't reach Valkey…"** Check the `Valkey` credential and that the `valkey` service is running. While Valkey cannot be reached at all, n8n keeps retrying for about 15 minutes before this reply is sent; a request made in that time continues by itself once Valkey is back.

## 12. Report downloads in the chat

Radarr and Sonarr can call an address when something happens. Pointing them at the events workflow makes the bot write when a download starts, when Radarr or Sonarr has imported the file into the library, and when a download needs your help.

Do this once in Radarr and once in Sonarr:

1. Open **Settings > Connect**, click **+**, and choose **Webhook**.
2. Turn on **Show Advanced** at the top of the dialog, then fill it in:

   | Field | Value |
   | --- | --- |
   | Name | `Couchcall` |
   | Notification triggers in Radarr | **On Grab**, **On File Import**, **On File Upgrade**, **On Manual Interaction Required** |
   | Notification triggers in Sonarr | **On Grab**, **On Import Complete**, **On Manual Interaction Required** |
   | Webhook URL | `http://n8n:5678/webhook/couchcall-events` |
   | Method | `POST` |
   | Username, Password | leave empty |
   | Headers | Key: `X-Couchcall-Secret`. Value: `N8N_WEBHOOK_SECRET` from `.env` |

   Leave every other trigger off. In Sonarr, **On Import Complete** gives one message for a whole season pack. **On File Import** would give one for each episode in it; choose it instead only if you want that, and do not turn on both.
3. Click **Test**. The bot writes "Radarr can reach Couchcall. Its downloads will be reported here." (or the same for Sonarr) to the first chat in `ALLOWED_CHAT_IDS`. Then click **Save**.

After that, a request is followed by these messages:

| When | Message |
| --- | --- |
| A release was found and the download starts | "Downloading <title> (<year>): <release name> (<size>)" |
| Radarr or Sonarr imported the file into the library folder | "Imported into the library: <title> (<year>)", or "Imported into the library in better quality: …" when it replaces a file |
| The download finished but could not be imported, or needs a decision | "Download failed: <title> (<year>). <reason> Look at Activity > Queue in Radarr." |

"Imported" means the file is in the library folder. It can be played once your media server has scanned that folder, which it normally does by itself shortly after; if it does not, see the end of step 9.

The messages go to the chat that asked. The bot remembers this for each film, each season and each single episode that was requested, for 30 days. So a chat that asked for season 1 of a show is not told about season 2, which another chat asked for. If several chats asked for the same thing, or one asked for a season and another for an episode of it, each of them is told. Anything else Radarr or Sonarr download, such as something added in their own web UI, is reported to the first chat in `ALLOWED_CHAT_IDS`.

While a download runs, its "Downloading" message is kept up to date. Every minute the progress workflow asks Radarr and Sonarr how far their downloads are and adds a second line to the message:

```
Downloading Metropolis (1927): Metropolis.1927.1080p.BluRay.x264 (8.2 GB)
43%, about 12 min left
```

The line also says when a download is waiting to start, paused, stalled, downloaded and being imported, or downloaded with an import that needs your help. After the import the message reads "Downloaded …". If Telegram cannot be reached at that moment, the change is tried three times; a message that still could not be changed keeps its last line. Telegram does not notify for a changed message, so this makes no sound; open the chat to see it. The time is left out in the first moments of a download, when it is not yet known. A season that is downloaded episode by episode has one message for each episode, and each is updated on its own.

Radarr and Sonarr have no event for a search that finds nothing, or for a download that stalls. The first case is covered by the "Nothing found yet" message from step 11. For the second, the progress workflow sends one message when a download has stayed stalled for `DOWNLOAD_STALLED_MINUTES`: "Download stalled for 15 minutes: …". A torrent is stalled when there is nobody to download it from; **Activity > Queue** lets you remove it and pick another release.

If something goes wrong:

- **Test fails with a 403.** The value of the `X-Couchcall-Secret` header does not match `N8N_WEBHOOK_SECRET` in `.env`.
- **Test fails with a 404.** The events workflow is not published. Run the publish command for `couchcallEvents` from step 10.
- **Test succeeds, but no message arrives.** `ALLOWED_CHAT_IDS` is empty, or n8n was not recreated after it was set: run `docker compose up -d n8n`. Otherwise open **Executions** of **Couchcall: events** in n8n.
- **A message about a download arrives late, or not at all.** Before sending, the workflow reads from Valkey which chat asked. While Valkey cannot be reached, the message waits and is sent once Valkey is back. If Valkey stays away for about 15 minutes, the run fails and shows under **Executions** of **Couchcall: events**; the message is then lost rather than sent to another chat. The download itself is not affected. Check that the `valkey` service is running.
- **The "Downloading" message never changes.** The progress workflow is not imported or not published; step 10 has both commands for `progress.json`. It also needs the events workflow from the same version of this repository, which notes each download when the message is sent: import and publish `events.json` again after an update. A download that started before that is not followed.
- **Messages go to the wrong chat.** They go to the first chat in `ALLOWED_CHAT_IDS` whenever Valkey holds no note for that film or show, for example when it was requested before this step was set up.

## 13. Subtitles

Bazarr downloads subtitles for the films and episodes that Radarr and Sonarr hold. It saves each one next to its video file, named after it with the language code added, for example `Metropolis (1927).fr.srt`. Your media server picks such a file up by itself.

It needs the finished file, so it starts when Radarr or Sonarr has imported a download. If no subtitle exists yet, it looks again later. The bot is not involved and says nothing about subtitles. Step 14 adds a translation by a model for when your language is missing, and commands to look for subtitles or translate them on request; those are reported in the chat.

The setup below gets two subtitles for everything: English, and one other language of your choice. Choose any language Bazarr offers; the example uses French. The language code in the file name is the two-letter code of the language, here `.en.srt` and `.fr.srt`.

The steps describe Bazarr 1.6.2, the version this stack runs.

1. Create a free account at [opensubtitles.com](https://www.opensubtitles.com/). A free account may download only a limited number of subtitles per day; the site shows the current number under your profile.
2. Open Bazarr at `http://<server>:6767`.
3. **Settings > Sonarr**: turn on **Enabled**, then fill in:

   | Field | Value |
   | --- | --- |
   | Address | `sonarr` |
   | Port | `8989` |
   | API Key | Sonarr's API key (Sonarr > Settings > General) |

   Click **Test**, then **Save**. Add no path mapping: Bazarr sees the drive under the same paths as Sonarr.
4. **Settings > Radarr**: the same, with address `radarr`, port `7878` and Radarr's API key.
5. **Settings > Languages**:
   - Under **Languages Filter**, choose English and your other language.
   - Click **Add New Profile** and set **Name** to `Couchcall`.
   - Click **Add Language** twice and choose English in one row and your other language in the other, for example French. Leave **Subtitles Type** and **Search only when...** as they are.
   - Leave **Cutoff** empty, then click **Confirm**. Without a cutoff, Bazarr wants every language of the profile: English and your other language, each as a file of its own.

     Adapt this to what you watch with:
     - **English only**: add only English.
     - **More languages**: add a row for each. Every one of them is then downloaded when it exists.
     - **The first that is found is enough**: add the languages and set **Cutoff** to **Any**. Bazarr then stops at the first subtitle it finds in any of them, which can be English alone.

     This version has no way to ask for "English, and any one of these other languages". A newer Bazarr, still in pre-release, adds language groups for that.
   - Under the default settings, turn on the default for **Series** and for **Movies** and choose `Couchcall` for both. This applies to everything added from now on.
   - **Save**.
6. **Settings > Providers**: add **OpenSubtitles.com** and enter the username and password of your account. **Save**.
7. **Settings > Subtitles**: check that the subtitle folder is **AlongSide Media File** and that **Encode Subtitles To UTF-8** is on, so that letters outside the English alphabet, such as é, ç or ü, show correctly. Leave **Single Language** off (under Settings > Languages): it removes the language code from the file name.
8. Wait until Bazarr has read the libraries: **Series** and **Movies** in the left menu fill up. The films and shows that were there before step 5 have no profile yet. To give them one, open **Movies**, click **Mass Edit**, select what you want, choose `Couchcall` and **Save**; the same under **Series**.

   With a free account, do not select the whole library at once: Bazarr then asks for more subtitles than the daily limit allows, and continues on the following days.
9. Test it: open a film in Bazarr that has the profile and click the search icon. A subtitle is listed under the film within a minute, and the file appears next to the video.

### Requests without subtitles

A free OpenSubtitles.com account runs out of downloads quickly. A message can therefore ask for no subtitles: "get me The General, no subs", or in Serbian "skini mi Poteru za zlatom bez titlova" or "bez prevoda" ("prevod" is read as the subtitles). The bot then puts a tag on the film in Radarr, and Bazarr, set up as below, gives a film with that tag no language profile, so it never searches for a subtitle for it. A message that says nothing about subtitles gets them as before.

For TV the tag goes on the whole show, not on one season: Bazarr sets languages per show. It stays there for later requests of the show that say nothing about subtitles, and the reply mentions it. A request that asks for subtitles ("with subtitles", "sa titlovima") swaps it for a second tag, which Bazarr matches to the `Couchcall` profile; a show that had no tag gets that second tag too, so it ends up with the `Couchcall` profile even if you chose another one for it in Bazarr. A film is always new to Radarr when it is requested, so it never needs the second tag.

The tags are `no-subs` and `subs` unless `SUBTITLES_OFF_TAG` and `SUBTITLES_ON_TAG` in `.env` name others (letters a-z, digits and hyphens only). The bot creates them in Radarr and Sonarr when it needs them; Radarr and Sonarr delete tags that nothing uses, so creating them there by hand does not last. Only Bazarr has to be told about them, once:

1. **Settings > Languages**: open the `Couchcall` profile, set its **Tag** to `subs` and **Confirm**.
2. On the same page, turn on the tag-based profile selection for **Series** and for **Movies**, and add `no-subs` to the tags that remove the profile. **Save**.

   Bazarr reads the tags each time it syncs a film or show from Radarr or Sonarr. The tag that removes the profile wins over one that sets it.
3. Test it: ask the bot for a film you do not have, adding "no subs". In Radarr the film has the tag `no-subs`, and in Bazarr, under **Movies**, it has no profile.

A film or show that should get subtitles again later: take the tag off in Radarr or Sonarr, then choose the profile for it in Bazarr. Taking the tag off alone leaves it without a profile.

Two things Bazarr does not promise:

- **That your other language exists.** For a new or less known film there may be no subtitle in it yet. Bazarr keeps looking for some weeks, and English is there in the meantime.
- **That a subtitle fits.** It picks the one made for the same release when there is one. Otherwise the timing can be off; **Settings > Subtitles** has an automatic synchronization that corrects this against the audio, at the cost of some minutes of processor time per file.

If something goes wrong:

- **Test fails in step 3 or 4.** The address must be `sonarr` or `radarr`, not `localhost` and not the server's address, and the ports are 8989 and 7878 whatever `.env` says.
- **"Movies" or "Series" stays empty.** Bazarr has not synced yet; **System > Tasks** shows the sync and lets you run it now.
- **A film shows no file, or "path not found".** Bazarr cannot see the file under the path Radarr reports. Check that a path mapping was not added by mistake.
- **Nothing is downloaded.** **System > Logs** says why. "Download limit exceeded" means the daily limit of the OpenSubtitles.com account was reached; Bazarr continues when it resets.
- **A subtitle is there, but your media server does not show it.** Refresh the film's metadata there once. Media servers read subtitle files during a library scan.

## 14. Translate subtitles with a model (optional)

For a new or less known film there is often an English subtitle and none in your language. A third workflow can then translate the English one with a model, through OpenRouter, and hand the result to Bazarr, which saves it next to the video like any other subtitle. Unless you change the setting below, it does so only for a request that asks for it, such as "get me Metropolis, translate the subtitles".

It works like this:

1. Bazarr saves a subtitle and tells n8n, sending the text of the file along.
2. If the subtitle is in the language to translate from, the workflow waits some minutes, so Bazarr can finish looking for the other languages.
3. It asks Bazarr what the film or episode has now. If a subtitle in a language you want is there, it stops. By default it also stops when no request asked for a translation of that film or episode.
4. Otherwise it tells the chat, translates the text in a few calls to the model, and gives the file to Bazarr.

Only the texts go to the model. The times of the subtitle are kept as they are, so the translation is in step with the video exactly as the original was.

A translation costs money on each use: a film is about 1,000 to 2,000 subtitle entries, sent to the model and written back in the other language. The model's page on OpenRouter shows its price.

1. The language profile from step 13 must hold the language to translate from and the languages you want, with **Cutoff** empty. Bazarr does the searching; this workflow only looks at what was found.
2. Add the settings to `.env`. The example translates English into French, unless a French or Spanish subtitle was found:

   ```bash
   SUBTITLE_TRANSLATE_TO=fr
   SUBTITLE_TRANSLATE_SKIP_IF=es
   ```

   | Setting | Meaning |
   | --- | --- |
   | `SUBTITLE_TRANSLATE_TO` | The language to translate into, as the two-letter code Bazarr shows for it. Empty turns the translation off |
   | `SUBTITLE_TRANSLATE_FROM` | The language to translate from. `en` unless set |
   | `SUBTITLE_TRANSLATE_SKIP_IF` | Other languages that make a translation unnecessary, comma-separated. A subtitle in the language to translate into always does |
   | `SUBTITLE_TRANSLATE_ONLY_REQUESTED` | `true` unless set: translate only for a request that asked for the translation. `false`: for every subtitle Bazarr saves, unless the request declined it |
   | `SUBTITLE_TRANSLATE_NOTE` | An optional instruction for the model, for example `"Latin script"` or `"Brazilian Portuguese"` |
   | `SUBTITLE_TRANSLATE_MODEL` | The model that translates. It must support structured outputs. Dialogue needs a stronger model than reading requests does |
   | `SUBTITLE_TRANSLATE_WAIT_MINUTES` | How long the workflow waits before it decides. `5` unless set |
   | `SUBTITLE_TRANSLATE_ENTRIES_PER_CALL` | The largest number of subtitle entries given to the model in one call. A longer file is spread evenly over several calls. `300` unless set |

   Apply them:

   ```bash
   docker compose up -d n8n
   ```

3. In n8n, create one more credential, with exactly this name:

   | Credential name | Credential type | Values |
   | --- | --- | --- |
   | `Bazarr API key` | Header Auth | Name: `X-API-KEY`. Value: Bazarr's API key (Bazarr > Settings > General > Security) |

4. Import and publish the workflow:

   ```bash
   docker compose exec n8n n8n import:workflow --input=/workflows/subtitles.json
   docker compose exec n8n n8n publish:workflow --id=couchcallSubtitles
   ```

5. In Bazarr, open **Settings > Subtitles**, turn on **Custom Post-Processing** and enter this command on one line, with `N8N_WEBHOOK_SECRET` from `.env` in place of `<secret>`:

   ```
   sh -c 'curl -fsS -m 60 -H "X-Couchcall-Secret: $0" --data-urlencode "language=$1" --data-urlencode "id=$2" --data-urlencode "srt@$3" --data-urlencode "series_id=$4" -o /dev/null http://n8n:5678/webhook/couchcall-subtitles' <secret> {{subtitles_language_code2}} {{episode_id}} {{subtitles}} {{series_id}}
   ```

   Leave the score thresholds next to it off: with one on, Bazarr runs the command only for subtitles below that score. **Save**.

   Bazarr fills in each `{{...}}` only where it stands as a word of its own, which is why they are at the end and the command refers to them as `$1` to `$4`. Keep their order.
6. If Bazarr itself sends notifications to the chat, turn on its option not to notify for manual actions (**Settings > Notifications**). Bazarr counts the translated file as uploaded by hand and would announce it a second time.
7. Test it: ask the bot for a film that is not in the library yet and has no subtitle in your language, and add "translate the subtitles". When the download is imported, Bazarr fetches the English subtitle. After the wait, the chat gets the first message below, and some minutes later the second. The file appears next to the video, for example `Metropolis (1927).fr.srt`.

A request has to ask for the translation: "get me The General, translate the subtitles", "with AI translation", "prevedi titlove", or "sa AI prevodom". A request that says nothing about it gets the subtitles Bazarr finds and no translation, and nothing is said about it. For an episode, a translation asked for with its season counts, unless a request for the episode itself asked for or declined it. The latest request for a film, season or episode decides, whichever chat sent it. A request without subtitles (step 13) has nothing to translate.

With `SUBTITLE_TRANSLATE_ONLY_REQUESTED=false` every subtitle is translated without being asked for. A request can then decline it: "English subtitles are enough", "no AI translation", or "samo engleski titl".

The chat that asked for the film or episode is told. With `SUBTITLE_TRANSLATE_ONLY_REQUESTED=false`, a translation for something nobody asked the bot for is reported to the first chat in `ALLOWED_CHAT_IDS`.

| When | Message |
| --- | --- |
| The translation starts | Starting AI-powered translation of the subtitles for Metropolis (1927), from English to French. |
| Bazarr has saved the file | AI-translated French subtitles added for Metropolis (1927). |
| It could not be done | AI-powered translation failed for Metropolis (1927): could not reach the model. |
| A subtitle in a wanted language arrived while the model was working | A subtitle for Metropolis (1927) was found in the meantime. The AI translation was not saved. |

Nothing is said when no translation is needed.

Things to know:

- **Bazarr stops looking for the language it was given.** Once the translated file is there, that language counts as present. Bazarr still looks for the other languages of the profile, and a subtitle found later is saved beside the translated one.
- **A subtitle inside the video file triggers nothing.** When the video already carries English, Bazarr downloads no English file, so there is nothing to translate from. To get a file anyway, turn off **Use Embedded Subtitles** under **Settings > Subtitles**; Bazarr then counts only the files next to the video.
- **Only what a request asked to have translated is translated.** The request leaves a note that is kept for 30 days: for a film, and for a season, which covers its episodes, or a single episode. A subtitle for anything else is ignored without a message: a request that did not ask for the translation, what was in the library before, what you added in Radarr or Sonarr by hand, and what Bazarr finds after those 30 days. Set `SUBTITLE_TRANSLATE_ONLY_REQUESTED=false` to translate for every subtitle Bazarr saves.
- **A whole season means a message pair per episode.**

If something goes wrong:

- **Nothing happens after an English subtitle was downloaded.** Look at **Executions** of **Couchcall: subtitles** in n8n. With no execution there, Bazarr's command did not arrive: **System > Logs** in Bazarr has a line starting with "Post-processing result" that says why. A 403 means the secret in the command does not match `N8N_WEBHOOK_SECRET`.
- **An execution exists and stops early.** The step **Read the message** says why under `why`: no language to translate to is set, or the subtitle was in another language. A run that stops at **Only if it was requested** found no request that asked for a translation of the film or episode.
- **"The model did not return every line."** A model sometimes drops lines of a long list. The workflow asks once more for the calls concerned and gives up after that. Lower `SUBTITLE_TRANSLATE_ENTRIES_PER_CALL`, or choose a stronger model.
- **"Bazarr did not save the file."** The workflow asks Bazarr for ten minutes whether the file is there. **System > Logs** in Bazarr says what happened to the upload.
- **The translation is in the wrong script or variant.** Say which one you want in `SUBTITLE_TRANSLATE_NOTE`.
- **Letters with accents are wrong in the translation.** The English file was not saved as UTF-8. Check **Encode Subtitles To UTF-8** from step 13.

### Subtitles on command

Two commands work on what is already in the library. They are kept apart on purpose: one only downloads, the other only translates.

| Command | What it does |
| --- | --- |
| `/subtitles Metropolis` | Bazarr looks at once for the subtitles that are missing, in the languages of its profile. Nothing is translated |
| `/translate Metropolis` | The English subtitle is translated with the model of this step. Nothing is downloaded, and without an English subtitle the command fails |
| `/translate Metropolis from German` | The same, from the German subtitle instead |

For a show, name a season or an episode: `/translate Lantern Keeper season 2` or `/subtitles Lantern Keeper S02E03`. The title can be written in English or Serbian. If a film and a show share it, the bot asks which one is meant; add the word "film" or "show", or the year.

1. Do steps 2 to 4 above, also if you only want `/subtitles`: the command needs the `Bazarr API key` credential, and its workflow cannot be published without the subtitles workflow. For `/subtitles` alone, leave `SUBTITLE_TRANSLATE_TO` empty. The automatic translation needs steps 5 and 6 as well; the commands do not.
2. Import and publish the workflow, after `couchcallSubtitles` has been published:

   ```bash
   docker compose exec n8n n8n import:workflow --input=/workflows/subtitle-commands.json
   docker compose exec n8n n8n publish:workflow --id=couchcallSubtitleCommands
   ```

   n8n needs about a minute before a published workflow answers. Until then the bot says "Couchcall is unavailable right now."
3. Test it: send `/subtitles` with a film you have. The bot says what it looks for, and then what was found.

Things to know:

- **`/translate` translates from `SUBTITLE_TRANSLATE_FROM` unless the message names a language**, in English or Serbian: "from German", "sa nemačkog". The language to translate into is always `SUBTITLE_TRANSLATE_TO`. A language the model does not recognise is left out, and the setting is used; the first reply says which language is translated from.
- **`/translate` needs the subtitle to translate from as a file of its own.** One that is only inside the video file is not used, and the reply says so.
- **`/translate` does not look at `SUBTITLE_TRANSLATE_SKIP_IF`**, and a request that declined the translation does not stop it: the command is the newer wish. It does stop when there already is a subtitle in the language to translate to.
- **What `/subtitles` fetches is not translated**, not even for a title whose request allowed it. This holds for at least an hour after the command. Send `/translate` if you want it.
- **`/subtitles` uses the daily limit of your subtitle provider.** A search that finds nothing can also mean that the limit was reached.
- **A season is translated one episode at a time**, with one message at the start and one at the end.
- **A title without a language profile in Bazarr has its subtitles turned off** (see "Requests without subtitles"), and `/subtitles` leaves it that way.

If something goes wrong:

- **"I'm already translating…", but nothing is.** The earlier command broke off. Its mark expires by itself, an hour or more after the last time the command was sent. To remove the marks at once: `docker compose exec valkey sh -c "valkey-cli --scan --pattern 'couchcall:subtitle-command:*' | xargs -r valkey-cli del"`.
- **"Cannot publish workflow: … references workflow couchcallSubtitles".** Import and publish `subtitles.json` first.

### Subtitles from the sound of a video

A third command is for a film or episode that has no subtitle to download at all. It is optional, and costs money for each video: a speech-to-text model listens to the whole sound track. What a minute of sound costs is on the page of the model at [openrouter.ai/models](https://openrouter.ai/models); try a short video first.

The work is done by the transcriber, a service of its own in the stack (`transcriber/`). It cuts the sound out of the video with ffmpeg, in parts of five minutes, sends each part to the model, and puts the answers together into one subtitle file, named after the video and the language: `Metropolis (1927).de.srt`. Of the video, only the sound leaves the server, and only to OpenRouter. The text of the command goes there too, as with `/subtitles` and `/translate`: a model reads from it which title is meant.

| Command | What it does |
| --- | --- |
| `/transcribe Metropolis` | Subtitles are made from the sound, in the language that is spoken, and saved next to the video. Nothing is translated |
| `/transcribe Metropolis in German` | The same, and the model is told that German is spoken instead of working it out |
| `/transcribe Lantern Keeper S02E03` | One episode. A whole season is not taken |

1. In `.env`, add the line `COMPOSE_PROFILES=transcriber`, set `TRANSCRIBE_ENABLED=true`, and set `TRANSCRIBER_SECRET` and `OPENROUTER_API_KEY`; `.env.example` explains them. Then start the service and restart the relay: `docker compose up -d --build`.
2. In n8n, create one more credential. The name must match exactly.

   | Credential name | Credential type | Values |
   | --- | --- | --- |
   | `Transcriber secret` | Header Auth | Name: `X-Couchcall-Secret`. Value: `TRANSCRIBER_SECRET` from `.env` |

3. Import and publish `subtitle-commands.json` again, with the two commands of "Subtitles on command" above.
4. Test it: send `/transcribe` with a short video you have. The bot says that it starts, and later that the subtitles are ready and in which language.

Things to know:

- **The command is off until you turn it on.** With `TRANSCRIBE_ENABLED=false`, which is the default, the bot answers `/transcribe` with "…is turned off" and `/help` does not list it. To turn it off again later, set it back and run `docker compose up -d relay`; you can also stop the service with `docker compose stop transcriber`.
- **The subtitles are in the language that is spoken.** To have them in yours, send `/translate` afterwards; the message that they are ready says how.
- **The language is taken from the first part of the video in which someone speaks.** If it is heard wrong, delete the subtitle file and send the command again with the language: "in German", "na nemačkom".
- **A subtitle file that is already there is never replaced.** Delete it first if you want a new one.
- **A film takes a while**, and the bot waits up to six hours. Until then, the message that the work started says how far it is, for example "43%, about 12 min left", and is brought up to date every half minute. Only one `/transcribe` runs for a title at a time. `/subtitles` and `/translate` can run beside it: if one of them saves subtitles in the same language first, those are kept and the transcription ends by saying that the file is already there.
- **Two videos at a time.** A third `/transcribe` is refused until one of them is done.
- **If the transcriber is restarted, the work is lost** and the bot says that it was interrupted. Send the command again.
- **The subtitles are machine-made.** Expect wrong words, above all in names, songs and noisy scenes.

If something goes wrong:

- **"Making subtitles from the sound of a video is turned off."** `TRANSCRIBE_ENABLED` is not `true` in `.env`, or the relay was not restarted after it was changed.
- **"I couldn't reach the transcriber."** It is not running, or the `Transcriber secret` credential is missing in n8n. `docker compose ps transcriber` shows whether it runs, and `docker compose logs transcriber` why not.
- **"…does not match TRANSCRIBER_SECRET."** The value of the credential in n8n differs from the one in `.env`.
- **Bazarr does not show the new subtitle.** Open the title in Bazarr and choose **Scan Disk**. Bazarr only lists languages it knows a subtitle file name for.

## 15. Do not block boot when the drive is missing (recommended)

Without `nofail`, a boot with the drive unplugged can stop in emergency mode, which on a headless server means no SSH. Stop your media server and the stack so nothing is using the drive. Replace `<media-server>` with the name of your media server's service:

```bash
sudo systemctl stop <media-server>
docker compose stop
```

Edit `/etc/fstab` and replace the line for the drive with:

```
UUID=CEB24836B24824F5 /media/rpi5 ntfs-3g uid=1000,gid=1000,umask=022,nofail,x-systemd.device-timeout=15s 0 0
```

Apply and check before rebooting:

```bash
sudo umount /media/rpi5 && sudo mount -a && findmnt /media/rpi5
```

Start everything again **before** rebooting. Containers that were stopped by hand stay stopped across a reboot, so skipping this makes the reboot check fail for the wrong reason.

```bash
sudo systemctl start <media-server>
if mountpoint -q /media/rpi5; then docker compose up -d; else echo "Drive not mounted: stack not started"; fi
docker compose ps
```

Then reboot once and confirm that the drive is mounted and all eight services are running again:

```bash
findmnt /media/rpi5
docker compose ps
```

## 16. Use Couchcall from an LLM client (optional)

The bot in Telegram is one way in. The MCP server (`mcp/`) is a second one: it lets an LLM client on your network, such as the Code tab of the Claude desktop app, do what the bot does. You ask the client in plain words, and it calls the tools below. The answers go back to the client. Nothing the MCP server starts is written to Telegram, unless a chat asked the bot for the same title.

| Tool | What it does | In the chat |
| --- | --- | --- |
| `list_films` | Lists the films in the library, the latest ones, or how many there are | `/films` |
| `list_shows` | The same for TV shows | `/tv` |
| `list_downloads` | Lists what is being downloaded now, and how far it is | `/films status`, `/tv status` |
| `request_download` | Has a film, a season or an episode added and searched for | "get me Metropolis" |
| `find_subtitles` | Has Bazarr look for the subtitles a title misses | `/subtitles` |
| `translate_subtitles` | Has the subtitles of a title translated with the model of step 14 | `/translate` |
| `transcribe` | Has subtitles made from the sound of a video | `/transcribe` |
| `job_status` | Says how far the work on subtitles is that these tools started | |

The server is one more service in the stack. Its port is open on every address of the server, like the ports of the web UIs, so your router and firewall must keep it on the local network. A client must send a token with every call.

1. In `.env`, add the line `COMPOSE_PROFILES=mcp`, or `COMPOSE_PROFILES=transcriber,mcp` if you run the transcriber, and set `MCP_TOKEN` to a long random string:

   ```bash
   openssl rand -hex 32
   ```

2. Import and publish the workflows again. Each has a webhook of its own for the MCP server, which a workflow imported before does not have yet. Leave out the last two if you did not set them up in step 14; the three tools for subtitles then answer that Couchcall is unavailable.

   ```bash
   for name in request events commands subtitles subtitle-commands; do
     docker compose exec n8n n8n import:workflow --input=/workflows/$name.json
   done
   for id in couchcallRequest couchcallEvents couchcallCommands couchcallSubtitles couchcallSubtitleCommands; do
     docker compose exec n8n n8n publish:workflow --id=$id
   done
   ```

3. Start the service, and check that it runs. With it, the stack has nine services, or ten with the transcriber.

   ```bash
   if mountpoint -q /media/rpi5; then docker compose up -d --build; else echo "Drive not mounted: stack not started"; fi
   docker compose ps mcp
   ```

4. Check that it refuses a call without the token, and takes one with it. The first command prints `401`, the second `200`. If you changed `MCP_PORT` in `.env`, use your port in place of `8090`, here and in step 5:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST http://<server>:8090/mcp
   curl -s -o /dev/null -w '%{http_code}\n' -X POST http://<server>:8090/mcp \
     -H "Authorization: Bearer <MCP_TOKEN>" -H "Content-Type: application/json" \
     -H "Accept: application/json, text/event-stream" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```

5. Connect the client. For the Claude desktop app, run this once in a terminal on the computer the app runs on. It needs [Claude Code](https://code.claude.com/docs) installed there:

   ```bash
   claude mcp add --transport http couchcall http://<server>:8090/mcp --header "Authorization: Bearer <MCP_TOKEN>"
   ```

   Add `--scope user` to have the server in every project, not only in the folder you ran the command in.
6. Test it: in a new session in the Code tab, ask "which films do I have?". The client may first ask whether it may use the tool, and then lists the library.

Things to know:

- **Nothing is written to Telegram for what the MCP server starts**: no reply, no "Downloading" message, no message about a translation. Ask the client instead: `list_downloads` shows the downloads and `job_status` the work on subtitles. If a chat asked the bot for the same film or season, that chat is still told.
- **No model on the server reads the request.** The client is a model already and fills in the title, the year, the season and the rest. The rules of a request are the same as in the chat: a show needs a season, the free space is checked, and the same request is refused for an hour.
- **Work on subtitles runs as a job.** The tool answers as soon as the work has started, with the id of the job. `job_status` then says how far it is: the percent and the time left for a transcription, the episodes done for the translation of a season, and for the rest only whether it runs or has ended. A job is kept for a day after its last update.
- **Only what the MCP server started is a job.** A `/translate` sent in the chat is not listed.
- **`transcribe` is offered only while `TRANSCRIBE_ENABLED=true`**, as `/transcribe` is in the chat.
- **The replies are the ones the chat gets.** Some name a command, such as "Send /translate …". The client knows which tool that is.
- **The token is all that keeps others on your network from the tools.** It is sent in plain text over HTTP, so anyone who can read the traffic of your network can read it. Use the server only on a network you trust, and never open its port to the internet: do not forward it in your router.
- **To narrow who can reach the port**, block it in the firewall of the server for everything but your network. Or open it on one address only: set `MCP_BIND` in `.env` to the address the server has on your network, for example `MCP_BIND=192.168.1.10`, then run `docker compose up -d mcp`. A server that has a public address of its own needs one of the two.
- **The Chat tab of the Claude apps cannot reach it.** Connectors added there are called from Anthropic's servers, which cannot see your network.
- `MCP_PORT` in `.env` changes the port on the server. Use it in the addresses of steps 4 and 5.

If something goes wrong:

- **The client says the server failed to connect.** Check the address and the port from the computer the client runs on, with the first command of step 4. `401` there means the server is reached and the token in step 5 is wrong: `claude mcp remove couchcall`, then add it again.
- **"Couchcall is unavailable right now."** n8n did not answer the MCP server. Do step 2 again, and wait about a minute after publishing. `docker compose logs mcp` names the webhook that failed.
- **The service does not start.** `docker compose logs mcp` says which setting is wrong. `MCP_TOKEN` must have at least 16 characters.
- **`transcribe` is missing from the tools.** Set `TRANSCRIBE_ENABLED=true` and run `docker compose up -d mcp`. Then start a new session in the client.
- **A job stays "running".** Its run in n8n broke off. `job_status` says when the job was last updated; the job is removed a day after that.

## 17. Send qBittorrent through a VPN (optional)

Without this step, qBittorrent talks to trackers and peers from your own internet address. With it, qBittorrent runs behind [Gluetun](https://github.com/qdm12/gluetun), a VPN client in a container of its own: everything qBittorrent sends leaves through the VPN, and nothing leaves while the VPN is down.

Only qBittorrent goes through the VPN. Radarr, Sonarr, Prowlarr, Bazarr, n8n and the relay keep using your own connection.

It is kept in a second file, `compose.vpn.yaml` (for Docker Compose 2.24 and up), which Compose reads on top of `compose.yaml` once `.env` names it. Without that line in `.env`, the stack runs as before.

Gluetun knows many VPN services. [Its list](https://github.com/qdm12/gluetun-wiki/tree/main/setup/providers) has a page for each, with the name to use and what it needs to log in.

1. Get what your VPN service needs to log in. Its page in Gluetun's list says what that is and where to find it. For OpenVPN it is a username and password, and with many services these are separate from the email and password of your account: look for a section on manual setup or service credentials on the website of the service.
2. Add the line that turns the VPN on to `.env`, and fill in the VPN settings there. `.env.example` has them, with an explanation of each:

   ```bash
   COMPOSE_FILE=compose.yaml:compose.vpn.yaml
   VPN_SERVICE_PROVIDER=<name of the VPN service>
   VPN_TYPE=openvpn
   OPENVPN_USER=<username>
   OPENVPN_PASSWORD=<password>
   SERVER_COUNTRIES=Netherlands
   ```

   `SERVER_COUNTRIES` is optional. Leave it empty to let Gluetun pick a server in any country.
3. Start the stack again. It has one more service, `gluetun`, and qBittorrent is recreated behind it:

   ```bash
   if mountpoint -q /media/rpi5; then docker compose up -d; else echo "Drive not mounted: stack not started"; fi
   docker compose ps gluetun qbittorrent
   ```

   qBittorrent is started only once the VPN is connected, so the command waits for that, usually well under a minute. `gluetun` then shows as healthy.

4. Check that qBittorrent is behind the VPN. The first command prints the address qBittorrent is seen under, the second the address of your server. They must differ:

   ```bash
   docker compose exec qbittorrent curl -s https://ipinfo.io/ip
   curl -s https://ipinfo.io/ip
   ```

5. Open qBittorrent's web UI at the same address as before. Under **Tools > Options > Advanced**, set **Network interface** to `tun0`, save, and restart qBittorrent with `docker compose restart qbittorrent`. qBittorrent then uses the VPN and nothing else, also in the moment after a reboot of the server in which Gluetun has not closed the network yet.
6. Start a download from Radarr to see that it still arrives.

Nothing changes in Radarr, Sonarr or qBittorrent. Radarr and Sonarr keep reaching the download client at `qbittorrent`: while the VPN is on, that name leads to Gluetun, which qBittorrent sits behind. The web UI stays on `QBT_WEBUI_PORT`.

Things to know:

- **To turn the VPN off**, set **Network interface** in qBittorrent back to **Any interface**, remove the `COMPOSE_FILE` line from `.env` and run `docker compose up -d --remove-orphans`. The last option removes the Gluetun container, which is no longer part of the stack.
- **The torrent port is not opened on the server while the VPN is on**, and `QBT_TORRENT_PORT` is then only the port qBittorrent listens on behind the VPN. Peers would have to come in through the VPN, and many VPN services do not let them. Downloads still work, because qBittorrent connects to the peers itself. They can be slower for a torrent with few seeders, and you upload less.
- **Another VPN service** needs its own name in `VPN_SERVICE_PROVIDER` and what its page in Gluetun's list asks for: a username and password for OpenVPN, or `VPN_TYPE=wireguard` with `WIREGUARD_PRIVATE_KEY`, and for some services `WIREGUARD_ADDRESSES` and `WIREGUARD_PRESHARED_KEY`. The name must be written exactly as on that page.
- **After changing a VPN setting**, run `docker compose up -d`. Compose recreates Gluetun and qBittorrent together.
- **The version of Gluetun is fixed** in `compose.vpn.yaml`, like the versions of the other apps.

If something goes wrong:

- **Compose stops with "set VPN_SERVICE_PROVIDER in .env".** The `COMPOSE_FILE` line is there, but the name of the VPN service is empty.
- **`docker compose up -d` stops with "dependency failed to start: container ... gluetun ... is unhealthy".** The VPN did not connect within about a minute, so qBittorrent was not started, and neither were Radarr and Sonarr, which wait for it. `docker compose logs gluetun` says why: a name in `VPN_SERVICE_PROVIDER` it does not know, a login the VPN service refused, or no server in the country you named. Correct it in `.env` and run the command again.
- **The two addresses in step 4 are the same.** The VPN file is not read. `docker compose config --services` must list `gluetun`; if it does not, check the `COMPOSE_FILE` line in `.env`.
- **The web UI does not open, or Radarr reports that the download client is unavailable, after Gluetun restarted by itself.** qBittorrent lost the network it shared with it. Run `docker compose up -d --force-recreate qbittorrent`.
- **A download stays at "stalled" with the VPN on.** Nobody you can reach has the file; see the point on the torrent port above. Pick another release in **Activity > Queue**.

## Everyday commands

```bash
docker compose ps                 # what is running
docker compose logs -f relay      # follow one service's log
docker compose up -d --build      # apply a change of compose.yaml or .env, and rebuild the relay
docker compose down               # stop everything (settings are kept)
```

Every app runs a fixed version, named in `compose.yaml`. To update one, raise its version there and run `docker compose up -d`. Update one app at a time, and read its release notes first when the first number of the version changes.

App settings, n8n workflows and credentials are stored in Docker named volumes (`couchcall_radarr-config`, `couchcall_n8n-data` and so on). `docker compose down -v` deletes them; do not use `-v` unless you want to start from scratch.
