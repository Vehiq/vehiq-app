import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "@/lib/api";
import { toast } from "sonner";
import { Pencil, Check } from "lucide-react";
import { useUnits, KM_PER_MILE } from "@/lib/units";
import { CurrencySelect } from "@/components/MoneyInput";
import { PurchaseTotal } from "@/components/PurchaseTotal";

// P&L tab: sums only within one currency (no FX); other currencies shown as separate totals.
const CAT_COLORS = { purchase: "bg-vehiq-gold", purchase_formalities: "bg-orange-500", service_repairs: "bg-blue-500", fuel: "bg-amber-500", insurance: "bg-purple-500", inspection: "bg-emerald-500", other: "bg-vehiq-muted" };

function InlineEditMoney({ label, value, currency, onSave, testId }) {
  const U = useUnits();
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value ?? "");
  const [cur, setCur] = useState(currency || U.currency);
  useEffect(() => { setV(value ?? ""); setCur(currency || U.currency); }, [value, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-xs text-vehiq-muted">{label}:</span>
      {editing ? (
        <>
          <input type="number" min={0} step="0.01" value={v} onChange={(e) => setV(e.target.value)} className="vehiq-input text-xs px-2 py-1 w-32" data-testid={`${testId}-input`} autoFocus />
          <CurrencySelect value={cur} onChange={setCur} testId={`${testId}-currency`} className="text-xs" />
          <button type="button" onClick={async () => { await onSave(v === "" ? null : Number(v), cur); setEditing(false); }} className="text-vehiq-gold hover:text-vehiq-text min-w-[32px] min-h-[32px]" data-testid={`${testId}-save`}><Check size={14} /></button>
        </>
      ) : (
        <>
          <span className="text-sm text-vehiq-text font-medium" data-testid={testId}>{value ? U.money(value, currency) : "—"}</span>
          <button type="button" onClick={() => setEditing(true)} className="text-vehiq-muted hover:text-vehiq-gold min-w-[32px] min-h-[32px]" data-testid={`${testId}-edit`}><Pencil size={12} /></button>
        </>
      )}
    </div>
  );
}

const Kpi = ({ label, value, sub, testId }) => (
  <div className="rounded-lg border border-vehiq-border bg-vehiq-card p-4" data-testid={testId}>
    <div className="text-[10px] uppercase tracking-widest text-vehiq-muted mb-1">{label}</div>
    <div className="text-2xl font-semibold text-vehiq-text">{value}</div>
    {sub && <div className="text-[10px] text-vehiq-muted mt-1">{sub}</div>}
  </div>
);

export default function PLTab({ vehicle }) {
  const { t } = useTranslation();
  const U = useUnits(vehicle);
  const [pl, setPl] = useState(null);
  const load = () => api.get(`/vehicles/${vehicle.id}/pl`).then((r) => setPl(r.data)).catch(() => setPl(null));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [vehicle.id]);
  const patch = async (field, val, cur) => {
    try { await api.put(`/vehicles/${vehicle.id}`, { [field]: val, [`${field}_currency`]: cur }); toast.success(t("common.success")); load(); }
    catch { toast.error(t("common.error")); }
  };
  if (!pl) return <div className="text-vehiq-muted text-sm py-8 text-center">…</div>;
  const cur = pl.currency;
  const others = Object.entries(pl.totals_by_currency || {}).filter(([c]) => c !== cur);
  const maxMonthly = Math.max(1, ...pl.monthly_series.map((m) => m.amount));
  const perUnit = pl.cost_per_km ? (U.units.distance === "mile" ? pl.cost_per_km * KM_PER_MILE : pl.cost_per_km) : null;
  return (
    <div className="space-y-6" data-testid="pl-tab">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Kpi testId="pl-total-cost" label={t("pl.totalCost")} value={U.money(pl.total_cost, cur, { dp: 0 })}
          sub={others.length ? `+ ${others.map(([c, v]) => U.money(v, c, { dp: 0 })).join(" + ")}` : null} />
        <Kpi testId="pl-cost-per-month" label={t("pl.perMonth")} value={U.money(pl.cost_per_month, cur, { dp: 0 })} sub={t("pl.months", { count: pl.ownership_months })} />
        <Kpi testId="pl-cost-per-km" label={t("pl.perUnit", { unit: U.unit })} value={perUnit ? U.money(perUnit, cur, { dp: 2 }) : "—"} sub={U.dist(pl.km_range)} />
      </div>
      {others.length > 0 && <div className="text-xs text-vehiq-muted" data-testid="pl-multi-currency">{t("pl.multiCurrency", { list: U.totals(pl.totals_by_currency) })}</div>}
      <section className="rounded-lg border border-vehiq-border bg-vehiq-card p-4 space-y-3" data-testid="pl-value-panel">
        <InlineEditMoney label={t("vehicle.purchasePrice")} value={pl.purchase_price} currency={pl.purchase_price_currency} onSave={(v, c) => patch("purchase_price", v, c)} testId="pl-purchase-price" />
        <PurchaseTotal price={pl.purchase_price} currency={pl.purchase_price_currency || cur} items={pl.purchase_items} lang={U.lang} testId="pl-purchase-total" />
        <InlineEditMoney label={t("pl.currentValue")} value={pl.current_value} currency={pl.current_value_currency} onSave={(v, c) => patch("current_value", v, c)} testId="pl-current-value" />
        {pl.net_result != null && (
          <div className="pt-2 border-t border-vehiq-border">
            <span className="text-xs text-vehiq-muted">{t("pl.net")}</span>
            <span className={`ml-2 text-sm font-semibold ${pl.net_result >= 0 ? "text-emerald-400" : "text-red-400"}`}>{U.money(pl.net_result, cur, { dp: 0 })}</span>
          </div>
        )}
      </section>
      {pl.breakdown.length > 0 && (
        <section className="rounded-lg border border-vehiq-border bg-vehiq-card p-4" data-testid="pl-breakdown">
          <h3 className="text-xs uppercase tracking-widest text-vehiq-muted mb-3">{t("pl.breakdown", { currency: cur })}</h3>
          <div className="space-y-2">
            {pl.breakdown.map((c) => (
              <div key={c.key} data-testid={`pl-breakdown-${c.key}`}>
                <div className="flex items-baseline justify-between text-xs mb-1">
                  <span className="text-vehiq-text">{t(`pl.cat.${c.key}`)}</span>
                  <span className="text-vehiq-muted"><span className="text-vehiq-text font-medium">{U.money(c.amount, cur, { dp: 0 })}</span><span className="ml-2">{c.pct}%</span></span>
                </div>
                <div className="h-2 rounded-full bg-vehiq-nav overflow-hidden"><div className={`h-full ${CAT_COLORS[c.key] || "bg-vehiq-muted"}`} style={{ width: `${c.pct}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      )}
      {pl.monthly_series.length > 0 && (
        <section className="rounded-lg border border-vehiq-border bg-vehiq-card p-4" data-testid="pl-monthly">
          <h3 className="text-xs uppercase tracking-widest text-vehiq-muted mb-3">{t("pl.monthly", { currency: cur })}</h3>
          <div className="flex items-end gap-1 h-32">
            {pl.monthly_series.map((m) => (
              <div key={m.month} className="flex-1 flex flex-col items-center gap-1" title={`${m.month}: ${U.money(m.amount, cur, { dp: 0 })}`}>
                <div className="w-full bg-vehiq-gold/70 rounded-t" style={{ height: `${(m.amount / maxMonthly) * 100}%` }} />
                <span className="text-[9px] text-vehiq-muted">{m.month.slice(5)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {pl.total_cost === 0 && !others.length && <div className="text-sm text-vehiq-muted py-6 text-center border border-dashed border-vehiq-border rounded-lg" data-testid="pl-empty">{t("pl.empty")}</div>}
    </div>
  );
}
