import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface Channel {
  id: string;
  name: string;
  country: string;
  categories: string[];
  languages: string[];
  logo: string;
  url: string;
  quality: string;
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
      logo TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      quality TEXT NOT NULL DEFAULT '',
      alive INTEGER NOT NULL DEFAULT 1,
      checked_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_channels_country ON channels(country);
    CREATE INDEX IF NOT EXISTS idx_channels_name ON channels(name);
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
  return db;
}

export function upsertChannels(db: DatabaseSync, channels: Channel[]): void {
  const stmt = db.prepare(`
    INSERT INTO channels (id, name, country, categories, languages, logo, url, quality)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, country=excluded.country, categories=excluded.categories,
      languages=excluded.languages, logo=excluded.logo, url=excluded.url, quality=excluded.quality
  `);
  db.exec("BEGIN");
  try {
    for (const c of channels) {
      stmt.run(c.id, c.name, c.country, JSON.stringify(c.categories), JSON.stringify(c.languages ?? []), c.logo, c.url, c.quality);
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
  hasLogo?: boolean;
  preferCountries?: string[];
  limit?: number;
  offset?: number;
  includeDead?: boolean;
}

export function queryChannels(db: DatabaseSync, o: Query): ChannelRow[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (!o.includeDead) where.push("alive = 1");
  if (o.country) {
    where.push("country = ?");
    args.push(o.country.toUpperCase());
  }
  if (o.category) {
    where.push("categories LIKE ?");
    args.push(`%"${o.category.replace(/[%_"]/g, "")}"%`);
  }
  if (o.language) {
    where.push("languages LIKE ?");
    args.push(`%"${o.language.replace(/[%_"]/g, "")}"%`);
  }
  if (o.hasLogo) where.push("logo != ''");
  if (o.q) {
    where.push("name LIKE ? ESCAPE '\\'");
    args.push(`%${o.q.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
  }
  // Channels with logos and higher quality first, so rows look good; optionally prefer some countries.
  const prefer = (o.preferCountries ?? []).filter((c) => /^[A-Za-z]{2}$/.test(c)).map((c) => c.toUpperCase());
  const orderPrefer = prefer.length ? `(country IN (${prefer.map(() => "?").join(",")})) DESC, ` : "";
  const sql = `SELECT * FROM channels ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY ${orderPrefer}(logo != '') DESC, CAST(quality AS INTEGER) DESC, name LIMIT ? OFFSET ?`;
  const full = [...args, ...prefer];
  // placeholders in WHERE come first, then the ORDER BY ones, then limit/offset
  full.push(Math.min(o.limit ?? 50, 500), o.offset ?? 0);
  return db.prepare(sql).all(...full).map(toChannel);
}

export function getChannel(db: DatabaseSync, id: string): ChannelRow | undefined {
  const r = db.prepare("SELECT * FROM channels WHERE id = ?").get(id);
  return r ? toChannel(r) : undefined;
}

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

const titleCase = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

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
