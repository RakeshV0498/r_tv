import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import type { DatabaseSync } from "node:sqlite";
import { allChannelNames, replaceEpg, type Programme } from "./db.js";

/** XMLTV time "20261205031500 +0530" -> epoch ms. */
export function parseXmltvTime(v: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(v.trim());
  if (!m) return NaN;
  const [, y, mo, d, h, mi, s = "00", tz = "+0000"] = m;
  const off = (tz[0] === "-" ? -1 : 1) * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5)));
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) - off * 60_000;
}

const unescapeXml = (s: string): string =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();

export const normName = (s: string): string =>
  s.toLowerCase().replace(/\b(hd|sd|tv|channel)\b/g, "").replace(/[^a-z0-9]+/g, "");

const tag = (xml: string, name: string): string | undefined => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? unescapeXml(m[1]) : undefined;
};

export interface EpgSink {
  /** Called for every <channel> element: XMLTV id and its display names. */
  channel(id: string, names: string[]): void;
  /** Called for every <programme> element. */
  programme(channel: string, start: number, stop: number, title: string, descr: string): void;
}

/** Streaming XMLTV parser: keeps only a small buffer, so big guides don't exhaust the Pi's RAM. */
export async function parseXmltv(stream: AsyncIterable<Buffer | string>, sink: EpgSink): Promise<void> {
  let buf = "";
  const drain = (final: boolean): void => {
    for (;;) {
      const c = buf.indexOf("</channel>");
      const p = buf.indexOf("</programme>");
      let end = -1;
      let kind = "";
      if (c >= 0 && (p < 0 || c < p)) { end = c + 10; kind = "channel"; }
      else if (p >= 0) { end = p + 12; kind = "programme"; }
      if (end < 0) break;
      // end-1: adjacent elements (no whitespace) put the next opening tag exactly at `end`
      const start = buf.lastIndexOf(kind === "channel" ? "<channel " : "<programme ", end - 1);
      const chunk = start >= 0 ? buf.slice(start, end) : "";
      buf = buf.slice(end);
      if (!chunk) continue;
      if (kind === "channel") {
        const id = /id="([^"]*)"/.exec(chunk)?.[1];
        const names = [...chunk.matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)].map((m) => unescapeXml(m[1]));
        if (id) sink.channel(unescapeXml(id), names);
      } else {
        const head = /<programme\s([^>]*)>/.exec(chunk)?.[1] ?? "";
        const ch = /channel="([^"]*)"/.exec(head)?.[1];
        const st = /start="([^"]*)"/.exec(head)?.[1];
        const sp = /stop="([^"]*)"/.exec(head)?.[1];
        const title = tag(chunk, "title");
        if (ch && st && sp && title) sink.programme(unescapeXml(ch), parseXmltvTime(st), parseXmltvTime(sp), title, tag(chunk, "desc") ?? "");
      }
    }
    if (!final && buf.length > 2_000_000) buf = buf.slice(-100_000); // junk guard
  };
  for await (const part of stream) {
    buf += typeof part === "string" ? part : part.toString("utf8");
    drain(false);
  }
  drain(true);
}

/**
 * Download XMLTV guides (EPG_URLS, comma separated; .gz is handled), keep the next 36 hours for channels
 * we carry, matching by iptv-org id first and then by normalised channel name.
 */
export async function refreshEpg(db: DatabaseSync, urls: string[], now = Date.now()): Promise<number> {
  const ours = allChannelNames(db);
  const byId = new Map(ours.map((c) => [c.id.toLowerCase(), c.id]));
  const byName = new Map<string, string>();
  for (const c of ours) if (!byName.has(normName(c.name))) byName.set(normName(c.name), c.id);
  const rows: Programme[] = [];
  const horizon = now + 36 * 3600_000;
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      let src: AsyncIterable<Buffer | string> = Readable.fromWeb(res.body as never);
      if (/\.gz($|\?)/.test(url)) src = (src as Readable).pipe(createGunzip());
      const map = new Map<string, string>(); // xmltv channel id -> our id
      await parseXmltv(src, {
        channel(id, names) {
          const hit = byId.get(id.toLowerCase()) ?? names.map((n) => byName.get(normName(n))).find(Boolean);
          if (hit) map.set(id, hit);
        },
        programme(channel, start, stop, title, descr) {
          const id = map.get(channel) ?? byId.get(channel.toLowerCase());
          if (id && stop > now && start < horizon) rows.push({ channel: id, start, stop, title, descr: descr.slice(0, 400) });
        },
      });
    } catch (e) {
      console.warn(`guide ${url} failed: ${(e as Error).message}`);
    }
  }
  if (rows.length) replaceEpg(db, rows);
  return rows.length;
}
