import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface Channel {
  id: string;
  name: string;
  country: string;
  categories: string[];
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
      logo TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      quality TEXT NOT NULL DEFAULT '',
      alive INTEGER NOT NULL DEFAULT 1,
      checked_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_channels_country ON channels(country);
    CREATE INDEX IF NOT EXISTS idx_channels_name ON channels(name);
  `);
  return db;
}

export function upsertChannels(db: DatabaseSync, channels: Channel[]): void {
  const stmt = db.prepare(`
    INSERT INTO channels (id, name, country, categories, logo, url, quality)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, country=excluded.country, categories=excluded.categories,
      logo=excluded.logo, url=excluded.url, quality=excluded.quality
  `);
  db.exec("BEGIN");
  try {
    for (const c of channels) {
      stmt.run(c.id, c.name, c.country, JSON.stringify(c.categories), c.logo, c.url, c.quality);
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
    logo: String(r.logo),
    url: String(r.url),
    quality: String(r.quality),
    alive: Number(r.alive),
  };
}

export interface Query {
  category?: string;
  country?: string;
  q?: string;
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
  if (o.q) {
    where.push("name LIKE ? ESCAPE '\\'");
    args.push(`%${o.q.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
  }
  const sql = `SELECT * FROM channels ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY name LIMIT ? OFFSET ?`;
  args.push(Math.min(o.limit ?? 50, 500), o.offset ?? 0);
  return db.prepare(sql).all(...args).map(toChannel);
}

export function getChannel(db: DatabaseSync, id: string): ChannelRow | undefined {
  const r = db.prepare("SELECT * FROM channels WHERE id = ?").get(id);
  return r ? toChannel(r) : undefined;
}

export function listCategories(db: DatabaseSync): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of db.prepare("SELECT categories FROM channels WHERE alive = 1").all()) {
    for (const c of JSON.parse(String(r.categories)) as string[]) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

export function listCountries(db: DatabaseSync): { code: string; count: number }[] {
  return db
    .prepare("SELECT country AS code, COUNT(*) AS count FROM channels WHERE alive = 1 AND country != '' GROUP BY country ORDER BY count DESC")
    .all()
    .map((r) => ({ code: String(r.code), count: Number(r.count) }));
}

export function setAlive(db: DatabaseSync, id: string, alive: boolean): void {
  db.prepare("UPDATE channels SET alive = ?, checked_at = ? WHERE id = ?").run(alive ? 1 : 0, Date.now(), id);
}

export function countChannels(db: DatabaseSync): number {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM channels").get()!.n);
}
