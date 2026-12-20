import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "@/lib/api";

// Paczka 17A B4: generations of make + model from the dictionary ([] = model not in the dictionary).
export function useGenerations(make, model) {
  const [gens, setGens] = useState([]);
  useEffect(() => {
    const m = (model || "").trim();
    if (!make || !m || m === "other") { setGens([]); return undefined; }
    const id = setTimeout(() => {
      api.get("/marketplace/generations", { params: { make, model: m } }).then((r) => setGens(r.data.items || [])).catch(() => setGens([]));
    }, 300);
    return () => clearTimeout(id);
  }, [make, model]);
  return gens;
}

export const genSpan = (gens, codes) => {
  const chosen = gens.filter((g) => (codes || []).includes(g.code));
  if (!chosen.length) return null;
  const now = new Date().getFullYear();
  return [Math.min(...chosen.map((g) => g.year_from)), Math.max(...chosen.map((g) => g.year_to || now))];
};

// Multi-select chips; several generations when the part fits more than one.
export function GenerationPicker({ gens, value, onChange, testId }) {
  const { t } = useTranslation();
  if (!gens.length) return null;
  const sel = value || [];
  return (
    <div className="space-y-1" data-testid={testId}>
      <span className="text-[10px] uppercase tracking-widest text-vehiq-muted">{t("mp.generation")}</span>
      <div className="flex flex-wrap gap-1.5">
        {gens.map((g) => {
          const on = sel.includes(g.code);
          return (
            <button key={g.code} type="button" onClick={() => onChange(on ? sel.filter((c) => c !== g.code) : [...sel, g.code])}
              className={`px-2.5 py-1 rounded-full text-xs border min-h-[32px] ${on ? "border-vehiq-gold text-vehiq-gold bg-vehiq-gold-dim" : "border-vehiq-border text-vehiq-muted"}`}
              data-testid={`${testId}-${g.code}`}>{g.label}</button>
          );
        })}
      </div>
    </div>
  );
}
