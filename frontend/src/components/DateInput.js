import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays } from "lucide-react";

// Paczka 16 B2: date field shown in the UI language (PL 29.11.2026, EN 29/11/2026) instead of the browser's
// locale. Value in/out stays ISO "YYYY-MM-DD". The calendar icon opens the native picker (hidden input).
const sepFor = (lang) => (lang === "en" ? "/" : ".");
export const isoToLocal = (iso, lang) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? [m[3], m[2], m[1]].join(sepFor(lang)) : "";
};
export const localToIso = (txt) => {
  const m = /^(\d{1,2})[./\-\s](\d{1,2})[./\-\s](\d{4})$/.exec((txt || "").trim());
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

export function DateInput({ value, onChange, className = "vehiq-input", min, max, required, testId, ...rest }) {
  const { i18n } = useTranslation();
  const lang = (i18n.language || "pl").startsWith("en") ? "en" : "pl";
  const [txt, setTxt] = useState(isoToLocal(value, lang));
  useEffect(() => { setTxt(isoToLocal(value, lang)); }, [value, lang]);
  const placeholder = lang === "en" ? "DD/MM/YYYY" : "DD.MM.RRRR";
  const commit = (s) => {
    if (!s.trim()) { onChange(""); return; }
    const iso = localToIso(s);
    if (iso) onChange(iso); else setTxt(isoToLocal(value, lang));
  };
  const onType = (e) => {
    const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
    const sep = sepFor(lang);
    const s = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean).join(sep);
    setTxt(s);
    if (digits.length === 8) { const iso = localToIso(s); if (iso) onChange(iso); }
  };
  return (
    <div className="relative">
      <input type="text" inputMode="numeric" autoComplete="off" value={txt} placeholder={placeholder} required={required}
        onChange={onType} onBlur={(e) => commit(e.target.value)} className={`${className} pr-9`} data-testid={testId} {...rest} />
      <span className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 text-vehiq-muted">
        <CalendarDays size={16} className="pointer-events-none absolute inset-0 m-auto" />
        <input type="date" tabIndex={-1} aria-hidden="true" value={value || ""} min={min} max={max}
          onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* not allowed */ } }}
          onChange={(e) => onChange(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer w-6 h-6"
          data-testid={testId ? `${testId}-picker` : undefined} />
      </span>
    </div>
  );
}

export default DateInput;
