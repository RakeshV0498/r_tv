import { useEffect, useState } from "react";
import { fetchChannels, fetchFacetsFor, type Channel, type FacetResult, type Filters } from "./api";
import { Card, Chips, type PlayFn } from "./components";

const PAGE = 48;

interface Props {
  title?: string;
  subtitle?: string;
  /** Filters fixed by the page (e.g. kids). They can't be cleared and their chip row is hidden. */
  lock?: Filters;
  filters: Filters;
  setFilters: (f: Filters) => void;
  onPlay: PlayFn;
  favIds: Set<string>;
}

export function Browse({ title, subtitle, lock = {}, filters, setFilters, onPlay, favIds }: Props) {
  const [items, setItems] = useState<Channel[]>([]);
  const [facets, setFacets] = useState<FacetResult | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const eff: Filters = { ...filters, ...lock };
  const key = JSON.stringify(eff);
  const facetKey = JSON.stringify({ ...eff, q: undefined });

  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      fetchChannels(eff, 0, PAGE)
        .then((r) => { if (live) { setItems(r); setDone(r.length < PAGE); } })
        .catch(() => live && setItems([]))
        .finally(() => live && setLoading(false));
    }, eff.q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    let live = true;
    fetchFacetsFor(eff).then((f) => live && setFacets(f)).catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facetKey]);

  const more = () => {
    setLoading(true);
    fetchChannels(eff, items.length, PAGE)
      .then((r) => { setItems((x) => [...x, ...r]); setDone(r.length < PAGE); })
      .finally(() => setLoading(false));
  };
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const active = ["category", "country", "language", "q"].some((k) => filters[k as keyof Filters] && !(k in lock));

  return (
    <section className="browse">
      {title && (
        <div className="page-head">
          <h1>{title}</h1>
          <p>{facets ? `${facets.total.toLocaleString()} channels` : ""}{subtitle ? ` · ${subtitle}` : ""}</p>
        </div>
      )}
      <div className="browse-top">
        <input data-focusable className="search" value={filters.q ?? ""} onChange={(e) => set({ q: e.target.value || undefined })} placeholder="🔍  Search channels…" />
        {active && <button data-focusable className="btn" onClick={() => setFilters({})}>Clear filters</button>}
      </div>
      {facets && (
        <>
          {!lock.category && <Chips label="Category" items={facets.categories} value={filters.category} onChange={(category) => set({ category })} />}
          {!lock.language && <Chips label="Language" items={facets.languages} value={filters.language} onChange={(language) => set({ language })} />}
          {!lock.country && <Chips label="Country" items={facets.countries} value={filters.country} onChange={(country) => set({ country })} limit={80} />}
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
