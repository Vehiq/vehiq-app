import { CURRENCIES } from "@/lib/units";

// Amount + currency picker (PLN / GBP / EUR). Stored as-is, never converted.
export const CurrencySelect = ({ value, onChange, testId, className = "" }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} className={`vehiq-input w-[84px] shrink-0 ${className}`} data-testid={testId} aria-label="currency">
    {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
  </select>
);

export const MoneyInput = ({ amount, currency, onAmount, onCurrency, placeholder, testId, step = "0.01", className = "" }) => (
  <div className={`flex gap-2 ${className}`}>
    <input type="number" inputMode="decimal" step={step} min={0} placeholder={placeholder} value={amount ?? ""}
      onChange={(e) => onAmount(e.target.value)} className="vehiq-input flex-1 min-w-0" data-testid={testId} />
    <CurrencySelect value={currency} onChange={onCurrency} testId={testId ? `${testId}-currency` : undefined} />
  </div>
);
