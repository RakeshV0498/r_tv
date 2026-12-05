import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { fetchNowNext, fetchSchedule, linksOf, streamUrl, type Channel, type NowNext, type Programme } from "./api";
import { Logo, nameOf, type Meta } from "./components";
import { flag, isHd } from "./util";

interface Props {
  channel: Channel;
  list: Channel[];
  meta: Meta | null;
  onSwitch: (c: Channel) => void;
  onClose: () => void;
  isFav: boolean;
  onToggleFav: () => void;
}

export function Player({ channel, list, meta, onSwitch, onClose, isFav, onToggleFav }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const hideTimer = useRef<number>();
  const [error, setError] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [bar, setBar] = useState(true);
  const [guide, setGuide] = useState(false);
  const [muted, setMuted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [link, setLink] = useState(0); // which of the channel's links is playing (failover)
  const [epg, setEpg] = useState<NowNext>({});
  const [schedule, setSchedule] = useState<Programme[]>([]);
  const idx = list.findIndex((c) => c.id === channel.id);

  const wake = useCallback(() => {
    setBar(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setBar(false), 4500);
  }, []);
  useEffect(() => { wake(); return () => window.clearTimeout(hideTimer.current); }, [channel, guide, wake]);

  useEffect(() => setLink(0), [channel, attempt]);

  // Program guide: now/next for the channel, refreshed every minute; whole list when the guide panel is open.
  useEffect(() => {
    let live = true;
    const load = () => {
      const ids = guide ? list.map((c) => c.id) : [channel.id];
      fetchNowNext(ids).then((r) => live && setEpg(r)).catch(() => undefined);
    };
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [channel, guide, list]);
  useEffect(() => {
    let live = true;
    fetchSchedule(channel.id).then((r) => live && setSchedule(r.slice(0, 8))).catch(() => live && setSchedule([]));
    return () => { live = false; };
  }, [channel]);

  useEffect(() => {
    const el = video.current!;
    const src = streamUrl(channel, link);
    setError(false);
    setBuffering(true);
    let hls: Hls | undefined;
    let netRetries = 0;
    if (Hls.isSupported()) {
      hls = new Hls({ maxBufferLength: 20, lowLatencyMode: false, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 2 });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls!.recoverMediaError();
        else if (d.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries++ < 2) hls!.startLoad();
        else if (link + 1 < linksOf(channel).length) setLink(link + 1); // try the next link for this channel
        else { setError(true); setBuffering(false); }
      });
      hls.loadSource(src);
      hls.attachMedia(el);
    } else {
      el.src = src; // Safari / iOS native HLS
    }
    el.play().catch(() => undefined);
    return () => hls?.destroy();
  }, [channel, attempt, link]);

  const step = useCallback((d: number) => {
    const n = list[idx + d];
    if (n) onSwitch(n);
  }, [idx, list, onSwitch]);

  // Keys: Up/Down change channel, Left opens the guide, Enter/Space toggles the bar. Escape closes the guide first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).tagName === "INPUT";
      if (!typing) wake();
      if ((e.key === "Escape" || e.key === "GoBack" || e.key === "Backspace") && guide) {
        e.stopImmediatePropagation();
        e.preventDefault();
        setGuide(false);
        return;
      }
      if (guide) return;
      if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
      else if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
      else if (e.key === "PageUp") step(-1);
      else if (e.key === "PageDown") step(1);
      else if (e.key === "m") setMuted((m) => !m);
      else if (e.key === "f") void toggleFs();
      else if (e.key === "g") setGuide(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [guide, step, wake]);

  useEffect(() => { video.current!.muted = muted; }, [muted]);
  useEffect(() => { root.current?.querySelector<HTMLElement>("[data-focusable]")?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (guide) root.current?.querySelector<HTMLElement>(".guide-item.on")?.focus({ preventScroll: false });
  }, [guide]);

  const toggleFs = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await root.current?.requestFullscreen?.().catch(() => undefined);
  };
  useEffect(() => () => { if (document.fullscreenElement) void document.exitFullscreen(); }, []);

  const lang = channel.languages?.[0];
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const nn = epg[channel.id];
  return (
    <div
      className={`player ${bar || guide || error ? "bar-on" : ""}`}
      ref={root}
      {...(guide ? {} : { "data-lock-vertical": "" })}
      onMouseMove={wake}
    >
      <video
        ref={video}
        autoPlay
        playsInline
        onWaiting={() => setBuffering(true)}
        onPlaying={() => { setBuffering(false); setError(false); }}
        onClick={() => (bar ? setBar(false) : wake())}
        onDoubleClick={() => void toggleFs()}
      />
      {buffering && !error && <div className="spinner" aria-label="Loading" />}
      {error && (
        <div className="player-error">
          <div className="oops">📡</div>
          <h3>{channel.name} isn't available right now</h3>
          <p>Free streams go offline often. Try again or switch channel.</p>
          <div className="hero-actions">
            <button data-focusable className="btn primary" onClick={() => setAttempt((a) => a + 1)}>↻ Retry</button>
            {list[idx + 1] && <button data-focusable className="btn" onClick={() => step(1)}>Next channel ›</button>}
            <button data-focusable className="btn" onClick={onClose}>← Back</button>
          </div>
        </div>
      )}

      <div className="p-top">
        <button data-focusable className="btn round" onClick={onClose} aria-label="Back">←</button>
        <div className="p-logo"><Logo c={channel} /></div>
        <div className="p-info">
          <div className="p-name">{channel.name} <span className="live"><i /> LIVE</span></div>
          <div className="p-meta">
            {flag(channel.country)} {nameOf(meta?.countries, channel.country)}
            {channel.categories[0] ? ` · ${nameOf(meta?.categories, channel.categories[0])}` : ""}
            {lang ? ` · ${nameOf(meta?.languages, lang)}` : ""}
            {isHd(channel) ? " · HD" : ""}
            {linksOf(channel).length > 1 ? ` · link ${link + 1}/${linksOf(channel).length}` : ""}
          </div>
          {nn && (
            <div className="p-epg">
              {nn.now && <span><b>Now</b> {nn.now.title} <small>until {time(nn.now.stop)}</small></span>}
              {nn.next && <span><b>Next</b> {nn.next.title} <small>{time(nn.next.start)}</small></span>}
            </div>
          )}
        </div>
      </div>

      <div className="p-bottom">
        <button data-focusable className="btn round" disabled={idx <= 0} onClick={() => step(-1)} aria-label="Previous channel">⏮</button>
        <button data-focusable className="btn round" disabled={idx < 0 || idx >= list.length - 1} onClick={() => step(1)} aria-label="Next channel">⏭</button>
        <button data-focusable className="btn round" onClick={() => setMuted(!muted)} aria-label="Mute">{muted ? "🔇" : "🔊"}</button>
        <button data-focusable className="btn round" onClick={onToggleFav} aria-label="Favourite">{isFav ? "★" : "☆"}</button>
        <span className="grow" />
        <span className="hint">↑↓ change channel</span>
        <button data-focusable className="btn" onClick={() => setGuide(true)}>☰ Channels</button>
        <button data-focusable className="btn round" onClick={() => void toggleFs()} aria-label="Fullscreen">⛶</button>
      </div>

      {guide && (
        <aside className="guide">
          <div className="guide-head">
            <strong>Channels</strong>
            <button data-focusable className="btn round" onClick={() => setGuide(false)} aria-label="Close">✕</button>
          </div>
          {schedule.length > 0 && (
            <div className="schedule">
              <small>On {channel.name}</small>
              {schedule.map((s) => <div key={s.start} className="sched-row"><span>{time(s.start)}</span><span>{s.title}</span></div>)}
            </div>
          )}
          <div className="guide-list">
            {list.map((c) => (
              <button
                key={c.id}
                data-focusable
                className={`guide-item ${c.id === channel.id ? "on" : ""}`}
                onClick={() => { onSwitch(c); setGuide(false); }}
              >
                <span className="g-logo"><Logo c={c} /></span>
                <span className="g-name">{c.name}</span>
                <span className="g-sub">{epg[c.id]?.now ? epg[c.id].now!.title : `${flag(c.country)}${isHd(c) ? " HD" : ""}`}</span>
              </button>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}
