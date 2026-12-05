import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { streamUrl, type Channel } from "./api";

interface Props {
  channel: Channel;
  list: Channel[];
  onSwitch: (c: Channel) => void;
  onClose: () => void;
  isFav: boolean;
  onToggleFav: () => void;
}

export function Player({ channel, list, onSwitch, onClose, isFav, onToggleFav }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [overlay, setOverlay] = useState(true);

  useEffect(() => {
    const el = video.current!;
    const src = streamUrl(channel);
    setError("");
    let hls: Hls | undefined;
    if (Hls.isSupported()) {
      hls = new Hls({ maxBufferLength: 20, lowLatencyMode: false });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (d.fatal) setError("This stream isn't available right now.");
      });
      hls.loadSource(src);
      hls.attachMedia(el);
    } else {
      el.src = src; // Safari / iOS native HLS
    }
    el.play().catch(() => undefined);
    return () => hls?.destroy();
  }, [channel]);

  // Show the overlay briefly on any change or key press.
  useEffect(() => {
    setOverlay(true);
    const t = setTimeout(() => setOverlay(false), 3500);
    return () => clearTimeout(t);
  }, [channel]);

  useEffect(() => {
    const idx = list.findIndex((c) => c.id === channel.id);
    const onKey = (e: KeyboardEvent) => {
      setOverlay(true);
      if (e.key === "ArrowUp" && idx > 0) onSwitch(list[idx - 1]);
      if (e.key === "ArrowDown" && idx >= 0 && idx < list.length - 1) onSwitch(list[idx + 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [channel, list, onSwitch]);

  return (
    <div className="player" onClick={() => setOverlay((o) => !o)}>
      <video ref={video} autoPlay playsInline controls={false} />
      {error && <div className="player-error">{error}</div>}
      <div className={`player-bar ${overlay ? "show" : ""}`} onClick={(e) => e.stopPropagation()}>
        <button data-focusable className="btn" onClick={onClose}>← Back</button>
        <div className="player-title">
          {channel.name}
          <small> {channel.country} · {channel.quality || "SD"} · ↑↓ to change channel</small>
        </div>
        <button data-focusable className="btn" onClick={onToggleFav}>{isFav ? "★ Favourite" : "☆ Favourite"}</button>
      </div>
    </div>
  );
}
