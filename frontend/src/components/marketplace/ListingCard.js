import { userCountry, countryFlag } from "@/lib/catalog";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import LazyImage from "@/components/LazyImage";
import { photoThumb, resolveCover } from "@/lib/photos";
import { useUnits } from "@/lib/units";

const canon = (t) => ({ car: "vehicle", parts: "part", full_parts: "for_parts" }[t] || t);

function KeyFacts({ l }) {
  const { t } = useTranslation();
  const U = useUnits();
  const type = canon(l.type);
  const fit = l.part?.fits?.[0];
  const facts = {
    vehicle: [l.year, l.mileage != null ? U.dual(l.mileage, l.mileage_unit) : null],
    part: [l.part?.part_condition ? t(`mp.partCondition.${l.part.part_condition}`) : null, fit ? `${t("mp.fits")}: ${fit.make} ${fit.model === "other" ? "" : fit.model}`.trim() : null],
    for_parts: [l.year, l.engine],
    project: [l.year, l.stage != null ? t("mp.stageValue", { pct: l.stage }) : null],
  }[type] || [l.year];
  return <div className="text-[11px] text-vehiq-muted line-clamp-1" data-testid="mp-card-facts">{facts.filter(Boolean).join(" · ") || "—"}</div>;
}

export function ListingCard({ l, eager }) {
  const { t } = useTranslation();
  const U = useUnits();
  return (
    <Link to={`/marketplace/${l.id}`} className="vehiq-card overflow-hidden hover:border-vehiq-gold transition-all hover:-translate-y-1 flex flex-col min-w-0" data-testid={`mp-card-${l.id}`}>
      <LazyImage src={resolveCover(l.cover_photo) || photoThumb(l.photos?.[0])} alt={l.title} className="aspect-[16/10] bg-vehiq-bg overflow-hidden" eager={eager}
        fallback={<div className="aspect-[16/10] bg-vehiq-bg flex items-center justify-center text-vehiq-muted text-[10px]">{t("marketplace.noPhoto")}</div>} />
      <div className="p-3 sm:p-4 flex-1 flex flex-col gap-1 min-w-0">
        <span className="self-start text-[9px] uppercase tracking-widest px-2 py-0.5 rounded bg-vehiq-gold-dim text-vehiq-gold" data-testid="mp-card-type">{t(`mp.types.${canon(l.type)}`, { defaultValue: t(`marketplace.types.${l.type}`, { defaultValue: l.type }) })}</span>
        <div className="vehiq-display text-base sm:text-lg text-vehiq-text leading-tight line-clamp-2">{l.title}</div>
        <div className="text-vehiq-gold font-medium text-sm sm:text-base" data-testid="mp-card-price">{U.money(l.price, l.currency, { dp: 0 })}</div>
        <KeyFacts l={l} />
        <div className="text-[10px] text-vehiq-muted inline-flex items-center gap-1 line-clamp-1" data-testid="mp-card-place">
          <MapPin size={10} /> {l.location || "—"}{l.country && l.country !== userCountry(U.lang) ? <span className="ml-1" title={t(`mp.countries.${l.country}`, { defaultValue: l.country })} data-testid={`listing-flag-${l.id}`}>{countryFlag(l.country)} {l.country}</span> : null}
        </div>
      </div>
    </Link>
  );
}
