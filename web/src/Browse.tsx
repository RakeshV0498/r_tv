import { useEffect, useState } from "react";
import { fetchChannels, type Channel, type Filters } from "./api";
import { Card, Chips, type Meta, type PlayFn } from "./components";

const PAGE = 48;

export function Browse({
  meta, filters, setFilters, onPlay, favIds,
}: { meta: Meta | null; filters: Filters; setFilters: (f: Filters) => void; onPlay: PlayFn; favIds: Set<string> }) {
  const [items, setItems] = useState<Channel[]>([]);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const key = JSON.stringify(filters);

  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      fetchChannels(filters, 0, PAGE)
        .then((r) => { if (live) { setItems(r); setDone(r.length < PAGE); } })
        .catch(() => live && setItems([]))
        .finally(() => live && setLoading(false));
    }, filters.q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const more = () => {
    setLoading(true);
    fetchChannels(filters, items.length, PAGE)
      .then((r) => { setItems((x) => [...x, ...r]); setDone(r.length < PAGE); })
      .finally(() => setLoading(false));
  };
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const active = filters.category || filters.country || filters.language || filters.q;

  return (
    <section className="browse">
      <div className="browse-top">
        <input data-focusable className="search" value={filters.q ?? ""} onChange={(e) => set({ q: e.target.value || undefined })} placeholder="🔍  Search channels…" />
        {active && <button data-focusable className="btn" onClick={() => setFilters({})}>Clear filters</button>}
      </div>
      {meta && (
        <>
          <Chips label="Category" items={meta.categories} value={filters.category} onChange={(category) => set({ category })} />
          <Chips label="Language" items={meta.languages} value={filters.language} onChange={(language) => set({ language })} />
          <Chips label="Country" items={meta.countries} value={filters.country} onChange={(country) => set({ country })} limit={60} />
        </>
      )}
      <div className="grid">
        {items.map((c) => <Card key={c.id} c={c} fav={favIds.has(c.id)} onPlay={() => onPlay(c, items)} />)}
      </div>
      {!loading && items.length === 0 && <p className="empty">No channels match these filters.</p>}
      {!done && items.length > 0 && <button data-focusable className="btn more" disabled={loading} onClick={more}>{loading ? "Loading…" : "Load more"}</button>}
    </section>
  );
}
