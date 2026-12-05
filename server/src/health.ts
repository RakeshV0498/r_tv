import type { DatabaseSync } from "node:sqlite";
import { queryChannels, updateStreams, type ChannelRow, type StreamLink } from "./db.js";
import { assertPublicUrl } from "./proxy.js";

async function isAlive(link: StreamLink): Promise<boolean> {
  try {
    await assertPublicUrl(link.url);
    const headers: Record<string, string> = { Range: "bytes=0-1023" };
    if (link.ua) headers["user-agent"] = link.ua;
    if (link.ref) headers.referer = link.ref;
    const res = await fetch(link.url, { signal: AbortSignal.timeout(8_000), headers });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Probe each channel's links in order (low concurrency: the Pi is small). The first live link becomes
 * the primary one; dead links drop to the end. A channel with no live link is hidden.
 */
export async function checkAll(db: DatabaseSync, concurrency = 4): Promise<{ checked: number; dead: number }> {
  const rows: ChannelRow[] = [];
  for (let offset = 0; ; ) {
    const page = queryChannels(db, { includeDead: true, limit: 500, offset });
    if (!page.length) break;
    rows.push(...page);
    offset += page.length;
  }
  // Kids and Tamil channels are the priority: check them first.
  const prio = (r: ChannelRow): number => (r.categories.includes("kids") ? 0 : r.languages.includes("tam") ? 1 : 2);
  rows.sort((a, b) => prio(a) - prio(b));
  let dead = 0;
  let i = 0;
  const worker = async (): Promise<void> => {
    while (i < rows.length) {
      const r = rows[i++];
      const links = r.streams ?? [];
      const down: StreamLink[] = [];
      let k = 0;
      // Stop at the first live link; links after it stay untested but keep their order.
      for (; k < links.length; k++) {
        if (await isAlive(links[k])) break;
        down.push(links[k]);
      }
      const ok = k < links.length;
      if (!ok) dead++;
      updateStreams(db, r.id, ok ? [links[k], ...links.slice(k + 1), ...down] : down, ok);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { checked: rows.length, dead };
}
