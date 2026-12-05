# Pi deployment

Target: Raspberry Pi 3B+ (`mediaserver`, 64-bit Debian trixie, Docker + Compose already installed).
It already runs `r_flix` on port 8080 with its own Tailscale sidecar, so R TV uses port 3000
and its own sidecar, with memory limits (about 200 MB app, 80 MB Tailscale).

## One-time
1. Reserve `192.168.0.140` for the Pi in your router.
2. In the Tailscale admin console: enable MagicDNS and HTTPS, then create a reusable auth key.
3. On the Pi: `mkdir -p ~/r_tv && echo 'TS_AUTHKEY=tskey-...' > ~/r_tv/.env && chmod 600 ~/r_tv/.env`

## Deploy / update (from your laptop)
```
PI=rakesh@192.168.0.140 scripts/deploy.sh
```
Builds the arm64 image locally (never on the Pi), loads it over SSH and runs `docker compose up -d`.

## Access
- LAN: `http://192.168.0.140:3000`
- Tailnet: `https://r-tv.<tailnet>.ts.net`

## Notes
- Data (SQLite) lives in `~/r_tv/data`. It is rebuilt nightly from iptv-org, so backups are optional.
- The container fetches `iptv-org.github.io` on start and daily, then health-checks streams (set `HEALTH_CHECK=0` to skip).
- Logs: `docker logs -f r_tv`.

## Priorities, links and program guide
- Home shows two pinned sections first: **Kids (worldwide)**, then the priority language (`PRIORITY_LANGUAGE`, default `tam` = Tamil). Both have their own tab listing every channel, with filters.
- Each channel keeps up to 5 links (iptv-org `streams.json`). The player fails over to the next link automatically, and the health check promotes the first live link.
- `EXTRA_M3U_URLS` (in `~/r_tv/.env`): comma-separated M3U playlists merged into the channel list (ids prefixed `m3u0:`, `m3u1:`...).
- `EPG_URLS` (in `~/r_tv/.env`): comma-separated XMLTV guides (`.xml` or `.xml.gz`). Programmes for the next 36 hours are matched to channels by id, then by name, and shown as Now/Next in the player and in the channel list. Refreshed every 6 hours. Keep the list short (RAM): prefer per-country guides over "all sources" files.
- After editing `.env`: `cd ~/r_tv && docker compose up -d` (recreates `r_tv` only).
