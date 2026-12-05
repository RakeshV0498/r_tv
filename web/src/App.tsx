import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchFacets, fetchHome, getBase, setBase, type Channel, type Filters, type Home } from "./api";
import { useLibrary } from "./store";
import { useSpatialNav } from "./spatialNav";
import { Player } from "./Player";
import { Browse } from "./Browse";
import { Hero, Row, type Meta } from "./components";

type Tab = "home" | "browse" | "list";

function ServerSetup({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState(getBase());
  return (
    <div className="setup">
      <h1>R TV</h1>
      <p>Enter your server address (local IP or Tailscale name).</p>
      <input data-focusable className="search" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.0.140:3000" />
      <button data-focusable className="btn primary big" onClick={() => { setBase(url); onDone(); }}>Connect</button>
    </div>
  );
}

export function App() {
  const lib = useLibrary();
  const [tab, setTab] = useState<Tab>("home");
  const [home, setHome] = useState<Home | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState<{ channel: Channel; list: Channel[] } | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [needSetup, setNeedSetup] = useState(false);
  const lastFocus = useRef<HTMLElement | null>(null);
  const favIds = useMemo(() => new Set(lib.favs.map((f) => f.id)), [lib.favs]);

  const isNative = typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== "undefined";
  const load = useCallback(() => {
    if (isNative && !getBase()) return setNeedSetup(true);
    setNeedSetup(false);
    setError("");
    fetchHome().then(setHome).catch((e: Error) => setError(e.message));
    fetchFacets().then(setMeta).catch(() => undefined);
  }, [isNative]);
  useEffect(load, [load]);

  const play = (channel: Channel, list: Channel[]) => {
    lastFocus.current = document.activeElement as HTMLElement | null;
    lib.markWatched(channel);
    setNow({ channel, list });
  };
  const close = useCallback(() => {
    setNow((n) => {
      if (n) setTimeout(() => lastFocus.current?.focus({ preventScroll: true }), 0); // back to the same card
      return null;
    });
  }, []);
  const browse = (f: Filters) => { setFilters(f); setTab("browse"); window.scrollTo({ top: 0 }); };

  const onBack = useCallback(() => {
    if (now) close();
    else if (tab !== "home") setTab("home");
  }, [now, close, tab]);
  useSpatialNav(onBack);

  if (needSetup) return <ServerSetup onDone={load} />;

  return (
    <>
      {now && (
        <Player
          channel={now.channel}
          list={now.list}
          meta={meta}
          onSwitch={(c) => { lib.markWatched(c); setNow({ ...now, channel: c }); }}
          onClose={close}
          isFav={lib.isFav(now.channel.id)}
          onToggleFav={() => lib.toggleFav(now.channel)}
        />
      )}
      <nav className="nav">
        <strong className="logo">R<span>TV</span></strong>
        {([["home", "Home"], ["browse", "Browse"], ["list", "My List"]] as [Tab, string][]).map(([t, label]) => (
          <button key={t} data-focusable className={`tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>{label}</button>
        ))}
        {isNative && <button data-focusable className="tab" onClick={() => setNeedSetup(true)}>Server</button>}
      </nav>
      <main>
        {error && <p className="error">Can't reach the server ({error}). <button data-focusable className="btn" onClick={load}>Retry</button></p>}
        {!home && !error && <div className="spinner static" />}

        {tab === "home" && home && (
          <>
            <Hero items={home.hero} meta={meta} onPlay={play} onToggleFav={lib.toggleFav} isFav={lib.isFav} />
            <Row title="Continue Watching" channels={lib.recent} onPlay={play} favIds={favIds} />
            <Row title="My List" channels={lib.favs} onPlay={play} favIds={favIds} />
            {home.rows.map((r) => (
              <Row
                key={`${r.kind}-${r.code}`}
                title={r.kind === "country" ? `Channels from ${r.title}` : r.kind === "language" ? `${r.title} Channels` : r.title}
                channels={r.channels}
                favIds={favIds}
                onPlay={play}
                onSeeAll={() => browse({ [r.kind]: r.code })}
              />
            ))}
          </>
        )}

        {tab === "browse" && <Browse meta={meta} filters={filters} setFilters={setFilters} onPlay={play} favIds={favIds} />}

        {tab === "list" && (
          <div className="pad">
            <Row title="My List" channels={lib.favs} onPlay={play} favIds={favIds} />
            <Row title="Recently Watched" channels={lib.recent} onPlay={play} favIds={favIds} />
            {!lib.favs.length && !lib.recent.length && <p className="empty">Nothing here yet. Open a channel and tap ☆ to add it to My List.</p>}
          </div>
        )}
      </main>
    </>
  );
}
