import { test } from "node:test";
import assert from "node:assert/strict";
import { isPrivateIp, rewritePlaylist, assertPublicUrl } from "../src/proxy.js";
import { mergeApi } from "../src/ingest.js";
import { openDb, upsertChannels, queryChannels, setAlive } from "../src/db.js";

test("private ip detection", () => {
  for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.0.140", "172.18.0.1", "169.254.1.1", "::1", "fd00::1"])
    assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1"]) assert.equal(isPrivateIp(ip), false, ip);
});

test("assertPublicUrl blocks private + bad protocols", async () => {
  await assert.rejects(assertPublicUrl("http://127.0.0.1:3000/x"));
  await assert.rejects(assertPublicUrl("file:///etc/passwd"));
});

test("playlist rewrite handles relative, absolute and URI attributes", () => {
  const out = rewritePlaylist(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\nseg1.ts\nhttp://other.example/seg2.ts\n',
    "https://cdn.example/live/index.m3u8",
  );
  assert.match(out, /URI="\/api\/proxy\?u=https%3A%2F%2Fcdn\.example%2Flive%2Fkey\.bin"/);
  assert.match(out, /\/api\/proxy\?u=https%3A%2F%2Fcdn\.example%2Flive%2Fseg1\.ts/);
  assert.match(out, /\/api\/proxy\?u=http%3A%2F%2Fother\.example%2Fseg2\.ts/);
});

test("mergeApi drops nsfw/closed/streamless and picks best quality", () => {
  const out = mergeApi(
    [
      { id: "a", name: "A", country: "US", categories: ["news"] },
      { id: "b", name: "B", is_nsfw: true },
      { id: "c", name: "C", closed: "2020-01-01" },
      { id: "d", name: "D" },
    ],
    [
      { channel: "a", url: "https://x/low.m3u8", quality: "480p" },
      { channel: "a", url: "https://x/high.m3u8", quality: "1080p" },
      { channel: "b", url: "https://x/b.m3u8" },
      { channel: "c", url: "https://x/c.m3u8" },
    ],
    [{ channel: "a", url: "https://x/logo.png" }],
  );
  assert.deepEqual(out.map((c) => c.id), ["a"]);
  assert.equal(out[0].url, "https://x/high.m3u8");
  assert.equal(out[0].logo, "https://x/logo.png");
});

test("db query filters by category, search and hides dead", () => {
  const db = openDb(":memory:");
  upsertChannels(db, [
    { id: "1", name: "Alpha News", country: "US", categories: ["news"], languages: [], logo: "", url: "https://a", quality: "" },
    { id: "2", name: "Beta Sport", country: "GB", categories: ["sports"], languages: [], logo: "", url: "https://b", quality: "" },
  ]);
  assert.equal(queryChannels(db, { category: "news" }).length, 1);
  assert.equal(queryChannels(db, { q: "beta" }).length, 1);
  assert.equal(queryChannels(db, { q: "%" }).length, 0);
  setAlive(db, "1", false);
  assert.equal(queryChannels(db, {}).length, 1);
  assert.equal(queryChannels(db, { includeDead: true }).length, 2);
});

test("languages merge from feeds and filter works", () => {
  const out = mergeApi(
    [{ id: "a", name: "A", country: "IN" }],
    [{ channel: "a", url: "https://x/a.m3u8" }],
    [],
    [{ channel: "a", is_main: true, languages: ["hin"] }, { channel: "a", languages: ["eng", "hin"] }],
  );
  assert.deepEqual(out[0].languages, ["hin", "eng"]);
  const db = openDb(":memory:");
  upsertChannels(db, out);
  assert.equal(queryChannels(db, { language: "hin" }).length, 1);
  assert.equal(queryChannels(db, { language: "tam" }).length, 0);
  assert.equal(queryChannels(db, { country: "in", preferCountries: ["IN"] }).length, 1);
});

import { parseXmltv, parseXmltvTime, normName } from "../src/epg.js";
import { parseM3u } from "../src/ingest.js";
import { epgNowNext, replaceEpg, countWhere, facets, updateStreams } from "../src/db.js";
import { rewritePlaylist as rw, cleanHeader } from "../src/proxy.js";

test("multiple links per channel are kept best-first and de-duplicated", () => {
  const out = mergeApi(
    [{ id: "a", name: "A" }],
    [
      { channel: "a", url: "https://x/480.m3u8", quality: "480p" },
      { channel: "a", url: "https://x/1080.m3u8", quality: "1080p", user_agent: "UA/1", referrer: "https://r/" },
      { channel: "a", url: "https://x/480.m3u8", quality: "480p" },
    ],
    [],
  );
  assert.deepEqual(out[0].streams?.map((s) => s.url), ["https://x/1080.m3u8", "https://x/480.m3u8"]);
  assert.equal(out[0].streams?.[0].ua, "UA/1");
});

test("updateStreams promotes the live link and kids/tamil counts work", () => {
  const db = openDb(":memory:");
  upsertChannels(db, [
    { id: "k", name: "Kid TV", country: "IN", categories: ["kids"], languages: ["tam"], logo: "", url: "https://a", quality: "", streams: [{ url: "https://a" }, { url: "https://b" }] },
    { id: "n", name: "News", country: "US", categories: ["news"], languages: ["eng"], logo: "", url: "https://c", quality: "" },
  ]);
  updateStreams(db, "k", [{ url: "https://b" }, { url: "https://a" }], true);
  assert.equal(queryChannels(db, { category: "kids" })[0].url, "https://b");
  assert.equal(countWhere(db, { category: "kids" }), 1);
  assert.equal(countWhere(db, { language: "tam" }), 1);
  const f = facets(db, { category: "kids" });
  assert.deepEqual(f.countries.map((c) => c.code), ["IN"]);
  assert.deepEqual(f.languages.map((l) => l.code), ["tam"]);
  assert.equal(f.categories.length, 2); // category facet ignores its own filter
});

test("proxy carries user agent and referrer into rewritten playlists", () => {
  const out = rw("#EXTM3U\nseg.ts\n", "https://cdn/x/i.m3u8", { ua: "UA 1", ref: "https://r/" });
  assert.match(out, /&ua=UA%201&ref=https%3A%2F%2Fr%2F/);
  assert.equal(cleanHeader("bad\nheader"), undefined);
  assert.equal(cleanHeader("ok value"), "ok value");
});

test("xmltv time and parsing, matching by id and name", async () => {
  assert.equal(parseXmltvTime("20261205120000 +0530"), Date.UTC(2026, 11, 5, 6, 30));
  assert.equal(normName("Star Vijay HD"), "starvijay");
  const xml = `<?xml version="1.0"?><tv><channel id="Pogo.in"><display-name>Pogo</display-name></channel>
<programme start="20261205120000 +0000" stop="20261205130000 +0000" channel="Pogo.in"><title lang="en">Chhota &amp; Bheem</title><desc>Fun</desc></programme>
<programme start="20261205130000 +0000" stop="20261205140000 +0000" channel="Pogo.in"><title>Next Show</title></programme></tv>`;
  const progs: [string, number, string][] = [];
  const chans: string[] = [];
  // feed in tiny pieces to prove the streaming boundaries work
  async function* pieces() { for (let i = 0; i < xml.length; i += 17) yield xml.slice(i, i + 17); }
  await parseXmltv(pieces(), {
    channel: (id) => chans.push(id),
    programme: (c, s, _e, t) => progs.push([c, s, t]),
  });
  assert.deepEqual(chans, ["Pogo.in"]);
  assert.equal(progs.length, 2);
  assert.equal(progs[0][2], "Chhota & Bheem");
  const db = openDb(":memory:");
  const t0 = Date.UTC(2026, 11, 5, 12, 30);
  replaceEpg(db, [
    { channel: "x", start: Date.UTC(2026, 11, 5, 12), stop: Date.UTC(2026, 11, 5, 13), title: "A", descr: "" },
    { channel: "x", start: Date.UTC(2026, 11, 5, 13), stop: Date.UTC(2026, 11, 5, 14), title: "B", descr: "" },
  ]);
  const nn = epgNowNext(db, ["x", "y"], t0);
  assert.equal(nn.x.now?.title, "A");
  assert.equal(nn.x.next?.title, "B");
  assert.equal(nn.y, undefined);
});

test("m3u parser builds channels with metadata and merges duplicate ids", () => {
  const out = parseM3u(
    `#EXTM3U\n#EXTINF:-1 tvg-id="Pogo.in" tvg-logo="https://l/p.png" tvg-language="Tamil" tvg-country="in" group-title="Kids;Animation",Pogo 720p\nhttps://s/1.m3u8\n#EXTINF:-1 tvg-id="Pogo.in",Pogo\nhttps://s/2.m3u8\n`,
    "m3u0:",
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].country, "IN");
  assert.deepEqual(out[0].categories, ["kids", "animation"]);
  assert.equal(out[0].streams?.length, 2);
  assert.equal(out[0].name, "Pogo");
});

test("xmltv parser handles compact adjacent elements and many programmes", async () => {
  let xml = '<tv><channel id="a"><display-name>A</display-name></channel><channel id="b"><display-name>B</display-name></channel>';
  for (let i = 0; i < 50; i++) xml += `<programme start="20261205${String(i % 24).padStart(2, "0")}0000 +0000" stop="20261205${String(i % 24).padStart(2, "0")}3000 +0000" channel="${i % 2 ? "a" : "b"}"><title>P${i}</title></programme>`;
  xml += "</tv>";
  const titles: string[] = [];
  const chans: string[] = [];
  async function* chunks() { for (let i = 0; i < xml.length; i += 101) yield Buffer.from(xml.slice(i, i + 101)); }
  await parseXmltv(chunks(), { channel: (id) => chans.push(id), programme: (_c, _s, _e, t) => titles.push(t) });
  assert.deepEqual(chans, ["a", "b"]);
  assert.equal(titles.length, 50);
  assert.equal(titles[0], "P0");
  assert.equal(titles[49], "P49");
});

import { loadCustomPlaylist } from "../src/ingest.js";
import { writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("custom playlist file adds kids + tamil channels; missing file is a no-op", () => {
  const db = openDb(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "rtv-"));
  assert.equal(loadCustomPlaylist(db, join(dir, "nope.m3u")), 0);
  const f = join(dir, "custom.m3u");
  writeFileSync(f, '#EXTM3U\n#EXTINF:-1 tvg-id="HungamaTamil" tvg-language="tam" tvg-country="IN" group-title="Kids",Hungama Tamil\nhttps://example.com/h.m3u8\n');
  assert.equal(loadCustomPlaylist(db, f), 1);
  const kids = queryChannels(db, { category: "kids", language: "tam" });
  assert.equal(kids.length, 1);
  assert.equal(kids[0].name, "Hungama Tamil");
  assert.equal(loadCustomPlaylist(db, f), 1); // idempotent
  assert.equal(queryChannels(db, { q: "hungama" }).length, 1);
});
