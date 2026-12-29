# Changelog

All notable changes to this project are written down in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `/translate <title> from <language>` translates from the subtitle in that language instead of the one set in `SUBTITLE_TRANSLATE_FROM`. (PR #16)
- Optional: the transcriber, a service in the stack that makes subtitles from the sound of a video. ffmpeg cuts the sound into parts, and a speech-to-text model, reached through OpenRouter, writes each part down. The subtitle file is saved next to the video, named with the language that was heard or given. (PR #16)
- `/transcribe <title>` has the transcriber make subtitles for a film or one episode in the library, for when there are none to download. The language is heard from the sound, or named in the message: `/transcribe Metropolis in German`. The chat is told when it starts, how far it is, and how it ended, and Bazarr is told to look at the files again. Nothing is translated: send `/translate` afterwards for that. The command is off until `TRANSCRIBE_ENABLED=true` is set. (PR #16)
- Optional: an MCP server, a service in the stack that lets an LLM client on the local network, such as the Code tab of the Claude desktop app, do what the bot does. Its tools list the library and the downloads (`list_films`, `list_shows`, `list_downloads`), ask for a film, a season or an episode (`request_download`), and have subtitles looked for, translated or made from the sound (`find_subtitles`, `translate_subtitles`, `transcribe`). `job_status` says how far the work on subtitles is. A client must send the token set in `MCP_TOKEN`. The answers go back to the client: nothing the MCP server starts is written to Telegram, unless a chat asked for the same title. (PR #17)
- Optional: a VPN for qBittorrent. A second Compose file, `compose.vpn.yaml`, puts qBittorrent behind Gluetun, so that its traffic leaves through a VPN service and stops while the VPN is down. One line in `.env`, `COMPOSE_FILE=compose.yaml:compose.vpn.yaml`, turns it on; Radarr and Sonarr need no change. (PR #18)

### Changed

- The relay and the MCP server share one Go module, `shared/`, for the calls to n8n. Their Docker images are built from the root of the repository. (PR #17)
- A subtitle is translated by AI only when the request asks for it, as "get me Metropolis, translate the subtitles"; the reply then says "with AI translation". A request that says nothing still gets subtitles, without a translation. With `SUBTITLE_TRANSLATE_ONLY_REQUESTED=false`, every subtitle is still translated unless the request declines it. (PR #19)

### Fixed

- `/translate` no longer stays silent, and no longer keeps the title locked, when the subtitle file could not be read or there was nothing to translate after all. (PR #17)

## [1.0.0] - 2026-12-20

The first release: a self-hosted Telegram bot that turns a message like "get me Metropolis" into a film or TV episode in your media server's library.

### Added

#### Requests

- Ask for a film, a season or a single episode in plain words, in English or Serbian. A model, reached through OpenRouter, reads the message.
- Ask for 4K in the message. The default is 1080p.
- When several titles match, the bot asks for what tells them apart, such as the year.
- A title that is already in the library, or was requested a short while ago, is not requested again.
- A request is refused when the drive is low on free space, with separate limits for films and shows.
- Say "no subs" or "no AI translation" to turn off subtitles, or only their translation, for a request.

#### Messages about downloads

- The chat that asked is told when a download starts, when the file is in the library, and when a download needs help.
- The "Downloading" message is updated every minute with the progress and the time left.
- The bot says when nothing has been found yet, and when a download stays stalled.

#### Library commands

- `/films` and `/tv` list the whole library (`all`), the latest downloads (a number), how many titles there are (`count`) and what is being downloaded now (`status`).

#### Subtitles

- Bazarr downloads subtitles for films and shows.
- Optional: a model translates a subtitle when Bazarr finds none in your language.
- Optional: `/subtitles <title>` looks for missing subtitles at once, and `/translate <title>` translates the English subtitle file of a title in the library.

#### Running it

- One Docker Compose stack with the relay, n8n, Valkey, Radarr, Sonarr, Prowlarr, qBittorrent and Bazarr, each image at a fixed version.
- No port has to be opened to the internet: the relay only makes outbound connections. It ignores every chat that is not on its allowlist.
- A [setup guide](docs/setup.md), from preparing the drive to testing the bot.

### Known limitations

- A whole show cannot be requested at once, only a season or an episode.
- `/translate` needs the English subtitle as a file of its own. One inside the video file is not used.

[1.0.0]: https://github.com/AleksaMCode/couchcall/releases/tag/1.0.0
