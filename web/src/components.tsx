import { useEffect, useRef, useState } from "react";
import type { Channel, Facet } from "./api";
import { flag, gradient, isHd } from "./util";

export type Meta = { categories: Facet[]; countries: Facet[]; languages: Facet[] };
export type PlayFn = (c: Channel, list: Channel[]) => void;

export const nameOf = (list: Facet[] | undefined, code: string): string => list?.find((f) => f.code === code)?.name ?? code;

export function Logo({ c, className }: { c: Channel; className?: string }) {
  const [bad, setBad] = useState(false);
  if (c.logo && !bad) return <img className={className} src={c.logo} alt="" loading="lazy" onError={() => setBad(true)} />;
  return <span className={`initial ${className ?? ""}`}>{c.name.trim().charAt(0).toUpperCase()}</span>;
}

export function Card({ c, onPlay, fav }: { c: Channel; onPlay: () => void; fav?: boolean }) {
  return (
    <button data-focusable className="card" onClick={onPlay} title={c.name}>
      <span className="tile" style={{ background: gradient(c.id) }}>
        <span className="tile-logo"><Logo c={c} /></span>
        {isHd(c) && <span className="badge hd">HD</span>}
        {fav && <span className="badge star">★</span>}
        <span className="play-hint">▶</span>
      </span>
      <span className="card-name">{c.name}</span>
      <span className="card-sub">{flag(c.country)} {c.country}{c.categories[0] ? ` · ${c.categories[0]}` : ""}</span>
    </button>
  );
}

export function Row({
  title, channels, onPlay, onSeeAll, seeAllLabel, favIds, accent,
}: { title: string; channels: Channel[]; onPlay: PlayFn; onSeeAll?: () => void; seeAllLabel?: string; favIds?: Set<string>; accent?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);
  if (!channels.length) return null;
  const by = (dir: number) => scroller.current?.scrollBy({ left: dir * scroller.current.clientWidth * 0.85, behavior: "smooth" });
  return (
    <section className={`row ${accent ? "accent" : ""}`}>
      <div className="row-head">
        <h2>{title}</h2>
        {onSeeAll && <button data-focusable className="link" onClick={onSeeAll}>{seeAllLabel ?? "See all ›"}</button>}
      </div>
      <div className="row-wrap">
        <button className="arrow left" tabIndex={-1} aria-hidden onClick={() => by(-1)}>‹</button>
        <div className="row-scroll" ref={scroller}>
          {channels.map((c) => <Card key={c.id} c={c} fav={favIds?.has(c.id)} onPlay={() => onPlay(c, channels)} />)}
        </div>
        <button className="arrow right" tabIndex={-1} aria-hidden onClick={() => by(1)}>›</button>
      </div>
    </section>
  );
}

export function Hero({
  items, meta, onPlay, onToggleFav, isFav,
}: { items: Channel[]; meta: Meta | null; onPlay: PlayFn; onToggleFav: (c: Channel) => void; isFav: (id: string) => boolean }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || items.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % items.length), 8000);
    return () => clearInterval(t);
  }, [paused, items.length]);
  const c = items[i % Math.max(items.length, 1)];
  if (!c) return null;
  const lang = c.languages?.[0];
  return (
    <header
      className="hero"
      style={{ background: gradient(c.id) }}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {c.logo && <img className="hero-bg" src={c.logo} alt="" />}
      <div className="hero-shade" />
      <div className="hero-body" key={c.id}>
        <span className="live"><i /> LIVE</span>
        <h1>{c.name}</h1>
        <p className="hero-tags">
          <span>{flag(c.country)} {nameOf(meta?.countries, c.country)}</span>
          {c.categories[0] && <span>{nameOf(meta?.categories, c.categories[0])}</span>}
          {lang && <span>{nameOf(meta?.languages, lang)}</span>}
          {isHd(c) && <span className="tag-hd">HD</span>}
        </p>
        <div className="hero-actions">
          <button data-focusable className="btn primary big" onClick={() => onPlay(c, items)}>▶ Watch live</button>
          <button data-focusable className="btn big" onClick={() => onToggleFav(c)}>{isFav(c.id) ? "✓ In My List" : "+ My List"}</button>
        </div>
      </div>
      <div className="hero-logo">{c.logo ? <img src={c.logo} alt="" /> : <span className="initial">{c.name[0]}</span>}</div>
      <div className="dots">
        {items.map((x, k) => <button key={x.id} tabIndex={-1} aria-label={x.name} className={k === i ? "on" : ""} onClick={() => setI(k)} />)}
      </div>
    </header>
  );
}

export function Chips({
  label, items, value, onChange, limit = 40,
}: { label: string; items: Facet[]; value?: string; onChange: (code?: string) => void; limit?: number }) {
  const shown = items.slice(0, limit);
  const selected = value && !shown.some((f) => f.code === value) ? items.find((f) => f.code === value) : undefined;
  return (
    <div className="chips">
      <span className="chips-label">{label}</span>
      <div className="chips-scroll">
        <button data-focusable className={`chip ${!value ? "on" : ""}`} onClick={() => onChange(undefined)}>All</button>
        {selected && <button data-focusable className="chip on" onClick={() => onChange(undefined)}>{selected.name}</button>}
        {shown.map((f) => (
          <button key={f.code} data-focusable className={`chip ${value === f.code ? "on" : ""}`} onClick={() => onChange(value === f.code ? undefined : f.code)}>
            {label === "Country" ? `${flag(f.code)} ` : ""}{f.name} <small>{f.count}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
