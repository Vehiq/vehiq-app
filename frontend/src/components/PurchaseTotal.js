import { useTranslation } from "react-i18next";
import { fmtMoney, fmtMoneyTotals } from "@/lib/units";
import { serviceTypeLabel } from "@/lib/labels";

// Paczka 17A B1: purchase price + "purchase & paperwork" entries; one sum per currency, no FX. Owner-only.
const add = (acc, cur, v) => ({ ...acc, [cur]: (acc[cur] || 0) + Number(v || 0) });

export function purchaseSummary(price, currency, items) {
  const cur = currency || "PLN";
  const byType = {};
  let formal = {};
  for (const it of items || []) {
    if (!Number(it.cost)) continue;
    byType[it.type] = add(byType[it.type] || {}, it.currency || cur, it.cost);
    formal = add(formal, it.currency || cur, it.cost);
  }
  const total = Object.entries(formal).reduce((acc, [c, v]) => add(acc, c, v), price ? { [cur]: Number(price) } : {});
  const pct = price && formal[cur] ? Math.round((formal[cur] / Number(price)) * 1000) / 10 : null;
  return { total, formal, byType, pct, cur };
}

export function PurchaseTotal({ price, currency, items, lang, testId = "purchase-total" }) {
  const { t } = useTranslation();
  const s = purchaseSummary(price, currency, items);
  if (!Object.keys(s.total).length) return null;
  const pctStr = s.pct != null ? s.pct.toLocaleString(lang === "en" ? "en-GB" : "pl-PL") : null;
  return (
    <div className="mt-2 pt-2 border-t border-vehiq-border text-xs space-y-1" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <span className="text-vehiq-muted uppercase tracking-wider text-[10px]">{t("purchaseCost.total")}</span>
        <span className="text-vehiq-gold font-semibold text-sm" data-testid={`${testId}-value`}>{fmtMoneyTotals(s.total, lang, s.cur)}</span>
      </div>
      {price ? (
        <div className="flex justify-between gap-2"><span className="text-vehiq-text">{t("purchaseCost.price")}</span><span className="text-vehiq-muted">{fmtMoney(price, s.cur, lang, { dp: 0 })}</span></div>
      ) : null}
      {Object.entries(s.byType).map(([type, tot]) => (
        <div key={type} className="flex justify-between gap-2" data-testid={`${testId}-type-${type}`}>
          <span className="text-vehiq-text">{serviceTypeLabel(type, lang)}</span><span className="text-vehiq-muted">{fmtMoneyTotals(tot, lang, s.cur)}</span>
        </div>
      ))}
      {Object.keys(s.formal).length > 0 && (
        <div className="text-vehiq-muted pt-1" data-testid={`${testId}-formal`}>
          {pctStr != null
            ? t("purchaseCost.formalPct", { amount: fmtMoneyTotals(s.formal, lang, s.cur), pct: pctStr })
            : t("purchaseCost.formal", { amount: fmtMoneyTotals(s.formal, lang, s.cur) })}
        </div>
      )}
    </div>
  );
}
