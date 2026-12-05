import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { upsertChannels, upsertMeta, type Channel } from "./db.js";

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
interface ApiFeed {
  channel: string;
  is_main?: boolean;
  languages?: string[];
}
interface ApiNamed {
  code?: string;
  id?: string;
  name: string;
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
export function mergeApi(channels: ApiChannel[], streams: ApiStream[], logos: ApiLogo[], feeds: ApiFeed[] = []): Channel[] {
  const langs = new Map<string, Set<string>>();
  for (const f of [...feeds].sort((a, b) => Number(!!b.is_main) - Number(!!a.is_main))) {
    const set = langs.get(f.channel) ?? new Set<string>();
    for (const l of f.languages ?? []) set.add(l);
    langs.set(f.channel, set);
  }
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
      languages: [...(langs.get(c.id) ?? [])],
      logo: logoByChannel.get(c.id) ?? c.logo ?? "",
      url: s.url,
      quality: s.quality ?? "",
    });
  }
  return out;
}

export async function refreshFromApi(db: DatabaseSync): Promise<number> {
  const opt = <T>(p: string): Promise<T[]> => getJson<T[]>(p).catch(() => [] as T[]);
  const [channels, streams, logos, feeds, countries, languages, categories] = await Promise.all([
    getJson<ApiChannel[]>("channels.json"),
    getJson<ApiStream[]>("streams.json"),
    opt<ApiLogo>("logos.json"),
    opt<ApiFeed>("feeds.json"),
    opt<ApiNamed>("countries.json"),
    opt<ApiNamed>("languages.json"),
    opt<ApiNamed>("categories.json"),
  ]);
  const named = (xs: ApiNamed[]) => xs.filter((x) => (x.code ?? x.id) && x.name).map((x) => ({ code: String(x.code ?? x.id), name: x.name }));
  upsertMeta(db, "country", named(countries));
  upsertMeta(db, "language", named(languages));
  upsertMeta(db, "category", named(categories));
  const merged = mergeApi(channels, streams, logos, feeds);
  upsertChannels(db, merged);
  return merged.length;
}

export function loadFixtures(db: DatabaseSync, path: string): number {
  const data = JSON.parse(readFileSync(path, "utf8")) as {
    channels: Channel[];
    meta?: Record<string, { code: string; name: string }[]>;
  };
  upsertChannels(db, data.channels);
  for (const [kind, items] of Object.entries(data.meta ?? {})) upsertMeta(db, kind, items);
  return data.channels.length;
}
