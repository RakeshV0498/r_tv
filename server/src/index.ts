import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { countChannels, openDb } from "./db.js";
import { buildApp } from "./app.js";
import { loadCustomPlaylist, loadFixtures, refreshExtraPlaylists, refreshFromApi } from "./ingest.js";
import { refreshEpg } from "./epg.js";
import { checkAll } from "./health.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const dbPath = process.env.DB_PATH ?? resolve(here, "../../data/r_tv.db");
const webDir = process.env.WEB_DIR ?? resolve(here, "../../web/dist");
const port = Number(process.env.PORT ?? 3000);
const REFRESH_MS = 24 * 3600 * 1000;
const EPG_MS = 6 * 3600 * 1000;
const csv = (v: string | undefined): string[] => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
/** Extra channel playlists (M3U) and XMLTV program guides, comma separated. */
const EXTRA_M3U_URLS = csv(process.env.EXTRA_M3U_URLS);
const EPG_URLS = csv(process.env.EPG_URLS);
/** Your own channels: an M3U file in the data volume (default /data/custom.m3u), read on every start and refresh. */
const CUSTOM_M3U = process.env.CUSTOM_M3U ?? resolve(dirname(dbPath), "custom.m3u");

const db = openDb(dbPath);
const app = buildApp(db, webDir);

function loadCustom(): void {
  try {
    const n = loadCustomPlaylist(db, CUSTOM_M3U);
    if (n) app.log.info(`loaded ${n} custom channels from ${CUSTOM_M3U}`);
  } catch (e) {
    app.log.warn(`custom playlist failed: ${(e as Error).message}`);
  }
}

async function refresh(): Promise<void> {
  try {
    const n = await refreshFromApi(db);
    app.log.info(`refreshed ${n} channels from iptv-org`);
    if (EXTRA_M3U_URLS.length) app.log.info(`added ${await refreshExtraPlaylists(db, EXTRA_M3U_URLS)} channels from extra playlists`);
    loadCustom();
    void refreshGuide(); // don't wait for the (slow) health check
    if (process.env.HEALTH_CHECK !== "0") {
      const r = await checkAll(db);
      app.log.info(`health check: ${r.dead}/${r.checked} dead`);
    }
  } catch (e) {
    app.log.warn(`refresh failed: ${(e as Error).message}`);
    if (countChannels(db) === 0) {
      const n = loadFixtures(db, resolve(here, "../fixtures/sample.json"));
      app.log.warn(`loaded ${n} sample channels as a fallback`);
    }
    loadCustom();
    void refreshGuide();
  }
}

async function refreshGuide(): Promise<void> {
  if (!EPG_URLS.length) return;
  try {
    app.log.info(`guide: ${await refreshEpg(db, EPG_URLS)} programmes loaded`);
  } catch (e) {
    app.log.warn(`guide refresh failed: ${(e as Error).message}`);
  }
}

await app.listen({ port, host: "0.0.0.0" });
void refresh();
setInterval(() => void refreshGuide(), EPG_MS).unref();
setInterval(() => void refresh(), REFRESH_MS).unref();
