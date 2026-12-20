import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";
import { GenerationPicker, useGenerations, genSpan } from "@/components/listing/GenerationPicker";
import { ALL_MAKES, FUEL_OPTIONS, TRANSMISSIONS, BODY_TYPES, PART_CATEGORIES, WORKING_PARTS, DOCUMENTS, normModel } from "@/lib/catalog";

// Paczka 14 B7b: type-specific fields for vehicle / part / for_parts / project listings.
const Field = ({ label, children }) => <label className="block min-w-0"><span className="vehiq-overline mb-2 block">{label}</span>{children}</label>;
const Sel = ({ value, onChange, opts, testId, t }) => (
  <select value={value || ""} onChange={(e) => onChange(e.target.value)} className="vehiq-input w-full" data-testid={testId}>
    <option value="">—</option>{opts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
  </select>
);

const EMPTY_FIT = { make: "", model: "", year_from: "", year_to: "", other_model: false, generations: [] };

// Paczka 17A B4: after make + model, pick generation(s) from the dictionary; years fill from them and may only narrow inside.
function FitRow({ f, i, upd, remove, makes }) {
  const { t } = useTranslation();
  const gens = useGenerations(f.make, f.other_model ? "" : f.model);
  const span = genSpan(gens, f.generations);
  const pickGens = (codes) => {
    const sp = genSpan(gens, codes);
    upd(i, { generations: codes, year_from: sp ? sp[0] : "", year_to: sp ? sp[1] : "" });
  };
  const clampYear = (k, v) => {
    if (!span || v === "") return upd(i, { [k]: v });
    const n = Math.min(span[1], Math.max(span[0], Number(v)));
    upd(i, { [k]: n });
  };
  return (
    <div className="space-y-2 pb-2 border-b border-vehiq-border/50 last:border-0">
      <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_90px_90px_1fr_auto] gap-2 items-center">
        <select value={f.make} onChange={(e) => upd(i, { make: e.target.value, generations: [] })} className="vehiq-input" data-testid={`part-fit-make-${i}`}>
          <option value="">{t("vehicle.make")}</option>{makes.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <input value={f.other_model ? "" : f.model} disabled={f.other_model} onChange={(e) => upd(i, { model: e.target.value, generations: [] })} onBlur={(e) => upd(i, { model: normModel(e.target.value) })} placeholder={t("vehicle.model")} className="vehiq-input" data-testid={`part-fit-model-${i}`} />
        <input type="number" value={f.year_from || ""} min={span?.[0]} max={span?.[1]} onChange={(e) => upd(i, { year_from: e.target.value })} onBlur={(e) => clampYear("year_from", e.target.value)} placeholder={t("mp.yearFrom")} className="vehiq-input" data-testid={`part-fit-from-${i}`} />
        <input type="number" value={f.year_to || ""} min={span?.[0]} max={span?.[1]} onChange={(e) => upd(i, { year_to: e.target.value })} onBlur={(e) => clampYear("year_to", e.target.value)} placeholder={t("mp.yearTo")} className="vehiq-input" data-testid={`part-fit-to-${i}`} />
        <input value={f.engine || ""} maxLength={30} onChange={(e) => upd(i, { engine: e.target.value })} placeholder={t("mp.enginePh")} className="vehiq-input col-span-2 sm:col-span-1" data-testid={`part-fit-engine-${i}`} />
        <div className="flex items-center gap-2 col-span-2 sm:col-span-1">
          <label className="text-xs text-vehiq-muted inline-flex items-center gap-1"><input type="checkbox" checked={!!f.other_model} onChange={(e) => upd(i, { other_model: e.target.checked, model: e.target.checked ? "other" : "", generations: [] })} className="accent-vehiq-gold" data-testid={`part-fit-other-${i}`} />{t("mp.otherModel")}</label>
          {remove && <button type="button" onClick={remove} className="text-vehiq-muted hover:text-red-400 w-9 h-9 inline-flex items-center justify-center" aria-label={t("common.delete")}><X size={14} /></button>}
        </div>
      </div>
      <GenerationPicker gens={gens} value={f.generations} onChange={pickGens} testId={`part-fit-gen-${i}`} />
    </div>
  );
}

function FitsEditor({ fits, onChange }) {
  const { t } = useTranslation();
  const list = fits?.length ? fits : [EMPTY_FIT];
  const upd = (i, patch) => onChange(list.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  return (
    <div className="space-y-2" data-testid="part-fits">
      <span className="vehiq-overline block">{t("mp.fitsTo")}</span>
      {list.map((f, i) => <FitRow key={i} f={f} i={i} upd={upd} makes={ALL_MAKES} remove={list.length > 1 ? () => onChange(list.filter((_, j) => j !== i)) : null} />)}
      {list.length < 10 && <button type="button" onClick={() => onChange([...list, EMPTY_FIT])} className="text-xs text-vehiq-gold inline-flex items-center gap-1" data-testid="part-fit-add"><Plus size={12} /> {t("mp.addFit")}</button>}
    </div>
  );
}

const CONDS = ["new", "used", "refurbished"];
const CONDS_I18N = { new: "lst.condNew", used: "lst.condUsed", refurbished: "lst.condRefurb" };

// Paczka 16 B7 / 17A B4: "[Make] – [Model] [generation] ([years]) – [engine] – [Category]: [part name] – [condition]";
// without a generation "[Model] – [years]"; empty parts skipped; several fits → first + " and more".
export function partTitle(part, t) {
  const fits = (part?.fits || []).filter((f) => f.make);
  const f = fits[0] || {};
  const years = f.year_from || f.year_to ? [f.year_from, f.year_to].filter(Boolean).join("–") : "";
  const cat = part?.category14 ? t(`mp.partCat.${part.category14}`) : "";
  const name = (part?.name || "").trim();
  const catName = cat && name ? `${cat}: ${name}` : cat || name;
  const cond = part?.part_condition ? t(CONDS_I18N[part.part_condition]).toLowerCase() : "";
  const model = f.other_model ? "" : f.model;
  const gen = (f.generations || []).join("/");
  const modelPart = gen ? [`${model} ${gen}`.trim() + (years ? ` (${years})` : "")] : [model, years];
  const core = [f.make, ...modelPart, (f.engine || "").trim(), catName].filter(Boolean);
  const head = core.length ? [...core, cond].filter(Boolean).join(" – ") : "";
  return head ? `${head}${fits.length > 1 ? ` ${t("mp.andMore")}` : ""}`.slice(0, 140) : "";
}

export default function ListingTypeFields({ form, setForm }) {
  const { t } = useTranslation();
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setPart = (k, v) => setForm((f) => ({ ...f, part: { ...(f.part || {}), [k]: v } }));
  const opts = (arr, ns) => arr.map((v) => ({ v, l: t(`${ns}.${v}`) }));
  const auto = form.type === "parts" ? partTitle(form.part, t) : "";
  useEffect(() => {
    if (form.type === "parts" && !form.title_manual && auto && auto !== form.title) setForm((f) => ({ ...f, title: auto }));
  }, [auto, form.type, form.title_manual]); // eslint-disable-line react-hooks/exhaustive-deps
  if (form.type === "car") return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" data-testid="listing-fields-vehicle">
      <Field label={t("vehicle.fuel")}><Sel value={form.fuel} onChange={(v) => set("fuel", v)} opts={opts(FUEL_OPTIONS, "vehicle.fuels")} testId="listing-fuel" t={t} /></Field>
      <Field label={t("mp.transmission")}><Sel value={form.transmission} onChange={(v) => set("transmission", v)} opts={opts(TRANSMISSIONS, "mp.transmissions")} testId="listing-transmission" t={t} /></Field>
      <Field label={t("mp.bodyType")}><Sel value={form.body_type} onChange={(v) => set("body_type", v)} opts={opts(BODY_TYPES, "mp.bodies")} testId="listing-body" t={t} /></Field>
      <Field label={t("mp.power")}><input type="number" min={0} value={form.power_hp || ""} onChange={(e) => set("power_hp", e.target.value)} className="vehiq-input w-full" data-testid="listing-power" /></Field>
    </div>
  );
  if (form.type === "parts") return (
    <div className="space-y-4" data-testid="listing-fields-part">
      <div className="vehiq-card p-3 border-l-2 border-l-vehiq-gold" data-testid="listing-title-preview">
        <span className="vehiq-overline block mb-1">{t("mp.titlePreview")}</span>
        <span className="text-sm text-vehiq-text break-words">{(form.title_manual ? form.title : auto) || "—"}</span>
      </div>
      <FitsEditor fits={form.part?.fits} onChange={(v) => setPart("fits", v)} />
      <Field label={t("mp.partCategory")}><Sel value={form.part?.category14} onChange={(v) => setPart("category14", v)} opts={opts(PART_CATEGORIES, "mp.partCat")} testId="listing-part-category" t={t} /></Field>
      <Field label={t("mp.partName")}>
        <input value={form.part?.name || ""} maxLength={80} onChange={(e) => setPart("name", e.target.value)} className="vehiq-input w-full" data-testid="listing-part-name" />
        <span className="text-xs text-vehiq-muted mt-1 block">{t("mp.partNameHint")}</span>
      </Field>
      <Field label={t("lst.condition")}><Sel value={form.part?.part_condition} onChange={(v) => setPart("part_condition", v)} opts={CONDS.map((c) => ({ v: c, l: t(CONDS_I18N[c]) }))} testId="listing-part-condition" t={t} /></Field>
    </div>
  );
  if (form.type === "full_parts") return (
    <div className="space-y-4" data-testid="listing-fields-for-parts">
      <Field label={t("vehicle.engine")}><input value={form.engine || ""} onChange={(e) => set("engine", e.target.value)} className="vehiq-input w-full" data-testid="listing-engine" /></Field>
      <div><span className="vehiq-overline mb-2 block">{t("mp.working")}</span>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{WORKING_PARTS.map((w) => (
          <label key={w} className="inline-flex items-center gap-2 text-sm text-vehiq-text min-h-[44px]"><input type="checkbox" className="accent-vehiq-gold w-4 h-4" checked={(form.working || []).includes(w)}
            onChange={(e) => set("working", e.target.checked ? [...(form.working || []), w] : (form.working || []).filter((x) => x !== w))} data-testid={`listing-working-${w}`} />{t(`mp.workingParts.${w}`)}</label>))}</div>
      </div>
      <label className="inline-flex items-center gap-2 text-sm text-vehiq-text"><input type="checkbox" className="accent-vehiq-gold w-4 h-4" checked={!!form.parts_separately} onChange={(e) => set("parts_separately", e.target.checked)} data-testid="listing-parts-separately" />{t("mp.partsSeparately")}</label>
    </div>
  );
  if (form.type === "project") return (
    <div className="space-y-4" data-testid="listing-fields-project">
      <Field label={`${t("mp.stage")}: ${form.stage ?? 50}%`}><input type="range" min={0} max={100} step={25} value={form.stage ?? 50} onChange={(e) => set("stage", Number(e.target.value))} className="w-full accent-vehiq-gold" data-testid="listing-stage" /></Field>
      <Field label={t("mp.doneText")}><textarea rows={3} value={form.done_text || ""} onChange={(e) => set("done_text", e.target.value)} className="vehiq-input w-full" data-testid="listing-done-text" /></Field>
      <Field label={t("mp.todoText")}><textarea rows={3} value={form.todo_text || ""} onChange={(e) => set("todo_text", e.target.value)} className="vehiq-input w-full" data-testid="listing-todo-text" /></Field>
      <Field label={t("mp.documents")}><Sel value={form.documents} onChange={(v) => set("documents", v)} opts={opts(DOCUMENTS, "mp.docs")} testId="listing-documents" t={t} /></Field>
    </div>
  );
  return null;
}
