import { existsSync } from "node:fs";
import { Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import type { DatabaseSync } from "node:sqlite";
import {
  countChannels, countWhere, epgNowNext, epgSchedule, facets, getChannel, listCategories, listCountries, listLanguages, queryChannels,
} from "./db.js";
import { assertPublicUrl, cleanHeader, rewritePlaylist } from "./proxy.js";

const list = (v: string | undefined, d: string): string[] => (v ?? d).split(",").map((x) => x.trim()).filter(Boolean);
/** Countries/languages to favour on the home page; override with HOME_COUNTRIES / HOME_LANGUAGES. */
const HOME_COUNTRIES = list(process.env.HOME_COUNTRIES, "IN,US");
const HOME_LANGUAGES = list(process.env.HOME_LANGUAGES, "hin,eng");
/** Top priorities: every kids channel worldwide, then Tamil. */
const PRIORITY_LANGUAGE = process.env.PRIORITY_LANGUAGE ?? "tam";
const PINNED_LIMIT = 120;
const HERO_CATEGORIES = ["movies", "sports", "news", "entertainment", "music"];

export function buildApp(db: DatabaseSync, webDir?: string): FastifyInstance {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

  app.get("/api/health", async () => ({ ok: true, channels: countChannels(db) }));

  app.get<{ Querystring: { category?: string; country?: string; language?: string; q?: string; limit?: string; offset?: string } }>(
    "/api/channels",
    async (req) =>
      queryChannels(db, {
        category: req.query.category,
        country: req.query.country,
        language: req.query.language,
        q: req.query.q,
        limit: Number(req.query.limit) || 50,
        offset: Number(req.query.offset) || 0,
      }),
  );

  app.get<{ Querystring: { q?: string } }>("/api/search", async (req) =>
    req.query.q ? queryChannels(db, { q: req.query.q, limit: 60 }) : [],
  );

  app.get("/api/categories", async () => listCategories(db));
  app.get("/api/countries", async () => listCountries(db));
  app.get("/api/languages", async () => listLanguages(db));

  // Facet counts that respect the other active filters, so chips only show combinations that exist.
  app.get<{ Querystring: { category?: string; country?: string; language?: string } }>("/api/facets", async (req) => ({
    total: countWhere(db, req.query),
    ...facets(db, req.query),
  }));

  app.get<{ Querystring: { ids?: string } }>("/api/epg/now", async (req) =>
    epgNowNext(db, (req.query.ids ?? "").split(",").filter(Boolean), Date.now()),
  );
  app.get<{ Params: { id: string } }>("/api/epg/:id", async (req) => epgSchedule(db, req.params.id, Date.now()));

  app.get("/api/home", async () => {
    const prefer = HOME_COUNTRIES;
    // Hero: one good channel (logo, high quality) per headline category, home countries first.
    const hero: ReturnType<typeof queryChannels> = [];
    const seen = new Set<string>();
    const addHero = (c: (typeof hero)[number] | undefined) => {
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        hero.push(c);
      }
    };
    const firstOf = (q: Parameters<typeof queryChannels>[1]) =>
      queryChannels(db, { ...q, limit: 3 }).find((x) => !seen.has(x.id));
    // Kids first, then the priority language, then the usual headline categories.
    addHero(firstOf({ category: "kids", hasLogo: true, preferLanguages: [PRIORITY_LANGUAGE], preferCountries: prefer }) ?? firstOf({ category: "kids" }));
    addHero(firstOf({ language: PRIORITY_LANGUAGE, hasLogo: true }) ?? firstOf({ language: PRIORITY_LANGUAGE }));
    for (const category of HERO_CATEGORIES) {
      addHero(firstOf({ category, hasLogo: true, preferCountries: prefer }) ?? firstOf({ category, preferCountries: prefer }));
    }
    const langName = listLanguages(db).find((l) => l.code === PRIORITY_LANGUAGE)?.name ?? PRIORITY_LANGUAGE;
    const pinned = [
      {
        key: "kids",
        title: "Kids Channels · Worldwide",
        total: countWhere(db, { category: "kids" }),
        channels: queryChannels(db, { category: "kids", limit: PINNED_LIMIT, preferLanguages: [PRIORITY_LANGUAGE], preferCountries: prefer }),
      },
      {
        key: "priority-language",
        title: `${langName} Channels`,
        total: countWhere(db, { language: PRIORITY_LANGUAGE }),
        channels: queryChannels(db, { language: PRIORITY_LANGUAGE, limit: PINNED_LIMIT }),
      },
    ].filter((p) => p.channels.length > 0);
    const rows: { title: string; kind: string; code: string; channels: ReturnType<typeof queryChannels> }[] = [];
    const add = (title: string, kind: string, code: string, channels: ReturnType<typeof queryChannels>) => {
      if (channels.length >= 3) rows.push({ title, kind, code, channels });
    };
    for (const code of HOME_LANGUAGES.filter((c) => c !== PRIORITY_LANGUAGE)) {
      const name = listLanguages(db).find((l) => l.code === code)?.name ?? code;
      add(name, "language", code, queryChannels(db, { language: code, limit: 30, preferCountries: prefer }));
    }
    const countries = listCountries(db);
    for (const code of HOME_COUNTRIES) {
      const name = countries.find((c) => c.code === code)?.name ?? code;
      add(name, "country", code, queryChannels(db, { country: code, limit: 30 }));
    }
    // Every category with enough channels gets a row, biggest first.
    for (const cat of listCategories(db).filter((c) => c.count >= 4 && c.code !== "kids").slice(0, 18)) {
      add(cat.name, "category", cat.code, queryChannels(db, { category: cat.code, limit: 30, preferCountries: prefer }));
    }
    return { hero, pinned, priorityLanguage: PRIORITY_LANGUAGE, rows };
  });

  app.get<{ Params: { id: string } }>("/api/channels/:id", async (req, reply) => {
    const c = getChannel(db, req.params.id);
    return c ?? reply.code(404).send({ error: "not found" });
  });

  // Stream proxy: fixes CORS and https-page/http-stream mixed content.
  app.get<{ Querystring: { u?: string; ua?: string; ref?: string } }>("/api/proxy", async (req, reply) => {
    if (!req.query.u) return reply.code(400).send({ error: "missing u" });
    let target: URL;
    try {
      target = await assertPublicUrl(req.query.u);
    } catch {
      return reply.code(400).send({ error: "invalid or blocked url" });
    }
    const headers: Record<string, string> = {};
    const ua = cleanHeader(req.query.ua);
    const ref = cleanHeader(req.query.ref);
    if (ua) headers["user-agent"] = ua;
    if (ref) headers.referer = ref;
    if (typeof req.headers.range === "string") headers.range = req.headers.range;
    let upstream: Response;
    try {
      upstream = await fetch(target, { headers, signal: AbortSignal.timeout(15_000), redirect: "follow" });
    } catch {
      return reply.code(502).send({ error: "upstream unreachable" });
    }
    reply.code(upstream.status).header("access-control-allow-origin", "*");
    const type = upstream.headers.get("content-type") ?? "";
    const isPlaylist = /mpegurl/i.test(type) || target.pathname.endsWith(".m3u8");
    if (isPlaylist && upstream.ok) {
      const text = await upstream.text();
      return reply.type("application/vnd.apple.mpegurl").send(rewritePlaylist(text, upstream.url || target.toString(), { ua, ref }));
    }
    if (type) reply.header("content-type", type);
    const len = upstream.headers.get("content-length");
    if (len) reply.header("content-length", len);
    const range = upstream.headers.get("content-range");
    if (range) reply.header("content-range", range);
    if (!upstream.body) return reply.send();
    return reply.send(Readable.fromWeb(upstream.body as never));
  });

  if (webDir && existsSync(webDir)) {
    app.register(fastifyStatic, { root: webDir });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith("/api/") ? reply.code(404).send({ error: "not found" }) : reply.sendFile("index.html"),
    );
  }
  return app;
}
