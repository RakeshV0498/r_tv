import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** True for loopback, private, link-local and other non-public addresses. */
export function isPrivateIp(ip: string): boolean {
  if (ip.includes(":")) {
    const l = ip.toLowerCase();
    if (l.startsWith("::ffff:")) return isPrivateIp(l.slice(7));
    return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80");
  }
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/** Reject non-http(s) URLs and hosts that resolve to private addresses (SSRF guard). */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("unsupported protocol");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (addrs.length === 0 || addrs.some(isPrivateIp)) throw new Error("blocked address");
  return u;
}

export interface Hdrs {
  ua?: string;
  ref?: string;
}

export const proxyUrl = (target: string, h: Hdrs = {}): string =>
  `/api/proxy?u=${encodeURIComponent(target)}${h.ua ? `&ua=${encodeURIComponent(h.ua)}` : ""}${h.ref ? `&ref=${encodeURIComponent(h.ref)}` : ""}`;

/** Header values from the client: printable, bounded, no line breaks. */
export const cleanHeader = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 && v.length <= 300 && /^[\x20-\x7e]+$/.test(v) ? v : undefined;

/** Rewrite every URI in an HLS playlist so segments and sub-playlists go back through the proxy. */
export function rewritePlaylist(body: string, base: string, h: Hdrs = {}): string {
  const abs = (ref: string): string => proxyUrl(new URL(ref, base).toString(), h);
  return body
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${abs(uri)}"`);
      }
      return abs(t);
    })
    .join("\n");
}
