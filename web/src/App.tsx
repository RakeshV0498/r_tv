import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchByCountry, fetchCountries, fetchHome, getBase, searchChannels, setBase,
  type Channel, type Home,
} from "./api";
import { useLibrary } from "./store";
import { useSpatialNav } from "./spatialNav";
import { Player } from "./Player";

type Tab = "home" | "search" | "countries";

function Card({ c, onPlay }: { c: Channel; onPlay: () => void }) {
  return (
    <button data-focusable className="card" onClick={onPlay} title={c.name}>
      {c.logo ? <img src={c.logo} alt="" loading="lazy" /> : <span className="card-initial">{c.name[0]}</span>}
      <span className="card-name">{c.name}</span>
    </button>
  );
}

function Row({ title, channels, onPlay }: { title: string; channels: Channel[]; onPlay: (c: Channel, l: Channel[]) => void }) {
  if (!channels.length) return null;
  return (
    <section className="row">
      <h2>{title}</h2>
      <div className="row-scroll">
        {channels.map((c) => <Card key={c.id} c={c} onPlay={() => onPlay(c, channels)} />)}
      </div>
    </section>
  );
}

function ServerSetup({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState(getBase());
  return (
    <div className="setup">
      <h1>R TV</h1>
      <p>Enter your server address (local IP or Tailscale name).</p>
      <input data-focusable value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.0.140:3000" />
      <button data-focusable className="btn primary" onClick={() => { setBase(url); onDone(); }}>Connect</button>
    </div>
  );
}

export function App() {
  const lib = useLibrary();
  const [tab, setTab] = useState<Tab>("home");
  const [home, setHome] = useState<Home | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState<{ channel: Channel; list: Channel[] } | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Channel[]>([]);
  const [countries, setCountries] = useState<{ code: string; count: number }[]>([]);
  const [countryRows, setCountryRows] = useState<Channel[]>([]);
  const [needSetup, setNeedSetup] = useState(false);
  const lastFocus = useRef<HTMLElement | null>(null);

  const isNative = typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== "undefined";
  const load = useCallback(() => {
    if (isNative && !getBase()) return setNeedSetup(true);
    setNeedSetup(false);
    fetchHome().then(setHome).catch((e: Error) => setError(e.message));
    fetchCountries().then(setCountries).catch(() => undefined);
  }, [isNative]);
  useEffect(load, [load]);

  useEffect(() => {
    if (!q.trim()) return setResults([]);
    const t = setTimeout(() => searchChannels(q).then(setResults).catch(() => setResults([])), 250);
    return () => clearTimeout(t);
  }, [q]);

  const play = (channel: Channel, list: Channel[]) => {
    lastFocus.current = document.activeElement as HTMLElement | null;
    lib.markWatched(channel);
    setNow({ channel, list });
  };
  const close = useCallback(() => {
    setNow(null);
    setTimeout(() => lastFocus.current?.focus(), 0); // return to the same spot in the row
  }, []);

  useSpatialNav(now ? close : () => setTab("home"), !needSetup);

  if (needSetup) return <ServerSetup onDone={load} />;

  return (
    <>
      {now && (
        <Player
          channel={now.channel}
          list={now.list}
          onSwitch={(c) => { lib.markWatched(c); setNow({ ...now, channel: c }); }}
          onClose={close}
          isFav={lib.isFav(now.channel.id)}
          onToggleFav={() => lib.toggleFav(now.channel)}
        />
      )}
      <nav className="nav">
        <strong className="logo">R TV</strong>
        {(["home", "search", "countries"] as Tab[]).map((t) => (
          <button key={t} data-focusable className={`tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
        {isNative && <button data-focusable className="tab" onClick={() => setNeedSetup(true)}>Server</button>}
      </nav>
      <main>
        {error && <p className="error">Can't reach the server ({error}). <button className="btn" onClick={load}>Retry</button></p>}
        {tab === "home" && home && (
          <>
            {home.featured && (
              <header className="banner">
                <div>
                  <small>Featured</small>
                  <h1>{home.featured.name}</h1>
                  <button data-focusable className="btn primary" onClick={() => play(home.featured!, [home.featured!])}>▶ Watch now</button>
                </div>
              </header>
            )}
            <Row title="Continue Watching" channels={lib.recent} onPlay={play} />
            <Row title="Favourites" channels={lib.favs} onPlay={play} />
            {home.rows.map((r) => <Row key={r.title} title={r.title} channels={r.channels} onPlay={play} />)}
          </>
        )}
        {tab === "search" && (
          <section className="row">
            <input data-focusable className="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search channels…" />
            <div className="grid">{results.map((c) => <Card key={c.id} c={c} onPlay={() => play(c, results)} />)}</div>
          </section>
        )}
        {tab === "countries" && (
          <section className="row">
            <div className="chips">
              {countries.slice(0, 40).map((c) => (
                <button key={c.code} data-focusable className="btn" onClick={() => fetchByCountry(c.code).then(setCountryRows)}>
                  {c.code} · {c.count}
                </button>
              ))}
            </div>
            <div className="grid">{countryRows.map((c) => <Card key={c.id} c={c} onPlay={() => play(c, countryRows)} />)}</div>
          </section>
        )}
      </main>
    </>
  );
}
