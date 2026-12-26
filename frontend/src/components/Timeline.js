import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Wrench, Cog, ShieldCheck, Disc, Circle, ClipboardList, Battery, Package, KeyRound, Flag, Hammer } from "lucide-react";
import { WorkshopStamp } from "@/components/WorkshopStamp";
import { RichText } from "@/components/RichText";
import { serviceTypeLabel, normalizeServiceType, groupOfType, TYPE_GROUPS, editedLabel } from "@/lib/labels";
import { fmtDistance, fmtMoney, fmtDate } from "@/lib/units";
import { PurchaseTotal } from "@/components/PurchaseTotal";

const ICONS = {
  oil_change: Wrench, timing_belt: Cog, brake_pads: Disc, brake_discs: Disc, tires: Circle, inspection: ClipboardList,
  insurance: ShieldCheck, battery: Battery, suspension: Cog, repair: Hammer, modification: Package, purchase: KeyRound, sale: Flag,
};
export const FILTERS = ["all", ...Object.keys(TYPE_GROUPS)];

// Build one list: purchase (start) + entries + sale (end). Costs only when showCosts.
export function buildTimeline(events, milestones) {
  let out = (events || []).map((e) => ({ ...e, type: normalizeServiceType(e.type) }));
  if (milestones?.purchase) {
    // Paczka 16 B4: purchase & paperwork costs are grouped under "Car purchased".
    const children = out.filter((e) => TYPE_GROUPS.purchase.includes(e.type));
    out = out.filter((e) => !TYPE_GROUPS.purchase.includes(e.type));
    out.push({ id: "purchase", type: "purchase", milestone: true, children, ...milestones.purchase });
  }
  if (milestones?.sale) out.push({ id: "sale", type: "sale", milestone: true, ...milestones.sale });
  const rank = (e) => (e.type === "sale" ? 2 : e.type === "purchase" ? 0 : 1);
  return out.sort((a, b) => (b.date || "").localeCompare(a.date || "") || rank(b) - rank(a));
}

export function TimelineSummary({ items, lang, units }) {
  const { t } = useTranslation();
  const entries = items.filter((e) => !e.milestone);
  // Paczka 24A 3d: "since" = the oldest history entry (entries are newest-first), purchase date only without entries.
  const since = entries.reduce((m, e) => (e.date && (!m || e.date < m) ? e.date : m), null) || items.find((e) => e.type === "purchase")?.date;
  const last = entries[0];
  const shop = entries.filter((e) => e.business_name && e.business_verified).length;
  return (
    <div className="text-xs text-vehiq-muted flex flex-wrap gap-x-2 gap-y-1" data-testid="timeline-summary">
      <span>{t("timeline.entries", { count: entries.length })}</span>
      {since && <span>· {t("timeline.since", { year: String(since).slice(0, 4) })}</span>}
      {last && <span>· {t("timeline.lastService", { date: fmtDate(last.date, lang), mileage: last.mileage != null ? `, ${fmtDistance(last.mileage, units, lang)}` : "" })}</span>}
      <span>· {t("timeline.workshopEntries", { count: shop })}</span>
    </div>
  );
}

export function TimelineFilter({ value, onChange }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 pb-1" data-testid="timeline-filter">
      {FILTERS.map((f) => (
        <button key={f} type="button" onClick={() => onChange(f)} data-testid={`timeline-filter-${f}`}
          className={`shrink-0 px-3 h-9 rounded-full text-xs border transition-colors ${value === f ? "bg-vehiq-gold text-vehiq-bg border-vehiq-gold" : "border-vehiq-border text-vehiq-text hover:border-vehiq-gold"}`}>
          {t(`timeline.filters.${f}`)}
        </button>
      ))}
    </div>
  );
}

function TimelineItem({ ev, lang, units, showCosts, showWorkshop, ownerTotals, renderExtra }) {
  const { t } = useTranslation();
  const Icon = ICONS[ev.type] || Wrench;
  const title = ev.milestone ? t(`timeline.${ev.type}`) : (ev.title || serviceTypeLabel(ev.type, lang));
  const cost = showCosts && (ev.milestone ? ev.price : ev.cost);
  return (
    <li className="relative pl-12" data-testid={`timeline-item-${ev.type}`}>
      <span className={`absolute left-0 top-0 w-9 h-9 rounded-full border flex items-center justify-center ${ev.milestone ? "bg-vehiq-gold text-vehiq-bg border-vehiq-gold" : "bg-vehiq-bg border-vehiq-border text-vehiq-gold"}`}><Icon size={16} /></span>
      <div className="vehiq-card p-3 min-w-0">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <h4 className="text-sm font-medium text-vehiq-text break-words">{title}</h4>
          <span className="text-[11px] text-vehiq-muted" data-testid="timeline-item-meta">{fmtDate(ev.date, lang)}{ev.mileage != null ? ` · ${fmtDistance(ev.mileage, units, lang)}` : ""}</span>
        </div>
        <RichText text={ev.notes ?? ev.description} className="text-xs text-vehiq-muted mt-1 leading-relaxed break-words" />
        {showWorkshop && ev.workshop && !(ev.business_name && ev.business_verified) && <div className="text-xs text-vehiq-muted mt-1" data-testid="timeline-item-workshop">{ev.workshop}</div>}
        {ev.attachments?.length > 0 && (
          <div className="flex gap-2 mt-2 flex-wrap">{ev.attachments.map((u) => <img key={u} src={u} alt="" loading="lazy" className="w-14 h-14 object-cover rounded border border-vehiq-border" />)}</div>
        )}
        <div className="flex items-center gap-2 flex-wrap">
          {cost ? <span className="text-xs text-vehiq-gold mt-1" data-testid="timeline-item-cost">{fmtMoney(cost, ev.currency, lang)}</span> : null}
          {ev.business_name && ev.business_verified && <WorkshopStamp name={ev.business_name} slug={ev.business_slug} />}
        </div>
        {ev.children?.length > 0 && (
          <ul className="mt-2 space-y-1 border-t border-vehiq-border pt-2" data-testid="timeline-purchase-costs">
            {ev.children.map((c) => (
              <li key={c.id} className="flex items-baseline justify-between gap-2 text-xs" data-testid={`timeline-purchase-cost-${c.type}`}>
                <span className="text-vehiq-text">{c.title || serviceTypeLabel(c.type, lang)} <span className="text-vehiq-muted">· {fmtDate(c.date, lang)}</span></span>
                {showCosts && c.cost ? <span className="text-vehiq-gold">{fmtMoney(c.cost, c.currency, lang)}</span> : null}
              </li>
            ))}
          </ul>
        )}
        {ownerTotals && ev.type === "purchase" && ev.milestone && (
          <PurchaseTotal price={ev.price} currency={ev.currency} items={(ev.children || []).map((c) => ({ type: c.type, cost: c.cost, currency: c.currency }))} lang={lang} testId="timeline-purchase-total" />
        )}
        {ev.edited_at && <div className="text-[10px] text-vehiq-muted mt-1" data-testid="timeline-item-edited">{editedLabel(ev.edited_at, lang)}</div>}
        {renderExtra && renderExtra(ev)}
      </div>
    </li>
  );
}

export function Timeline({ events, milestones, units, showCosts = false, showWorkshop = false, ownerTotals = false, renderExtra, emptyText }) {
  const { i18n } = useTranslation();
  const lang = i18n.language?.startsWith("en") ? "en" : "pl";
  const [filter, setFilter] = useState("all");
  const items = useMemo(() => buildTimeline(events, milestones), [events, milestones]);
  const visible = filter === "all" ? items
    : filter === "purchase" ? items.filter((e) => e.type === "purchase" || groupOfType(e.type) === "purchase")
    : items.filter((e) => !e.milestone && groupOfType(e.type) === filter);
  const years = [];
  visible.forEach((e) => {
    const y = String(e.date || "").slice(0, 4) || "—";
    if (!years.length || years[years.length - 1].year !== y) years.push({ year: y, items: [] });
    years[years.length - 1].items.push(e);
  });
  return (
    <div className="space-y-4" data-testid="timeline">
      <TimelineSummary items={items} lang={lang} units={units} />
      <TimelineFilter value={filter} onChange={setFilter} />
      {visible.length === 0 ? (
        <div className="text-sm text-vehiq-muted py-8 text-center border border-dashed border-vehiq-border rounded-lg" data-testid="history-empty">{emptyText}</div>
      ) : years.map((g) => (
        <section key={g.year} data-testid={`timeline-year-${g.year}`}>
          <div className="vehiq-overline mb-2">{g.year}</div>
          <ol className="space-y-3 border-l border-vehiq-border ml-[18px] pl-0 [&>li]:-ml-[18px]">
            {g.items.map((ev) => <TimelineItem key={ev.id} ev={ev} lang={lang} units={units} showCosts={showCosts} showWorkshop={showWorkshop} ownerTotals={ownerTotals} renderExtra={renderExtra} />)}
          </ol>
        </section>
      ))}
    </div>
  );
}
