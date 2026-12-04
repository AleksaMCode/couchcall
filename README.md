# <img src="./resources/icon.svg" alt="couchcall logo" width="150" align="right"> couchcall

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Go 1.27.4](https://img.shields.io/badge/go-1.27.4-00ADD8.svg?logo=go)](https://go.dev/dl/)
[![Code style: golangci-lint](<https://img.shields.io/badge/code%20style%20(go)-golangci--lint-00ADD8.svg>)](https://golangci-lint.run/)
[![N8N 3.4.3](https://img.shields.io/badge/n8n-3.4.3-EA4B71.svg?logo=n8n)](https://n8n.io/)
![Tests](https://github.com/AleksaMCode/couchcall/actions/workflows/tests.yml/badge.svg?branch=main)
[![Code coverage](https://codecov.io/gh/AleksaMCode/couchcall/graph/badge.svg)](https://codecov.io/gh/AleksaMCode/couchcall)
![Latest release](https://img.shields.io/github/v/release/AleksaMCode/couchcall)

**Couchcall** is a self-hosted Telegram bot that turns a message like "get me Dune Part Two" into a film or TV episode in your [Plex](https://watch.plex.tv/) library. It runs on a home server with nothing exposed to the internet.

> [!NOTE]
> See [docs/setup.md](docs/setup.md) for how to set the stack up on the server.

> [!TIP]
> It does not have to be Plex. Couchcall never talks to the media server; it only places finished files in your library folders. Any media server that watches those folders and updates its library when files are added, changed or removed will work, for example [Jellyfin](https://jellyfin.org/) should work without issues.

## Quick start

1. Prepare the media drive first: follow [step 1 of the setup guide](docs/setup.md#1-prepare-the-drive). It checks that the drive is mounted and creates the `torrents` folders. The stack will not start without them.
2. Create a Telegram bot with @BotFather to get a token ([step 2](docs/setup.md#2-create-the-telegram-bot)).
3. Create your settings file, fill in the token and the two secrets ([step 3](docs/setup.md#3-configure-and-start-the-stack)), and start the stack:

   ```bash
   cp .env.example .env
   docker compose up -d --build
   ```

4. Continue with the [setup guide](docs/setup.md#4-qbittorrent) from step 4 to configure each app and test the bot.

## How it works

- **relay** (`relay/`): a small Go service that receives your Telegram messages by long polling and forwards them to n8n on the local network. It only makes outbound connections, so no port has to be opened to the internet. It ignores every chat that is not on its allowlist.
- **n8n**: runs the workflow that handles each message.
- **Radarr, Sonarr, Prowlarr, qBittorrent**: find, download and file the film or episode in the library folder your media server watches.

## Development

The `Makefile` wraps the common tasks.

| Command | What it does |
| --- | --- |
| `make build` | Build the relay binary into `relay/bin/` |
| `make run` | Run the relay locally with the settings from `.env` |
| `make test` | Run the relay's tests |
| `make fmt` | Format the relay's code |
| `make lint` | Lint the relay's code and report unformatted files |
| `make audit` | Check the relay for known vulnerabilities |
| `make up` | Build and start every service (refuses if the media drive is not mounted) |
| `make down` | Stop and remove the containers; settings and data are kept |
| `make destroy` | Stop everything and delete all volumes, after asking for confirmation |

The relay needs Go. Formatting and linting use [golangci-lint](https://golangci-lint.run/) v2, configured in `relay/.golangci.yml`.
