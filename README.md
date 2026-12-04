# <img src="./resources/icon.svg" alt="couchcall logo" width="150" align="right"> couchcall

**Couchcall** is a self-hosted Telegram bot that turns a message like "get me Dune Part Two" into a film or TV episode in your [Plex](https://watch.plex.tv/) library. It runs on a home server with nothing exposed to the internet.

> [!NOTE]
> See [docs/setup.md](docs/setup.md) for how to set the stack up on the server.

## Quick start

1. Prepare the media drive first: follow [step 1 of the setup guide](docs/setup.md#1-prepare-the-drive). It checks that the drive is mounted and creates the `torrents` folders. The stack will not start without them.
2. Create your settings file and start the stack:

   ```bash
   cp .env.example .env
   docker compose up -d
   ```

3. Continue with the [setup guide](docs/setup.md#3-qbittorrent) from step 3 to configure each app.
