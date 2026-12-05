export interface Channel {
  id: string;
  name: string;
  country: string;
  categories: string[];
  languages?: string[];
  streams?: { url: string; quality?: string; ua?: string; ref?: string }[];
  logo: string;
  url: string;
  quality: string;
}
export interface Facet {
  code: string;
  name: string;
  count: number;
}
export interface HomeRow {
  title: string;
  kind: "category" | "country" | "language";
  code: string;
  channels: Channel[];
}
export interface Pinned {
  key: string;
  title: string;
  total: number;
  channels: Channel[];
}
export interface Home {
  hero: Channel[];
  pinned: Pinned[];
  priorityLanguage: string;
  rows: HomeRow[];
}
export interface Programme {
  channel: string;
  start: number;
  stop: number;
  title: string;
  descr: string;
}
export type NowNext = Record<string, { now?: Programme; next?: Programme }>;
export interface FacetResult {
  total: number;
  categories: Facet[];
  countries: Facet[];
  languages: Facet[];
}
export interface Filters {
  category?: string;
  country?: string;
  language?: string;
  q?: string;
}

/** Server base URL. Empty = same origin (browser). The Android app sets it on first launch. */
export const getBase = (): string => (localStorage.getItem("serverUrl") ?? "").replace(/\/$/, "");
export const setBase = (url: string): void => localStorage.setItem("serverUrl", url.trim());

async function get<T>(path: string): Promise<T> {
  const res = await fetch(getBase() + path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const fetchHome = (): Promise<Home> => get("/api/home");
export const fetchFacets = async () => {
  const [categories, countries, languages] = await Promise.all([
    get<Facet[]>("/api/categories"),
    get<Facet[]>("/api/countries"),
    get<Facet[]>("/api/languages"),
  ]);
  return { categories, countries, languages };
};
export const fetchFacetsFor = (f: Filters): Promise<FacetResult> => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v && k !== "q") p.set(k, v);
  return get(`/api/facets?${p}`);
};
export const fetchNowNext = (ids: string[]): Promise<NowNext> => get(`/api/epg/now?ids=${encodeURIComponent(ids.join(","))}`);
export const fetchSchedule = (id: string): Promise<Programme[]> => get(`/api/epg/${encodeURIComponent(id)}`);
export const fetchChannels = (f: Filters, offset = 0, limit = 48): Promise<Channel[]> => {
  const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  return get(`/api/channels?${p}`);
};
/** Links to try in order; the player moves to the next one when a stream fails. */
export const linksOf = (c: Channel) => (c.streams?.length ? c.streams : [{ url: c.url, quality: c.quality }]);
export const streamUrl = (c: Channel, i = 0): string => {
  const l = linksOf(c)[i] ?? linksOf(c)[0];
  const extra = `${l.ua ? `&ua=${encodeURIComponent(l.ua)}` : ""}${l.ref ? `&ref=${encodeURIComponent(l.ref)}` : ""}`;
  return `${getBase()}/api/proxy?u=${encodeURIComponent(l.url)}${extra}`;
};
