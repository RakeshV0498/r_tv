# R TV

IPTV web app (Netflix-style) over iptv-org channels. Runs on a Raspberry Pi 3B+ (1 GB RAM, shared with another app), wrapped for Android phone/TV with Capacitor later.

## Layout
- `server/` Fastify + TypeScript. Node 22 built-in `node:sqlite` (no native deps). `src/ingest.ts` pulls iptv-org, `src/proxy.ts` is the HLS proxy (SSRF-guarded), `src/health.ts` hides dead streams.
- `server/src/epg.ts` streaming XMLTV parser/refresh (EPG_URLS); `ingest.ts` also parses extra M3U playlists (EXTRA_M3U_URLS).
- Priorities: Kids (category `kids`) then `PRIORITY_LANGUAGE` (default `tam`) are pinned on Home and have their own tabs.
- `web/` React + Vite + hls.js. D-pad navigation in `src/spatialNav.ts` (elements need `data-focusable`).
- `Dockerfile`, `docker-compose.yml`, `scripts/deploy.sh`, `docs/pi-setup.md`: deployment.

## Commands
- `npm install`, `npm run build`, `npm test`
- Dev: `npm run dev:server` (port 3000) and `npm run dev:web` (Vite proxies `/api`).

## Rules
- Keep memory low: no big deps, no transcoding, low concurrency.
- Streams always go through `/api/proxy`; never weaken `assertPublicUrl`.
- Only iptv-org public channels; skip `is_nsfw` and closed channels.
- Build Docker images on the laptop, not the Pi.
- No secrets in the repo (`TS_AUTHKEY` lives in `.env` on the Pi).
