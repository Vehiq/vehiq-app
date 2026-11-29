import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, ChevronRight, Trash2, ShoppingCart, Package } from "lucide-react";
import api from "@/lib/api";
import { toast } from "sonner";
import { useUnits } from "@/lib/units";
import DateInput from "@/components/DateInput";

// Paczka 14 B6: one to-do list. Tap the box to advance status; done tasks move to a collapsed section.
const TYPES = ["modification", "repair", "part"];
const NEXT = { todo: "done", done: "todo", to_buy: "bought", bought: "installed", installed: "to_buy" };
const isDone = (it) => it.status === "done" || it.status === "installed";

function StatusBox({ item, onTap }) {
  const { t } = useTranslation();
  const done = isDone(item);
  const Icon = done ? Check : item.status === "bought" ? Package : item.type === "part" ? ShoppingCart : null;
  return (
    <button type="button" onClick={onTap} aria-label={t(`project.status.${item.status}`)} data-testid={`project-task-toggle-${item.id}`}
      className={`shrink-0 w-11 h-11 rounded-lg border-2 flex items-center justify-center transition-colors ${done ? "bg-emerald-500 border-emerald-500 text-white" : item.status === "bought" ? "border-amber-400 text-amber-300" : "border-vehiq-border text-vehiq-muted hover:border-vehiq-gold"}`}>
      {Icon && <Icon size={18} />}
    </button>
  );
}

function TaskRow({ item, onTap, onDelete }) {
  const { t } = useTranslation();
  return (
    <li className="flex items-center gap-3 p-2 rounded-lg border border-vehiq-border bg-vehiq-card min-w-0" data-testid={`project-task-${item.id}`}>
      <StatusBox item={item} onTap={onTap} />
      <div className="flex-1 min-w-0">
        <div className={`text-sm break-words ${isDone(item) ? "line-through text-vehiq-muted" : "text-vehiq-text"}`}>{item.title}</div>
        <div className="text-[11px] text-vehiq-muted">{t(`project.types.${item.type}`)}{item.type === "part" ? ` · ${t(`project.status.${item.status}`)}` : ""}</div>
      </div>
      <button type="button" onClick={onDelete} className="shrink-0 w-11 h-11 inline-flex items-center justify-center text-vehiq-muted hover:text-red-400" data-testid={`project-task-delete-${item.id}`} aria-label={t("common.delete")}><Trash2 size={14} /></button>
    </li>
  );
}

function AddToHistoryModal({ task, vehicle, onClose }) {
  const { t } = useTranslation();
  const U = useUnits(vehicle);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [mileage, setMileage] = useState(vehicle.mileage_current ? U.fromKm(vehicle.mileage_current) : "");
  const [title, setTitle] = useState(task.title);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`/vehicles/${vehicle.id}/service`, {
        service_type: task.type === "repair" ? "repair" : "modification", title, date,
        mileage: mileage !== "" ? U.toKm(Number(mileage)) : null,
      });
      await api.put(`/vehicles/${vehicle.id}/project/items/${task.id}`, { history_entry_id: data.id });
      toast.success(t("timeline.added"));
      onClose();
    } catch (e) { toast.error(e?.response?.data?.detail || t("common.error")); } finally { setBusy(false); }
  };
  const skip = async () => {
    try { await api.put(`/vehicles/${vehicle.id}/project/items/${task.id}`, { history_skipped: true }); } catch { /* non-blocking */ }
    onClose();
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-4" data-testid="project-history-modal" onClick={skip}>
      <div className="vehiq-card w-full max-w-md p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="vehiq-display text-xl text-vehiq-text">{t("project.addToHistory")}</div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} className="vehiq-input w-full" data-testid="project-history-title" />
        <div className="grid grid-cols-2 gap-2">
          <DateInput value={date} onChange={setDate} className="vehiq-input" testId="project-history-date" />
          <input type="number" min={0} value={mileage} onChange={(e) => setMileage(e.target.value)} placeholder={t("timeline.mileagePh", { unit: U.unit })} className="vehiq-input" data-testid="project-history-mileage" />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={skip} className="vehiq-btn-secondary" data-testid="project-history-skip">{t("project.notNow")}</button>
          <button type="button" onClick={add} disabled={busy || !title.trim()} className="vehiq-btn-primary" data-testid="project-history-add">{t("common.add")}</button>
        </div>
      </div>
    </div>
  );
}

export default function ProjectTab({ vehicle }) {
  const { t } = useTranslation();
  const U = useUnits(vehicle);
  const [data, setData] = useState(null);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("modification");
  const [showDone, setShowDone] = useState(false);
  const [historyFor, setHistoryFor] = useState(null);
  const load = () => api.get(`/vehicles/${vehicle.id}/project`).then((r) => setData(r.data)).catch(() => setData({ items: [], progress: { done: 0, total: 0 }, budget: {} }));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [vehicle.id]);

  const add = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    try { await api.post(`/vehicles/${vehicle.id}/project/items`, { title: title.trim(), type }); setTitle(""); load(); }
    catch { toast.error(t("common.error")); }
  };
  const tap = async (it) => {
    const status = NEXT[it.status] || "todo";
    try {
      const { data: fresh } = await api.put(`/vehicles/${vehicle.id}/project/items/${it.id}`, { status });
      load();
      if (isDone(fresh) && !fresh.history_entry_id) setHistoryFor(fresh);
    } catch { toast.error(t("common.error")); }
  };
  const del = async (it) => {
    if (!window.confirm(t("project.deleteConfirm"))) return;
    try { await api.delete(`/vehicles/${vehicle.id}/project/items/${it.id}`); load(); } catch { toast.error(t("common.error")); }
  };
  if (!data) return <div className="text-sm text-vehiq-muted py-8 text-center">…</div>;
  const open = data.items.filter((i) => !isDone(i));
  const done = data.items.filter(isDone);
  const pct = data.progress.total ? Math.round((data.progress.done / data.progress.total) * 100) : 0;
  const b = data.budget || {};
  return (
    <div className="space-y-5 max-w-full overflow-x-hidden" data-testid="project-tab">
      <div className="space-y-2" data-testid="project-progress">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <span className="text-sm text-vehiq-text font-medium">{t("project.progress", { done: data.progress.done, total: data.progress.total })}</span>
          {b.visible && <span className="text-xs text-vehiq-muted" data-testid="project-budget">{t("project.budgetLine", { spent: U.money(b.spent, b.currency, { dp: 0 }), total: U.money(b.total, b.currency, { dp: 0 }) })}</span>}
        </div>
        <div className="h-2 rounded-full bg-vehiq-nav overflow-hidden"><div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} data-testid="project-progress-bar" /></div>
      </div>
      <form onSubmit={add} className="space-y-2" data-testid="project-add-form">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("project.addPh")} maxLength={200} className="vehiq-input w-full h-11" data-testid="project-add-input" />
        <div className="flex gap-2" role="radiogroup">
          {TYPES.map((k) => (
            <button key={k} type="button" onClick={() => setType(k)} data-testid={`project-type-${k}`} aria-pressed={type === k}
              className={`flex-1 h-11 rounded-lg text-xs border transition-colors ${type === k ? "bg-vehiq-gold text-vehiq-bg border-vehiq-gold" : "border-vehiq-border text-vehiq-text"}`}>{t(`project.types.${k}`)}</button>
          ))}
        </div>
      </form>
      {open.length === 0 && done.length === 0 && <div className="text-sm text-vehiq-muted py-6 text-center border border-dashed border-vehiq-border rounded-lg" data-testid="project-empty">{t("project.empty")}</div>}
      <ul className="space-y-2" data-testid="project-open-list">{open.map((it) => <TaskRow key={it.id} item={it} onTap={() => tap(it)} onDelete={() => del(it)} />)}</ul>
      {done.length > 0 && (
        <section data-testid="project-done-section">
          <button type="button" onClick={() => setShowDone((s) => !s)} className="inline-flex items-center gap-1 text-sm text-vehiq-muted h-11" data-testid="project-done-toggle">
            {showDone ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {t("project.doneSection", { count: done.length })}
          </button>
          {showDone && <ul className="space-y-2">{done.map((it) => <TaskRow key={it.id} item={it} onTap={() => tap(it)} onDelete={() => del(it)} />)}</ul>}
        </section>
      )}
      {historyFor && <AddToHistoryModal task={historyFor} vehicle={vehicle} onClose={() => { setHistoryFor(null); load(); }} />}
    </div>
  );
}
