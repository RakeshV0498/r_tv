import { existsSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { upsertChannels, upsertMeta, type Channel, type StreamLink } from "./db.js";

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
  user_agent?: string | null;
  referrer?: string | null;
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

const MAX_LINKS = 5;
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

  // Keep up to MAX_LINKS distinct links per channel, best quality first, so the player can fail over.
  const links = new Map<string, StreamLink[]>();
  for (const s of streams) {
    if (!s.channel || !/^https?:\/\//.test(s.url)) continue;
    const list = links.get(s.channel) ?? [];
    if (list.some((l) => l.url === s.url)) continue;
    list.push({ url: s.url, quality: s.quality ?? "", ua: s.user_agent ?? undefined, ref: s.referrer ?? undefined });
    links.set(s.channel, list);
  }
  for (const [id, list] of links) {
    list.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
    links.set(id, list.slice(0, MAX_LINKS));
  }

  const out: Channel[] = [];
  for (const c of channels) {
    if (c.is_nsfw || c.closed) continue;
    const list = links.get(c.id);
    if (!list?.length) continue;
    out.push({
      id: c.id,
      name: c.name,
      country: c.country ?? "",
      categories: c.categories ?? [],
      languages: [...(langs.get(c.id) ?? [])],
      logo: logoByChannel.get(c.id) ?? c.logo ?? "",
      url: list[0].url,
      quality: list[0].quality ?? "",
      streams: list,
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

/** Parse a standard #EXTM3U playlist (tvg-id, tvg-logo, group-title, tvg-language, tvg-country). */
export function parseM3u(text: string, prefix: string): Channel[] {
  const out = new Map<string, Channel>();
  let meta: Record<string, string> | null = null;
  let title = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#EXTINF")) {
      meta = {};
      for (const m of line.matchAll(/([\w-]+)="([^"]*)"/g)) meta[m[1].toLowerCase()] = m[2];
      title = line.slice(line.lastIndexOf(",") + 1).trim();
    } else if (meta && /^https?:\/\//.test(line)) {
      const name = title || meta["tvg-name"] || "";
      if (name) {
        const id = `${prefix}${meta["tvg-id"] || name}`.toLowerCase().replace(/\s+/g, "-");
        const link: StreamLink = { url: line, quality: /(\d{3,4})p/.exec(title)?.[0] ?? "" };
        const cur = out.get(id);
        if (cur) cur.streams = [...(cur.streams ?? []), link].slice(0, MAX_LINKS);
        else
          out.set(id, {
            id,
            name: name.replace(/\s*\(?\d{3,4}p\)?/i, "").trim() || name,
            country: (meta["tvg-country"] ?? "").slice(0, 2).toUpperCase(),
            categories: (meta["group-title"] ?? "").split(/[;,]/).map((c) => c.trim().toLowerCase()).filter(Boolean),
            languages: (meta["tvg-language"] ?? "").split(/[;,]/).map((c) => c.trim().toLowerCase().slice(0, 3)).filter(Boolean),
            logo: meta["tvg-logo"] ?? "",
            url: line,
            quality: link.quality ?? "",
            streams: [link],
          });
      }
      meta = null;
      title = "";
    }
  }
  return [...out.values()];
}

/** Add channels from extra playlists the user configured (EXTRA_M3U_URLS, comma separated). */
export async function refreshExtraPlaylists(db: DatabaseSync, urls: string[]): Promise<number> {
  let n = 0;
  for (const [i, url] of urls.entries()) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const chans = parseM3u(await res.text(), `m3u${i}:`);
      upsertChannels(db, chans);
      n += chans.length;
    } catch (e) {
      console.warn(`extra playlist ${url} failed: ${(e as Error).message}`);
    }
  }
  return n;
}

/** Channels from a local M3U file the owner maintains (links they are entitled to use). Missing file = nothing to do. */
export function loadCustomPlaylist(db: DatabaseSync, path: string): number {
  if (!existsSync(path)) return 0;
  const chans = parseM3u(readFileSync(path, "utf8"), "custom:");
  upsertChannels(db, chans);
  return chans.length;
}
