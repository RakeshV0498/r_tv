import { existsSync } from "node:fs";
import { Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import type { DatabaseSync } from "node:sqlite";
import { countChannels, getChannel, listCategories, listCountries, queryChannels } from "./db.js";
import { assertPublicUrl, rewritePlaylist } from "./proxy.js";

const HOME_CATEGORIES = ["news", "sports", "movies", "kids", "music", "entertainment", "documentary"];

export function buildApp(db: DatabaseSync, webDir?: string): FastifyInstance {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

  app.get("/api/health", async () => ({ ok: true, channels: countChannels(db) }));

  app.get<{ Querystring: { category?: string; country?: string; q?: string; limit?: string; offset?: string } }>(
    "/api/channels",
    async (req) =>
      queryChannels(db, {
        category: req.query.category,
        country: req.query.country,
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

  app.get("/api/home", async () => {
    const rows = HOME_CATEGORIES.map((c) => ({
      title: c[0].toUpperCase() + c.slice(1),
      channels: queryChannels(db, { category: c, limit: 30 }),
    })).filter((r) => r.channels.length > 0);
    return { featured: queryChannels(db, { limit: 1 })[0] ?? null, rows };
  });

  app.get<{ Params: { id: string } }>("/api/channels/:id", async (req, reply) => {
    const c = getChannel(db, req.params.id);
    return c ?? reply.code(404).send({ error: "not found" });
  });

  // Stream proxy: fixes CORS and https-page/http-stream mixed content.
  app.get<{ Querystring: { u?: string } }>("/api/proxy", async (req, reply) => {
    if (!req.query.u) return reply.code(400).send({ error: "missing u" });
    let target: URL;
    try {
      target = await assertPublicUrl(req.query.u);
    } catch {
      return reply.code(400).send({ error: "invalid or blocked url" });
    }
    const headers: Record<string, string> = {};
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
      return reply.type("application/vnd.apple.mpegurl").send(rewritePlaylist(text, upstream.url || target.toString()));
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
