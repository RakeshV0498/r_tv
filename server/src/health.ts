import type { DatabaseSync } from "node:sqlite";
import { queryChannels, setAlive, type ChannelRow } from "./db.js";
import { assertPublicUrl } from "./proxy.js";

async function isAlive(url: string): Promise<boolean> {
  try {
    await assertPublicUrl(url);
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { Range: "bytes=0-1023" } });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

/** Probe every stream with low concurrency (the Pi is small) and hide the dead ones. */
export async function checkAll(db: DatabaseSync, concurrency = 4): Promise<{ checked: number; dead: number }> {
  const rows: ChannelRow[] = [];
  for (let offset = 0; ; ) {
    const page = queryChannels(db, { includeDead: true, limit: 500, offset });
    if (!page.length) break;
    rows.push(...page);
    offset += page.length;
  }
  let dead = 0;
  let i = 0;
  const worker = async (): Promise<void> => {
    while (i < rows.length) {
      const r = rows[i++];
      const ok = await isAlive(r.url);
      if (!ok) dead++;
      setAlive(db, r.id, ok);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { checked: rows.length, dead };
}
