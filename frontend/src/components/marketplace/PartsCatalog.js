import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronRight, Plus, Search } from "lucide-react";
import api from "@/lib/api";
import { ListingCard } from "@/components/marketplace/ListingCard";

// Paczka 14 B8d / 17A B4: Make → Model → Generation → Category → listings. Only non-empty branches, counts after the country filter.
const LEVELS = ["make", "model", "generation", "category"];
const covers = (o, y) => o.key === "all" || (o.year_from <= y && y <= (o.year_to || new Date().getFullYear()));

export function PartsCatalog({ path, setPath, country, international }) {
  const { t } = useTranslation();
  const [tree, setTree] = useState(null);
  const [items, setItems] = useState(null);
  const [params, setParams] = useSearchParams();
  const pq = params.get("pq") || "";
  const [q, setQ] = useState(pq);
  const [hits, setHits] = useState(null);
  const [year, setYear] = useState(params.get("py") || "");
  const [genLabels, setGenLabels] = useState({});
  const label = (lvl, key) => (lvl === "category" ? t(`mp.partCat.${key}`) : lvl === "model" && key === "other" ? t("mp.otherModel")
    : lvl === "generation" ? (key === "all" ? t("mp.allYears") : genLabels[key] || key) : key);

  useEffect(() => {
    const params = { ...path, country, international };
    api.get("/marketplace/parts/tree", { params }).then(async (r) => {
      setTree(r.data);
      if (r.data.level === "generation") setGenLabels(Object.fromEntries(r.data.options.map((o) => [o.key, o.label])));
      if (r.data.level === "listings" && r.data.listing_ids.length) {
        const res = await api.get("/marketplace/listings", { params: { ids: r.data.listing_ids.join(","), limit: 20, international: true } });
        setItems(res.data.items);
      } else setItems(r.data.level === "listings" ? [] : null);
    }).catch(() => setTree({ level: "make", options: [] }));
  }, [path.make, path.model, path.generation, path.category, country, international]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setQ(pq);
    const py = params.get("py");
    if (!pq && !py) { setHits(null); return; }
    api.get("/marketplace/listings", { params: { type: "part", q: pq || undefined, fit_year: py || undefined, country, international, limit: 20 } })
      .then((r) => setHits(r.data.items)).catch(() => setHits([]));
  }, [pq, params.get("py"), country, international]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPq = (val, yr) => {
    const next = new URLSearchParams(params);
    if (val) next.set("pq", val); else next.delete("pq");
    if (yr) next.set("py", yr); else next.delete("py");
    setParams(next);
  };
  const searchParts = (e) => { e.preventDefault(); setPq(q.trim(), path.make && path.model && tree?.level === "generation" ? "" : year); };
  const yearNum = Number(year);
  const crumbs = LEVELS.filter((l) => path[l]);
  const go = (lvl, key) => setPath({ ...Object.fromEntries(LEVELS.slice(0, LEVELS.indexOf(lvl)).map((l) => [l, path[l]])), [lvl]: key });
  const upTo = (idx) => setPath(Object.fromEntries(LEVELS.slice(0, idx).map((l) => [l, path[l]])));
  const empty = (
    <div className="text-sm text-vehiq-muted space-y-2 pt-2" data-testid="parts-empty-cta">
      <div>{t("mp.noPart")}</div>
      <Link to="/marketplace/new?type=part" className="vehiq-btn-primary inline-flex items-center gap-2" data-testid="parts-add-listing"><Plus size={14} /> {t("mp.addPartListing")}</Link>
    </div>
  );
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4" data-testid="parts-catalog">
      <form onSubmit={searchParts} className="lg:order-2 flex gap-2 h-fit" data-testid="parts-search-form">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("mp.partSearchPh")} className="vehiq-input flex-1 min-w-0 text-sm px-2.5" data-testid="parts-search-input" />
        <input type="number" inputMode="numeric" min={1900} max={2100} value={year} onChange={(e) => setYear(e.target.value)} placeholder={t("vehicle.year")} className="vehiq-input w-[72px] shrink-0 text-sm px-2" data-testid="parts-search-year" />
        <button type="submit" className="vehiq-btn-primary !px-0 w-11 h-11 shrink-0 inline-flex items-center justify-center" aria-label={t("common.search")} data-testid="parts-search-btn"><Search size={18} strokeWidth={2.5} /></button>
      </form>
      <div className="lg:order-1 min-w-0 space-y-3">
        {hits ? (
          <>
            <button type="button" onClick={() => { setYear(""); setPq("", ""); }} className="text-xs text-vehiq-gold" data-testid="parts-search-clear">← {t("mp.backToCatalog")}</button>
            {hits.length ? <div className="grid grid-cols-2 md:grid-cols-3 gap-3">{hits.map((l) => <ListingCard key={l.id} l={l} />)}</div> : empty}
          </>
        ) : (
          <>
            <nav className="text-xs text-vehiq-muted flex flex-wrap items-center gap-1" data-testid="parts-breadcrumbs">
              <button type="button" onClick={() => upTo(0)} className="hover:text-vehiq-gold min-h-[32px]" data-testid="parts-crumb-root">{t("mp.types.part")}</button>
              {crumbs.map((l, i) => (
                <span key={l} className="inline-flex items-center gap-1"><ChevronRight size={12} />
                  <button type="button" onClick={() => upTo(i + 1)} className="hover:text-vehiq-gold min-h-[32px]" data-testid={`parts-crumb-${l}`}>{label(l, path[l])}</button>
                </span>
              ))}
            </nav>
            {!tree ? <div className="text-sm text-vehiq-muted">…</div> : tree.level !== "listings" ? (
              tree.options.length ? (
                <ul className="vehiq-card divide-y divide-vehiq-border" data-testid={`parts-level-${tree.level}`}>
                  {tree.options.filter((o) => tree.level !== "generation" || !(yearNum > 1900) || covers(o, yearNum)).map((o) => (
                    <li key={o.key}>
                      <button type="button" onClick={() => go(tree.level, o.key)} className="w-full min-h-[44px] px-4 flex items-center justify-between text-sm text-vehiq-text hover:bg-vehiq-bg/50" data-testid={`parts-node-${o.key}`}>
                        <span className="truncate">{label(tree.level, o.key)} <span className="text-vehiq-muted">({o.count})</span></span><ChevronRight size={14} className="shrink-0" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : empty
            ) : items === null ? <div className="text-sm text-vehiq-muted">…</div> : items.length ? (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3" data-testid="parts-listings">{items.map((l) => <ListingCard key={l.id} l={l} />)}</div>
            ) : empty}
            {tree && tree.level !== "listings" && tree.options.length > 0 && empty}
          </>
        )}
      </div>
    </div>
  );
}
