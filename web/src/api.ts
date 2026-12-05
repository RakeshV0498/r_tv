export interface Channel {
  id: string;
  name: string;
  country: string;
  categories: string[];
  logo: string;
  url: string;
  quality: string;
}
export interface HomeRow {
  title: string;
  channels: Channel[];
}
export interface Home {
  featured: Channel | null;
  rows: HomeRow[];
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
export const searchChannels = (q: string): Promise<Channel[]> => get(`/api/search?q=${encodeURIComponent(q)}`);
export const fetchByCountry = (code: string): Promise<Channel[]> => get(`/api/channels?country=${code}&limit=60`);
export const fetchCountries = (): Promise<{ code: string; count: number }[]> => get("/api/countries");
export const streamUrl = (c: Channel): string => `${getBase()}/api/proxy?u=${encodeURIComponent(c.url)}`;
