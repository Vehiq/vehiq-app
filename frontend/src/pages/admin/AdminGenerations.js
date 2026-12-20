import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import adminApi from "@/lib/adminApi";
import { ALL_MAKES } from "@/lib/catalog";

// Paczka 17A B4: admin adds / corrects a model's generations (name + years). Same code = correction.
const EMPTY = { code: "", year_from: "", year_to: "" };

export default function AdminGenerations() {
  const { t } = useTranslation();
  const [make, setMake] = useState("Audi");
  const [model, setModel] = useState("");
  const [items, setItems] = useState(null);
  const [row, setRow] = useState(EMPTY);
  const load = async () => {
    if (!model.trim()) return;
    const r = await adminApi.get("/marketplace/generations", { params: { make, model } });
    setItems(r.data.items);
  };
  const save = async (g, disabled = false) => {
    try {
      const r = await adminApi.post("/marketplace/admin/generations", {
        make, model, code: g.code, year_from: Number(g.year_from), year_to: g.year_to ? Number(g.year_to) : null, disabled,
      });
      setItems(r.data.items); setRow(EMPTY); toast.success(t("common.saved"));
    } catch { toast.error(t("common.error")); }
  };
  const inp = "bg-[#0B1220] border border-[#1E2A42] rounded px-2 py-1 text-sm";
  return (
    <section className="space-y-3 border border-[#1E2A42] rounded p-4" data-testid="admin-generations">
      <h2 className="text-lg font-semibold">{t("admGen.title")}</h2>
      <div className="flex flex-wrap gap-2 items-center">
        <select value={make} onChange={(e) => { setMake(e.target.value); setItems(null); }} className={inp} data-testid="admin-gen-make">
          {ALL_MAKES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <input value={model} onChange={(e) => setModel(e.target.value)} placeholder={t("vehicle.model")} className={inp} data-testid="admin-gen-model" />
        <button type="button" onClick={load} className="px-3 py-1 text-xs rounded bg-[#2B7FE8] text-white" data-testid="admin-gen-load">{t("admGen.load")}</button>
      </div>
      {items && (
        <div className="space-y-2" data-testid="admin-gen-list">
          {items.length === 0 && <div className="text-xs text-[#9CA1C2]">{t("admGen.none")}</div>}
          {items.map((g) => <GenRow key={g.code} g={g} onSave={save} inp={inp} t={t} />)}
          <div className="flex flex-wrap gap-2 items-center pt-2 border-t border-[#1E2A42]">
            <input value={row.code} onChange={(e) => setRow({ ...row, code: e.target.value })} placeholder={t("admGen.code")} className={`${inp} w-28`} data-testid="admin-gen-new-code" />
            <input type="number" value={row.year_from} onChange={(e) => setRow({ ...row, year_from: e.target.value })} placeholder={t("mp.yearFrom")} className={`${inp} w-24`} data-testid="admin-gen-new-from" />
            <input type="number" value={row.year_to} onChange={(e) => setRow({ ...row, year_to: e.target.value })} placeholder={t("mp.yearTo")} className={`${inp} w-24`} data-testid="admin-gen-new-to" />
            <button type="button" disabled={!row.code || !row.year_from} onClick={() => save(row)} className="px-3 py-1 text-xs rounded bg-[#2B7FE8] text-white disabled:opacity-40" data-testid="admin-gen-add">{t("admGen.add")}</button>
          </div>
        </div>
      )}
    </section>
  );
}

function GenRow({ g, onSave, inp, t }) {
  const [v, setV] = useState({ code: g.code, year_from: g.year_from, year_to: g.year_to || "" });
  return (
    <div className="flex flex-wrap gap-2 items-center" data-testid={`admin-gen-row-${g.code}`}>
      <span className="w-28 text-sm font-medium">{g.code}</span>
      <input type="number" value={v.year_from} onChange={(e) => setV({ ...v, year_from: e.target.value })} className={`${inp} w-24`} />
      <input type="number" value={v.year_to} onChange={(e) => setV({ ...v, year_to: e.target.value })} placeholder="—" className={`${inp} w-24`} />
      <button type="button" onClick={() => onSave(v)} className="px-2 py-1 text-xs rounded bg-[#162035]" data-testid={`admin-gen-save-${g.code}`}>{t("common.save")}</button>
      <button type="button" onClick={() => onSave(v, true)} className="px-2 py-1 text-xs rounded text-red-400" data-testid={`admin-gen-hide-${g.code}`}>{t("admGen.hide")}</button>
    </div>
  );
}
