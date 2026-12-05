import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { countChannels, openDb } from "./db.js";
import { buildApp } from "./app.js";
import { loadFixtures, refreshFromApi } from "./ingest.js";
import { checkAll } from "./health.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const dbPath = process.env.DB_PATH ?? resolve(here, "../../data/r_tv.db");
const webDir = process.env.WEB_DIR ?? resolve(here, "../../web/dist");
const port = Number(process.env.PORT ?? 3000);
const REFRESH_MS = 24 * 3600 * 1000;

const db = openDb(dbPath);
const app = buildApp(db, webDir);

async function refresh(): Promise<void> {
  try {
    const n = await refreshFromApi(db);
    app.log.info(`refreshed ${n} channels from iptv-org`);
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
  }
}

await app.listen({ port, host: "0.0.0.0" });
void refresh();
setInterval(() => void refresh(), REFRESH_MS).unref();
