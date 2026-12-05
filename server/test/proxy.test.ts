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
