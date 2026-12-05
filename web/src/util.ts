import type { Channel } from "./api";

/** 🇮🇳 from "IN". */
export const flag = (code: string): string =>
  /^[A-Za-z]{2}$/.test(code)
    ? String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65))
    : "🌐";

export const hue = (id: string): number => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
};

export const isHd = (c: Channel): boolean => (parseInt(c.quality, 10) || 0) >= 720;

export const gradient = (id: string): string =>
  `linear-gradient(135deg, hsl(${hue(id)} 55% 22%), hsl(${(hue(id) + 50) % 360} 60% 10%))`;
