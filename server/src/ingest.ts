import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { upsertChannels, type Channel } from "./db.js";

const API = "https://iptv-org.github.io/api";

interface ApiChannel {
  id: string;
  name: string;
  country?: string;
  categories?: string[];
  is_nsfw?: boolean;
  closed?: string | null;
  logo?: string;
}
interface ApiStream {
  channel: string | null;
  url: string;
  quality?: string | null;
}
interface ApiLogo {
  channel: string;
  url: string;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const qualityRank = (q?: string | null): number => parseInt(q ?? "", 10) || 0;

/** Merge iptv-org channels, streams and logos into one stream per channel. */
export function mergeApi(channels: ApiChannel[], streams: ApiStream[], logos: ApiLogo[]): Channel[] {
  const logoByChannel = new Map<string, string>();
  for (const l of logos) if (!logoByChannel.has(l.channel)) logoByChannel.set(l.channel, l.url);

  const bestStream = new Map<string, ApiStream>();
  for (const s of streams) {
    if (!s.channel || !/^https?:\/\//.test(s.url)) continue;
    const cur = bestStream.get(s.channel);
    if (!cur || qualityRank(s.quality) > qualityRank(cur.quality)) bestStream.set(s.channel, s);
  }

  const out: Channel[] = [];
  for (const c of channels) {
    if (c.is_nsfw || c.closed) continue;
    const s = bestStream.get(c.id);
    if (!s) continue;
    out.push({
      id: c.id,
      name: c.name,
      country: c.country ?? "",
      categories: c.categories ?? [],
      logo: logoByChannel.get(c.id) ?? c.logo ?? "",
      url: s.url,
      quality: s.quality ?? "",
    });
  }
  return out;
}

export async function refreshFromApi(db: DatabaseSync): Promise<number> {
  const [channels, streams, logos] = await Promise.all([
    getJson<ApiChannel[]>("channels.json"),
    getJson<ApiStream[]>("streams.json"),
    getJson<ApiLogo[]>("logos.json").catch(() => [] as ApiLogo[]),
  ]);
  const merged = mergeApi(channels, streams, logos);
  upsertChannels(db, merged);
  return merged.length;
}

export function loadFixtures(db: DatabaseSync, path: string): number {
  const data = JSON.parse(readFileSync(path, "utf8")) as { channels: Channel[] };
  upsertChannels(db, data.channels);
  return data.channels.length;
}
