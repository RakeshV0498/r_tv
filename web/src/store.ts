import { useCallback, useEffect, useState } from "react";
import type { Channel } from "./api";

function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [val, setVal] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(val)), [key, val]);
  return [val, setVal];
}

export function useLibrary() {
  const [favs, setFavs] = useStored<Channel[]>("favs", []);
  const [recent, setRecent] = useStored<Channel[]>("recent", []);
  const toggleFav = useCallback(
    (c: Channel) => setFavs(favs.some((f) => f.id === c.id) ? favs.filter((f) => f.id !== c.id) : [c, ...favs]),
    [favs, setFavs],
  );
  const markWatched = useCallback(
    (c: Channel) => setRecent([c, ...recent.filter((r) => r.id !== c.id)].slice(0, 20)),
    [recent, setRecent],
  );
  return { favs, recent, toggleFav, markWatched, isFav: (id: string) => favs.some((f) => f.id === id) };
}
