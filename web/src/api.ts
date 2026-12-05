export interface Channel {
  id: string;
  name: string;
  country: string;
  categories: string[];
  languages?: string[];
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
export interface Home {
  hero: Channel[];
  rows: HomeRow[];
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
export const fetchChannels = (f: Filters, offset = 0, limit = 48): Promise<Channel[]> => {
  const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  return get(`/api/channels?${p}`);
};
export const streamUrl = (c: Channel): string => `${getBase()}/api/proxy?u=${encodeURIComponent(c.url)}`;
