import { useEffect, useState, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthContext";
import api, { apiErrorMessage } from "@/lib/api";
import { toast } from "sonner";
import { Plus, MessageCircle, Store, Search, X, Loader2, SlidersHorizontal } from "lucide-react";
import EmptyState from "@/components/EmptyState";
import { SkeletonListingGrid } from "@/components/Skeleton";
import usePageSeo from "@/hooks/usePageSeo";
import { ROUTES } from "@/routes/paths";
import { useUnits } from "@/lib/units";
import { LISTING_TYPES, COUNTRIES, FUEL_OPTIONS, TRANSMISSIONS, BODY_TYPES, PART_CONDITIONS, PART_CATEGORIES, DOCUMENTS, SORTS, RADII, ALL_MAKES, userCountry, countryFlag } from "@/lib/catalog";
import { useGenerations } from "@/components/listing/GenerationPicker";
import { ListingCard } from "@/components/marketplace/ListingCard";
import { PartsCatalog } from "@/components/marketplace/PartsCatalog";

// Paczka 14 B7/B8: 4 type tabs, basic search (phrase, country, international, max price) + "More filters" per tab.
const ADV = ["make", "model", "generation", "fit_year", "year_from", "year_to", "max_mileage", "fuel", "transmission", "body_type", "part_condition", "part_category", "shipping", "parts_separately", "documents", "min_stage", "city", "radius", "sort"];
const Sel = ({ k, value, onChange, opts, label, t }) => (
  <label className="block min-w-0"><span className="vehiq-overline mb-1 block">{label}</span>
    <select value={value || ""} onChange={(e) => onChange(k, e.target.value)} className="vehiq-input w-full" data-testid={`mp-adv-${k}`}>
      <option value="">{t("mp.any")}</option>{opts.map((o) => <option key={o.v ?? o} value={o.v ?? o}>{o.l ?? o}</option>)}
    </select>
  </label>
);

function MoreFilters({ type, f, set }) {
  const { t } = useTranslation();
  const U = useUnits();
  const num = (k, label) => (
    <label className="block min-w-0"><span className="vehiq-overline mb-1 block">{label}</span>
      <input type="number" min={0} value={f[k] || ""} onChange={(e) => set(k, e.target.value)} className="vehiq-input w-full" data-testid={`mp-adv-${k}`} /></label>
  );
  const yes = [{ v: "true", l: t("common.yes") }, { v: "false", l: t("common.no") }];
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-vehiq-border" data-testid="mp-more-filters">
      {num("year_from", t("mp.yearFrom"))}{num("year_to", t("mp.yearTo"))}
      {type === "vehicle" && <>{num("max_mileage", t("mp.maxMileage", { unit: U.unit }))}
        <Sel k="fuel" value={f.fuel} onChange={set} t={t} label={t("vehicle.fuel")} opts={FUEL_OPTIONS.map((v) => ({ v, l: t(`vehicle.fuels.${v}`) }))} />
        <Sel k="transmission" value={f.transmission} onChange={set} t={t} label={t("mp.transmission")} opts={TRANSMISSIONS.map((v) => ({ v, l: t(`mp.transmissions.${v}`) }))} />
        <Sel k="body_type" value={f.body_type} onChange={set} t={t} label={t("mp.bodyType")} opts={BODY_TYPES.map((v) => ({ v, l: t(`mp.bodies.${v}`) }))} /></>}
      {type === "part" && <>
        <Sel k="part_category" value={f.part_category} onChange={set} t={t} label={t("mp.partCategory")} opts={PART_CATEGORIES.map((v) => ({ v, l: t(`mp.partCat.${v}`) }))} />
        <Sel k="part_condition" value={f.part_condition} onChange={set} t={t} label={t("mp.condition")} opts={PART_CONDITIONS.map((v) => ({ v, l: t(`mp.partCondition.${v}`) }))} />
        <Sel k="shipping" value={f.shipping} onChange={set} t={t} label={t("mp.shipping")} opts={yes} /></>}
      {type === "for_parts" && <><Sel k="parts_separately" value={f.parts_separately} onChange={set} t={t} label={t("mp.partsSeparately")} opts={yes} />
        <GenerationFilter f={f} set={set} /></>}
      {type === "project" && <>
        <Sel k="min_stage" value={f.min_stage} onChange={set} t={t} label={t("mp.minStage")} opts={[25, 50, 75].map((v) => ({ v, l: `${v}%` }))} />
        <Sel k="documents" value={f.documents} onChange={set} t={t} label={t("mp.documents")} opts={DOCUMENTS.map((v) => ({ v, l: t(`mp.docs.${v}`) }))} /></>}
      <label className="block min-w-0"><span className="vehiq-overline mb-1 block">{t("mp.city")}</span>
        <input value={f.city || ""} onChange={(e) => set("city", e.target.value)} placeholder={t("mp.cityPh")} className="vehiq-input w-full" data-testid="mp-adv-city" /></label>
      <Sel k="radius" value={f.radius} onChange={set} t={t} label={t("mp.radius")} opts={RADII.map((v) => ({ v: String(v), l: `${v} km` }))} />
      <Sel k="sort" value={f.sort} onChange={set} t={t} label={t("mp.sort")} opts={SORTS.map((v) => ({ v, l: t(`mp.sorts.${v}`) }))} />
    </div>
  );
}

// Paczka 17A B4: make → model → generation; a typed year keeps only the generations covering it.
function GenerationFilter({ f, set }) {
  const { t } = useTranslation();
  const gens = useGenerations(f.make, f.model);
  const y = Number(f.fit_year);
  const shown = y > 1900 ? gens.filter((g) => g.year_from <= y && y <= (g.year_to || new Date().getFullYear())) : gens;
  return (<>
    <Sel k="make" value={f.make} onChange={(k, v) => { set(k, v); set("generation", ""); }} t={t} label={t("vehicle.make")} opts={ALL_MAKES.map((v) => ({ v, l: v }))} />
    <label className="block min-w-0"><span className="vehiq-overline mb-1 block">{t("vehicle.model")}</span>
      <input value={f.model || ""} onChange={(e) => { set("model", e.target.value); set("generation", ""); }} className="vehiq-input w-full" data-testid="mp-adv-model" /></label>
    <label className="block min-w-0"><span className="vehiq-overline mb-1 block">{t("mp.fitYear")}</span>
      <input type="number" min={1900} value={f.fit_year || ""} onChange={(e) => set("fit_year", e.target.value)} className="vehiq-input w-full" data-testid="mp-adv-fit_year" /></label>
    {gens.length > 0 && <Sel k="generation" value={f.generation} onChange={set} t={t} label={t("mp.generation")} opts={shown.map((g) => ({ v: g.code, l: g.label }))} />}
  </>);
}

export default function Marketplace() {
  usePageSeo(ROUTES.marketplace);
  const { t } = useTranslation();
  const U = useUnits();
  const [params, setParams] = useSearchParams();
  const p = Object.fromEntries(params.entries());
  // Paczka 18: default view "latest" = newest of all 4 types together (with a type badge on each card).
  const type = LISTING_TYPES.includes(p.type) ? p.type : "latest";
  const { user } = useAuth();
  // Paczka 16 B3: "show listings from other countries" lives in the profile. Off → viewer's country only;
  // on → all countries, optional country filter under "More filters".
  const home = userCountry(U.lang);
  const international = !!user?.show_foreign_listings && !p.country;
  const country = user?.show_foreign_listings ? (p.country || home) : home;
  const [form, setForm] = useState(p);
  const [more, setMore] = useState(ADV.some((k) => p[k]));
  const [data, setData] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setForm(Object.fromEntries(params.entries())), [params]);

  const query = useCallback(async (page = 1) => {
    const q = { type: type === "latest" ? LISTING_TYPES.join(",") : type, country, international, page, limit: 12 };
    ["q", "max_price", "make", "model", "generation", "fit_year", "year_from", "year_to", "fuel", "transmission", "body_type", "part_condition", "part_category", "shipping", "parts_separately", "documents", "min_stage", "sort"].forEach((k) => { if (p[k]) q[k] = p[k]; });
    if (p.max_mileage) q.max_mileage = U.toKm(Number(p.max_mileage));
    if (p.city) {
      try { const g = await api.get("/geo/lookup", { params: { q: p.city, country: international ? undefined : country } }); Object.assign(q, { lat: g.data.lat, lng: g.data.lng, radius: Number(p.radius || 25) }); }
      catch { toast.error(t("mp.cityNotFound")); }
    }
    return (await api.get("/marketplace/listings", { params: q, timeout: 30000 })).data;
  }, [params.toString()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (type === "part") return;
    setData(null);
    query().then(setData).catch((err) => { toast.error(apiErrorMessage(err, t("common.error"))); setData({ items: [], total: 0, page: 1 }); });
  }, [query, type]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async () => {
    setLoadingMore(true);
    try { const r = await query((data.page || 1) + 1); setData((d) => ({ ...r, items: [...d.items, ...r.items] })); }
    catch { toast.error(t("common.error")); } finally { setLoadingMore(false); }
  };
  const push = (next) => setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v !== "" && v != null && v !== false)));
  const setF = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const tab = (k) => push({ type: k === "latest" ? "" : k, country: p.country });
  const submit = (e) => { e.preventDefault(); push({ ...form, type: type === "latest" ? "" : type }); };
  const partPath = { make: p.make, model: p.model, generation: p.gen, category: p.cat };
  const setPartPath = (pp) => push({ type: "part", country: p.country, make: pp.make, model: pp.model, gen: pp.generation, cat: pp.category });

  return (
    <div className="space-y-5 animate-fade-in max-w-full overflow-x-hidden" data-testid="marketplace-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="vehiq-overline">{t("mp.overline")}</div>
          <h1 className="vehiq-display text-4xl sm:text-5xl text-vehiq-text mt-1">{t("marketplace.title")}</h1>
        </div>
        {!user ? (
          <Link to={`/register?next=${encodeURIComponent("/marketplace/new")}`} className="vehiq-btn-primary inline-flex items-center gap-2" data-testid="mp-guest-list-yours"><Plus size={14} /> {t("pubmp.listYours")}</Link>
        ) : (
        <div className="flex gap-2 flex-wrap">
          <Link to="/marketplace/mine" className="vehiq-btn-secondary inline-flex items-center gap-2" data-testid="marketplace-mine-link"><Store size={14} /> {t("marketplace.myListings")}</Link>
          <Link to="/marketplace/messages" className="vehiq-btn-secondary inline-flex items-center gap-2" data-testid="marketplace-messages-link"><MessageCircle size={14} /> {t("marketplace.messages")}</Link>
          <Link to={`/marketplace/new${type === "latest" ? "" : `?type=${type}`}`} className="vehiq-btn-primary inline-flex items-center gap-2" data-testid="marketplace-create"><Plus size={14} /> {t("marketplace.create")}</Link>
        </div>
        )}
      </div>
      <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 border-b border-vehiq-border" role="tablist" data-testid="mp-tabs">
        {["latest", ...LISTING_TYPES].map((k) => (
          <button key={k} type="button" role="tab" aria-selected={type === k} onClick={() => tab(k)} data-testid={`mp-tab-${k}`}
            className={`shrink-0 whitespace-nowrap px-3 sm:px-4 h-11 text-sm border-b-2 transition-colors ${type === k ? "border-vehiq-gold text-vehiq-gold" : "border-transparent text-vehiq-muted hover:text-vehiq-text"}`}>{k === "latest" ? t("pubmp.latest") : t(`mp.types.${k}`)}</button>
        ))}
      </div>
      {type !== "part" && <form onSubmit={submit} className="vehiq-card p-4 space-y-3" data-testid="mp-filters">
        <div className="grid grid-cols-2 lg:grid-cols-[2fr_1fr] gap-3 items-end">
          {type !== "part" && <input value={form.q || ""} onChange={(e) => setF("q", e.target.value)} placeholder={t("mp.phrasePh")} className="vehiq-input col-span-2 lg:col-span-1" data-testid="mp-filter-q" />}
          {type !== "part" && <input type="number" min={0} value={form.max_price || ""} onChange={(e) => setF("max_price", e.target.value)} placeholder={t("mp.maxPrice")} className="vehiq-input" data-testid="mp-filter-price-max" />}
        </div>
        {type !== "part" && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => setMore((m) => !m)} className="text-xs text-vehiq-gold inline-flex items-center gap-1 h-9" data-testid="mp-more-toggle"><SlidersHorizontal size={12} /> {t("mp.moreFilters")}</button>
              <div className="flex gap-2">
                <button type="button" onClick={() => push({ type: type === "latest" ? "" : type })} className="vehiq-btn-secondary inline-flex items-center gap-2" data-testid="mp-clear"><X size={14} /> {t("marketplace.clearFilters")}</button>
                <button type="submit" className="vehiq-btn-primary inline-flex items-center gap-2" data-testid="mp-search-btn"><Search size={14} /> {t("common.search")}</button>
              </div>
            </div>
            {more && user?.show_foreign_listings && (
              <label className="block max-w-xs"><span className="vehiq-overline mb-1 block">{t("mp.country")}</span>
                <select value={form.country || ""} onChange={(e) => setF("country", e.target.value)} className="vehiq-input w-full" data-testid="mp-filter-country">
                  <option value="">{t("mp.allCountries")}</option>
                  {COUNTRIES.map((c) => <option key={c} value={c}>{countryFlag(c)} {t(`mp.countries.${c}`)}</option>)}
                </select></label>
            )}
            {more && <MoreFilters type={type} f={form} set={setF} />}
          </>
        )}
      </form>}
      {type === "part" ? (
        <PartsCatalog path={partPath} setPath={setPartPath} country={country} international={international} />
      ) : data === null ? <SkeletonListingGrid count={6} /> : data.items.length === 0 ? (
        <EmptyState icon={Store} title={t("marketplace.noListings")} description={t("marketplace.noListingsHint")} dataTestId="mp-empty"
          action={user ? <Link to={`/marketplace/new${type === "latest" ? "" : `?type=${type}`}`} className="vehiq-btn-primary inline-flex items-center gap-2"><Plus size={14} /> {t("marketplace.create")}</Link>
            : <Link to={`/register?next=${encodeURIComponent("/marketplace/new")}`} className="vehiq-btn-primary inline-flex items-center gap-2"><Plus size={14} /> {t("pubmp.listYours")}</Link>} />
      ) : (
        <>
          <div className="text-xs text-vehiq-muted" data-testid="mp-found">{t("marketplace.found", { count: data.total })}</div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5" data-testid="mp-grid">
            {data.items.map((l, i) => <ListingCard key={l.id} l={l} eager={i < 4} />)}
          </div>
          {data.items.length < data.total && (
            <div className="flex justify-center pb-6">
              <button type="button" onClick={loadMore} disabled={loadingMore} className="vehiq-btn-secondary inline-flex items-center gap-2" data-testid="mp-load-more">
                {loadingMore ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} {t("common.loadMore")}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
