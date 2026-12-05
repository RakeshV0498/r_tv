import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface StreamLink {
  url: string;
  quality?: string;
  ua?: string;
  ref?: string;
}

export interface Channel {
  id: string;
  name: string;
  country: string;
  categories: string[];
  languages: string[];
  logo: string;
  url: string;
  quality: string;
  /** All known links, best first (url/quality mirror streams[0]). Used for failover. */
  streams?: StreamLink[];
}

export interface ChannelRow extends Channel {
  alive: number;
}

export function openDb(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT '',
      categories TEXT NOT NULL DEFAULT '[]',
      languages TEXT NOT NULL DEFAULT '[]',
      streams TEXT NOT NULL DEFAULT '[]',
      logo TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      quality TEXT NOT NULL DEFAULT '',
      alive INTEGER NOT NULL DEFAULT 1,
      checked_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_channels_country ON channels(country);
    CREATE INDEX IF NOT EXISTS idx_channels_name ON channels(name);
    CREATE TABLE IF NOT EXISTS epg (
      channel TEXT NOT NULL,
      start INTEGER NOT NULL,
      stop INTEGER NOT NULL,
      title TEXT NOT NULL,
      descr TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_epg_channel ON epg(channel, start);
    CREATE TABLE IF NOT EXISTS meta (
      kind TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      PRIMARY KEY (kind, code)
    );
  `);
  // Migrate databases created before languages existed.
  const cols = db.prepare("PRAGMA table_info(channels)").all().map((c) => String(c.name));
  if (!cols.includes("languages")) db.exec("ALTER TABLE channels ADD COLUMN languages TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("streams")) db.exec("ALTER TABLE channels ADD COLUMN streams TEXT NOT NULL DEFAULT '[]'");
  return db;
}

export function upsertChannels(db: DatabaseSync, channels: Channel[]): void {
  const stmt = db.prepare(`
    INSERT INTO channels (id, name, country, categories, languages, streams, logo, url, quality)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, country=excluded.country, categories=excluded.categories,
      languages=excluded.languages, streams=excluded.streams, logo=excluded.logo, url=excluded.url, quality=excluded.quality
  `);
  db.exec("BEGIN");
  try {
    for (const c of channels) {
      stmt.run(c.id, c.name, c.country, JSON.stringify(c.categories), JSON.stringify(c.languages ?? []), JSON.stringify(c.streams ?? []), c.logo, c.url, c.quality);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

function toChannel(r: Record<string, unknown>): ChannelRow {
  return {
    id: String(r.id),
    name: String(r.name),
    country: String(r.country),
    categories: JSON.parse(String(r.categories)) as string[],
    languages: JSON.parse(String(r.languages ?? "[]")) as string[],
    streams: ((): StreamLink[] => {
      const list = JSON.parse(String(r.streams ?? "[]")) as StreamLink[];
      return list.length ? list : [{ url: String(r.url), quality: String(r.quality) }];
    })(),
    logo: String(r.logo),
    url: String(r.url),
    quality: String(r.quality),
    alive: Number(r.alive),
  };
}

export interface Query {
  category?: string;
  country?: string;
  language?: string;
  q?: string;
  limit?: number;
  offset?: number;
  includeDead?: boolean;
  hasLogo?: boolean;
  preferCountries?: string[];
  preferLanguages?: string[];
}

const safeCode = (v: string): string => v.replace(/[%_"\\]/g, "");

function buildWhere(o: Query, skip?: "category" | "country" | "language"): { where: string; args: string[] } {
  const where: string[] = [];
  const args: string[] = [];
  if (!o.includeDead) where.push("alive = 1");
  if (o.country && skip !== "country") {
    where.push("country = ?");
    args.push(o.country.toUpperCase());
  }
  if (o.category && skip !== "category") {
    where.push("categories LIKE ?");
    args.push(`%"${safeCode(o.category)}"%`);
  }
  if (o.language && skip !== "language") {
    where.push("languages LIKE ?");
    args.push(`%"${safeCode(o.language)}"%`);
  }
  if (o.hasLogo) where.push("logo != ''");
  if (o.q) {
    where.push("name LIKE ? ESCAPE '\\'");
    args.push(`%${o.q.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
  }
  return { where: where.length ? "WHERE " + where.join(" AND ") : "", args };
}

export function queryChannels(db: DatabaseSync, o: Query): ChannelRow[] {
  const { where, args } = buildWhere(o);
  // Preferred languages/countries first, then channels with logos, then higher quality.
  const order: string[] = [];
  const orderArgs: string[] = [];
  for (const l of (o.preferLanguages ?? []).filter((x) => /^[a-z]{2,3}$/i.test(x))) {
    order.push("(languages LIKE ?) DESC");
    orderArgs.push(`%"${l.toLowerCase()}"%`);
  }
  const prefer = (o.preferCountries ?? []).filter((c) => /^[A-Za-z]{2}$/.test(c)).map((c) => c.toUpperCase());
  if (prefer.length) {
    order.push(`(country IN (${prefer.map(() => "?").join(",")})) DESC`);
    orderArgs.push(...prefer);
  }
  order.push("(logo != '') DESC", "CAST(quality AS INTEGER) DESC", "name");
  const sql = `SELECT * FROM channels ${where} ORDER BY ${order.join(", ")} LIMIT ? OFFSET ?`;
  const all: (string | number)[] = [...args, ...orderArgs, Math.min(o.limit ?? 50, 1000), o.offset ?? 0];
  return db.prepare(sql).all(...all).map(toChannel);
}

export function countWhere(db: DatabaseSync, o: Query): number {
  const { where, args } = buildWhere(o);
  return Number(db.prepare(`SELECT COUNT(*) AS n FROM channels ${where}`).get(...args)!.n);
}

/** Facet counts that respect the other active filters (a dimension ignores its own filter). */
export function facets(db: DatabaseSync, o: Query): { categories: Facet[]; countries: Facet[]; languages: Facet[] } {
  const names = (k: string) => metaNames(db, k);
  const jsonFacet = (col: "categories" | "languages", skip: "category" | "language", kind: string, fallback: (c: string) => string): Facet[] => {
    const { where, args } = buildWhere({ ...o, q: undefined }, skip);
    const counts = new Map<string, number>();
    for (const r of db.prepare(`SELECT ${col} AS v FROM channels ${where}`).all(...args)) {
      for (const c of JSON.parse(String(r.v)) as string[]) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const nm = names(kind);
    return [...counts].map(([code, count]) => ({ code, name: nm.get(code) ?? fallback(code), count })).sort((a, b) => b.count - a.count);
  };
  const { where, args } = buildWhere({ ...o, q: undefined }, "country");
  const cn = names("country");
  const countries = db
    .prepare(`SELECT country AS code, COUNT(*) AS count FROM channels ${where}${where ? " AND" : "WHERE"} country != '' GROUP BY country ORDER BY count DESC`)
    .all(...args)
    .map((r) => ({ code: String(r.code), name: cn.get(String(r.code)) ?? String(r.code), count: Number(r.count) }));
  return {
    categories: jsonFacet("categories", "category", "category", titleCase),
    languages: jsonFacet("languages", "language", "language", (c) => c.toUpperCase()),
    countries,
  };
}

export function getChannel(db: DatabaseSync, id: string): ChannelRow | undefined {
  const r = db.prepare("SELECT * FROM channels WHERE id = ?").get(id);
  return r ? toChannel(r) : undefined;
}

const titleCase = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function metaNames(db: DatabaseSync, kind: string): Map<string, string> {
  return new Map(db.prepare("SELECT code, name FROM meta WHERE kind = ?").all(kind).map((r) => [String(r.code), String(r.name)]));
}

export function upsertMeta(db: DatabaseSync, kind: string, items: { code: string; name: string }[]): void {
  const stmt = db.prepare("INSERT INTO meta (kind, code, name) VALUES (?, ?, ?) ON CONFLICT(kind, code) DO UPDATE SET name = excluded.name");
  db.exec("BEGIN");
  try {
    for (const i of items) stmt.run(kind, i.code, i.name);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}


function countJson(db: DatabaseSync, column: "categories" | "languages"): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of db.prepare(`SELECT ${column} AS v FROM channels WHERE alive = 1`).all()) {
    for (const c of JSON.parse(String(r.v)) as string[]) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return counts;
}

export interface Facet {
  code: string;
  name: string;
  count: number;
}

export function listCategories(db: DatabaseSync): Facet[] {
  const names = metaNames(db, "category");
  return [...countJson(db, "categories")]
    .map(([code, count]) => ({ code, name: names.get(code) ?? titleCase(code), count }))
    .sort((a, b) => b.count - a.count);
}

export function listLanguages(db: DatabaseSync): Facet[] {
  const names = metaNames(db, "language");
  return [...countJson(db, "languages")]
    .map(([code, count]) => ({ code, name: names.get(code) ?? code.toUpperCase(), count }))
    .sort((a, b) => b.count - a.count);
}

export function listCountries(db: DatabaseSync): Facet[] {
  const names = metaNames(db, "country");
  return db
    .prepare("SELECT country AS code, COUNT(*) AS count FROM channels WHERE alive = 1 AND country != '' GROUP BY country ORDER BY count DESC")
    .all()
    .map((r) => ({ code: String(r.code), name: names.get(String(r.code)) ?? String(r.code), count: Number(r.count) }));
}

export function setAlive(db: DatabaseSync, id: string, alive: boolean): void {
  db.prepare("UPDATE channels SET alive = ?, checked_at = ? WHERE id = ?").run(alive ? 1 : 0, Date.now(), id);
}

export function countChannels(db: DatabaseSync): number {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM channels").get()!.n);
}

export function updateStreams(db: DatabaseSync, id: string, streams: StreamLink[], alive: boolean): void {
  const best = streams[0];
  if (!best) return setAlive(db, id, false);
  db.prepare("UPDATE channels SET streams = ?, url = ?, quality = ?, alive = ?, checked_at = ? WHERE id = ?").run(
    JSON.stringify(streams), best.url, best.quality ?? "", alive ? 1 : 0, Date.now(), id,
  );
}

export interface Programme {
  channel: string;
  start: number;
  stop: number;
  title: string;
  descr: string;
}

export function replaceEpg(db: DatabaseSync, rows: Programme[]): void {
  const ins = db.prepare("INSERT INTO epg (channel, start, stop, title, descr) VALUES (?, ?, ?, ?, ?)");
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM epg");
    for (const r of rows) ins.run(r.channel, r.start, r.stop, r.title, r.descr);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function epgNowNext(db: DatabaseSync, ids: string[], now: number): Record<string, { now?: Programme; next?: Programme }> {
  const out: Record<string, { now?: Programme; next?: Programme }> = {};
  const q = db.prepare("SELECT * FROM epg WHERE channel = ? AND stop > ? ORDER BY start LIMIT 2");
  for (const id of ids.slice(0, 200)) {
    const rows = q.all(id, now).map((r) => ({
      channel: String(r.channel), start: Number(r.start), stop: Number(r.stop), title: String(r.title), descr: String(r.descr),
    }));
    if (!rows.length) continue;
    const [a, b] = rows;
    out[id] = a.start <= now ? { now: a, next: b } : { next: a };
  }
  return out;
}

export function epgSchedule(db: DatabaseSync, id: string, now: number, limit = 24): Programme[] {
  return db
    .prepare("SELECT * FROM epg WHERE channel = ? AND stop > ? ORDER BY start LIMIT ?")
    .all(id, now, limit)
    .map((r) => ({ channel: String(r.channel), start: Number(r.start), stop: Number(r.stop), title: String(r.title), descr: String(r.descr) }));
}

export function allChannelNames(db: DatabaseSync): { id: string; name: string }[] {
  return db.prepare("SELECT id, name FROM channels").all().map((r) => ({ id: String(r.id), name: String(r.name) }));
}
