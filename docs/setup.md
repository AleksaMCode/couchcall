# Setup: media stack

Follow these steps once on the server, in order. At the end, a film and a season added by hand in Radarr and Sonarr download and appear in Plex.

Replace `<server>` with the server's address on your network. Menu names can differ slightly between app versions.

## 1. Prepare the drive

The media drive is mounted at `/media/rpi5` and already has the `Media` folder. The download folders go next to it, on the same drive, so Radarr and Sonarr can hardlink finished files into the library instead of copying them.

`/media/rpi5` is an ordinary empty folder on the SSD whenever the drive is not mounted. Anything created there at that moment lands on the SSD, and Docker cannot tell the difference. So the drive is checked before the folders are created and before Docker is allowed to start.

**Confirm the drive is mounted.** This must print one line naming the drive (for example `/dev/sda1`). If it prints nothing, mount the drive before going on.

```bash
findmnt /media/rpi5
```

**Create the download folders.** The command does nothing if the drive is not mounted.

```bash
mountpoint -q /media/rpi5 && mkdir -p /media/rpi5/torrents/movies /media/rpi5/torrents/tv || echo "Drive not mounted: nothing created"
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

## 2. Start the stack

```bash
git clone https://github.com/AleksaMCode/couchcall.git
cd couchcall
cp .env.example .env
```

Check the values in `.env` (the defaults match this server), then:

```bash
mountpoint -q /media/rpi5 && docker compose up -d || echo "Drive not mounted: stack not started"
docker compose ps
```

Always start the stack by hand this way, with the mount check in front. All four services should show as running. If qBittorrent fails with "bind source path does not exist", the `torrents` folder from step 1 is missing.

Each app's port comes from `.env`. The table shows the defaults; if you changed a value, use yours.

| App | Address | Port setting in `.env` |
| --- | --- | --- |
| qBittorrent | `http://<server>:18080` | `QBT_WEBUI_PORT` |
| Prowlarr | `http://<server>:9696` | `PROWLARR_PORT` |
| Radarr | `http://<server>:7878` | `RADARR_PORT` |
| Sonarr | `http://<server>:8989` | `SONARR_PORT` |

These settings behave differently when the apps talk to each other inside Docker:

- `QBT_WEBUI_PORT` also changes the port qBittorrent listens on inside its container. Radarr and Sonarr must connect to that same value.
- `PROWLARR_PORT`, `RADARR_PORT` and `SONARR_PORT` only change the port on the server. Between containers these apps always use 9696, 7878 and 8989.

## 3. qBittorrent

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

## 4. Radarr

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
7. **Settings > General**: note the **API Key**. Prowlarr needs it in step 6.

## 5. Sonarr

Same as Radarr, with these differences:

1. Root folder: `/data/Media/TV Shows/Shows`.
2. Download client: the same host and port as in Radarr (`qbittorrent`, and the value of `QBT_WEBUI_PORT`), with category `tv`.
3. The same two profiles, `Couchcall-1080p` and `Couchcall-2160p`.
4. Size limits apply per episode.
5. **Settings > Media Management**: set the season folder format to match the existing library (`Season {season}` gives "Season 1", `Season {season:00}` gives "Season 01").
6. Note the **API Key** under Settings > General.

## 6. Prowlarr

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

## 7. Import the existing library

This tells Radarr and Sonarr what is already on the drive, so they do not download it again. It does not move or rename existing files.

- **Radarr > Movies > Library Import**: choose `/data/Media/Films`. Set Monitor to **None** for everything, check the matches, then import.
- **Sonarr > Series > Library Import**: choose `/data/Media/TV Shows/Shows`. Set Monitor to **None**, check the matches, then import.

With Monitor set to None, nothing is downloaded or upgraded for the existing library.

## 8. Test by hand

1. **Radarr > Movies > Add New**: search for a film you do not have. Root folder `/data/Media/Films`, profile `Couchcall-1080p`, tick "Start search for missing movie". Add.
2. **Radarr > Activity > Queue**: the download appears. It also shows in qBittorrent under the `movies` category.
3. When it finishes, the film appears under `/media/rpi5/Media/Films/` and, shortly after, in Plex.
4. **Sonarr > Series > Add New**: add a show with Monitor set to **None**. Open the show, then use the search icon next to one season. Confirm it downloads into `TV Shows/Shows/<Show>/` and appears in Plex.

Check that hardlinks work: the two paths below should show the same inode number in the first column.

```bash
ls -i "/media/rpi5/torrents/movies/<download folder>/<file>" "/media/rpi5/Media/Films/<film folder>/<file>"
```

If Plex does not pick up new files by itself, add **Settings > Connect > Plex Media Server** in Radarr and Sonarr, with a path mapping from `/data/Media` to `/media/rpi5/Media`.

## 9. Do not block boot when the drive is missing (recommended)

Without `nofail`, a boot with the drive unplugged can stop in emergency mode, which on a headless server means no SSH. Stop Plex and the stack so nothing is using the drive:

```bash
sudo systemctl stop plexmediaserver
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
sudo systemctl start plexmediaserver
mountpoint -q /media/rpi5 && docker compose up -d || echo "Drive not mounted: stack not started"
docker compose ps
```

Then reboot once and confirm that the drive is mounted and all four services are running again:

```bash
findmnt /media/rpi5
docker compose ps
```

## Everyday commands

```bash
docker compose ps                 # what is running
docker compose logs -f radarr     # follow one app's log
docker compose pull && docker compose up -d   # update the images
docker compose down               # stop everything (settings are kept)
```

App settings are stored in Docker named volumes (`couchcall_radarr-config` and so on). `docker compose down -v` deletes them; do not use `-v` unless you want to start from scratch.
