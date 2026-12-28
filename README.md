# <img src="./resources/icon.svg" alt="couchcall logo" width="150" align="right"> couchcall

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Go 1.27.5](https://img.shields.io/badge/go-1.27.5-00ADD8.svg?logo=go)](https://go.dev/dl/)
[![Code style (go): golangci-lint](<https://img.shields.io/badge/code%20style%20(go)-golangci--lint-00ADD8.svg>)](https://golangci-lint.run/)
[![Node.js 22.5+](https://img.shields.io/badge/node.js-%E2%89%A522.5-5FA04E.svg?logo=nodedotjs)](https://nodejs.org/)
[![Code style (js): Prettier](https://img.shields.io/badge/code%20style%20(js)-prettier-ff69b4.svg?logo=prettier)](https://prettier.io/)
[![N8N 3.4.3](https://img.shields.io/badge/n8n-3.4.3-EA4B71.svg?logo=n8n)](https://n8n.io/)
![Tests](https://github.com/AleksaMCode/couchcall/actions/workflows/tests.yml/badge.svg?branch=main)
[![Code coverage](https://codecov.io/gh/AleksaMCode/couchcall/graph/badge.svg)](https://codecov.io/gh/AleksaMCode/couchcall)
![Latest release](https://img.shields.io/github/v/release/AleksaMCode/couchcall)

**Couchcall** is a self-hosted Telegram bot that turns a message like "get me Metropolis" into a film or TV episode in your media server's library. It runs on a home server with nothing exposed to the internet.

If you also use an LLM client, an optional [MCP](https://modelcontextprotocol.io/) server lets it do what the bot does, from your own network.

> [!NOTE]
> See [docs/setup.md](docs/setup.md) for how to set the stack up on the server.

![Architecture overview: how Telegram, the relay, n8n, Radarr, Sonarr, Prowlarr, qBittorrent and its optional VPN, Bazarr, the transcriber, the MCP server and the media server talk to each other](./resources/architecture.svg)

> [!TIP]
> Couchcall never talks to the media server; it only places finished files in your library folders. Any media server that watches those folders and updates its library when files are added, changed or removed will work, for example [Plex](https://www.plex.tv/) or [Jellyfin](https://jellyfin.org/).

## Quick start

1. Prepare the media drive first: follow [step 1 of the setup guide](docs/setup.md#1-prepare-the-drive). It checks that the drive is mounted and creates the `torrents` folders. The stack will not start without them.
2. Create a Telegram bot with @BotFather to get a token ([step 2](docs/setup.md#2-create-the-telegram-bot)).
3. Create your settings file, fill in the token and the two secrets ([step 3](docs/setup.md#3-configure-and-start-the-stack)), and start the stack:

   ```bash
   cp .env.example .env
   docker compose up -d --build
   ```

4. Continue with the [setup guide](docs/setup.md#4-qbittorrent) from step 4 to configure each app and test the bot.

> [!TIP]
> The bot is all you need. The MCP server and the VPN for qBittorrent are extras that you can add at any time afterwards.

## How it works

- **relay** (`relay/`): a small Go service that receives your Telegram messages by long polling and forwards them to n8n on the local network. It only makes outbound connections, so no port has to be opened to the internet. It ignores every chat that is not on its allowlist.
- **n8n**: runs the workflow that handles each message (`n8n/workflows/`). A model, reached through [OpenRouter](https://openrouter.ai/), works out which film, season or episode the message means, in English or Serbian. The workflow then looks it up in Radarr or Sonarr, adds it, starts the search, and replies in the chat. A second workflow receives events from Radarr and Sonarr and tells the chat when the download starts, when the file has been imported into the library, and when it failed. A third writes into that message how far a download is and reports one that stays stalled. A fourth answers the `/films` and `/tv` commands, which list the library and the active downloads. An optional fifth translates a subtitle with a model when Bazarr finds none in your language, and an optional sixth works on the subtitles of a title on command: it looks for them (`/subtitles`), translates them (`/translate`), or has them made from the sound of the video (`/transcribe`). The workflows' JavaScript is kept in `n8n/code/` and tested; [n8n/README.md](n8n/README.md) explains how.
- **Radarr, Sonarr, Prowlarr, qBittorrent**: find, download and file the film or episode in the library folder your media server watches.
- **Gluetun** (optional and off by default): a VPN client that qBittorrent can be put behind, so that its traffic leaves through a VPN service and stops when the VPN is down. It is kept in a second Compose file, `compose.vpn.yaml`, that one line in `.env` turns on. [Step 17 of the setup guide](docs/setup.md#17-send-qbittorrent-through-a-vpn-optional) sets it up.
- **Bazarr**: downloads subtitles for what Radarr and Sonarr hold and saves them next to the video files.
- **transcriber** (`transcriber/`, optional and off by default): a small Go service for a film or episode that has no subtitles to download. On `/transcribe` it cuts the sound out of the video with [ffmpeg](https://ffmpeg.org/), has a speech-to-text model on OpenRouter write down what is said, and saves the result as a subtitle file next to the video, in the language that is spoken. `/translate` can then translate it.
- **mcp** (`mcp/`, optional and off by default): a small Go service that offers the bot's abilities to an LLM client as [MCP](https://modelcontextprotocol.io/) tools: list the library and the downloads, ask for a film, a season or an episode, and have subtitles looked for, translated or made from the sound. It is meant for the local network: its port is open on every address of the server, so the router or firewall must keep it there. It checks a token on every call, and asks the same n8n workflows as the relay. The answers go back to the client, and nothing it starts is written to Telegram, unless a chat asked the bot for the same title: that chat is still told. [Step 16 of the setup guide](docs/setup.md#16-use-couchcall-from-an-llm-client-optional) sets it up.

The workflow that handles a message, node by node, as it is laid out in n8n. Click the image to open it at full size.

[![The request workflow: every n8n node and connection, from the relay's message to the reply in the chat](./resources/workflow-request.svg)](./resources/workflow-request.svg)

## Disclaimer

> [!IMPORTANT]
> Couchcall is a tool for organising media you are allowed to have. It contains no films, shows or subtitles, points to no source of them, and does not condone downloading or sharing copyrighted material without permission, or any other illegal use.
>
> If you run Couchcall, you are responsible for how you use it:
>
> - Make sure you have the right to download, keep and watch every file it fetches for you, and every subtitle Bazarr, the translation workflow or the transcriber saves.
> - Check the laws of your country on downloading and sharing media and on torrenting. They differ from country to country, and a torrent client also uploads what it downloads.
> - Follow the terms of the services you connect to it, such as indexers, OpenSubtitles.com and OpenRouter.
>
> The software is provided as it is, without warranty, under the [MIT License](LICENSE). Nothing in this repository is legal advice.
