import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CalendarClock, Trash2, Pencil, Check, X } from "lucide-react";
import DateInput from "@/components/DateInput";
import api from "@/lib/api";
import { useUnits } from "@/lib/units";
import { trackEvent } from "@/hooks/usePageTracking";

// UK (EN) gets British due-date types; PL keeps Polish ones. Keys are shared with the e-mail job.
const TYPES = { pl: ["przeglad", "OC", "AC", "olej", "opony", "timing_belt", "service", "other"],
  en: ["mot", "insurance", "road_tax", "service", "olej", "timing_belt", "opony", "other"] };

// Due dates stored in /api/reminders → the daily job e-mails once, 7 days (or less) before.
export default function VehicleTerms({ vehicleId, odometerUnit }) {
  const { t } = useTranslation();
  const U = useUnits({ odometer_unit: odometerUnit });
  const types = TYPES[U.lang];
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ type: types[0], due_date: "" });
  const load = () => api.get(`/reminders/by-vehicle/${vehicleId}`).then((r) => setItems(r.data || [])).catch(() => {});
  useEffect(() => { load(); }, [vehicleId]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async (e) => {
    e.preventDefault();
    if (!form.due_date) { toast.error(t("forms.required")); return; }
    try { await api.post("/reminders", { vehicle_id: vehicleId, ...form }); setForm({ ...form, due_date: "" }); load(); trackEvent("reminder_set", { type: form.type }); toast.success(t("common.saved", { defaultValue: "OK" })); }
    catch { toast.error(t("common.error")); }
  };
  // Paczka 16 A3: edit + delete (with confirmation); delete also cancels the reminder's e-mails.
  const [edit, setEdit] = useState(null); // { id, type, due_date }
  const del = async (id) => {
    if (!window.confirm(t("terms.deleteConfirm"))) return;
    try { await api.delete(`/reminders/${id}`); toast.success(t("terms.deleted")); load(); } catch { toast.error(t("common.error")); }
  };
  const save = async () => {
    if (!edit.due_date) { toast.error(t("forms.required")); return; }
    try { await api.put(`/reminders/${edit.id}`, { type: edit.type, due_date: edit.due_date }); setEdit(null); load(); toast.success(t("common.saved")); }
    catch { toast.error(t("common.error")); }
  };
  return (
    <div className="vehiq-card p-5" data-testid="vehicle-terms">
      <div className="vehiq-overline inline-flex items-center gap-2 mb-3"><CalendarClock size={14} className="text-vehiq-gold" /> {t("terms.title")}</div>
      {items.length === 0 && <div className="text-xs text-vehiq-muted mb-3" data-testid="terms-empty">{t("terms.empty")}</div>}
      <ul className="space-y-2 mb-3">
        {items.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm bg-vehiq-bg/50 border border-vehiq-border rounded p-2" data-testid={`term-${r.id}`}>
            {edit?.id === r.id ? (
              <>
                <select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })} className="vehiq-input text-xs flex-1 min-w-[120px]" data-testid={`term-edit-type-${r.id}`}>
                  {[...new Set([...types, r.type])].map((x) => <option key={x} value={x}>{t(`terms.types.${x}`, { defaultValue: x })}</option>)}
                </select>
                <DateInput value={edit.due_date} onChange={(v) => setEdit({ ...edit, due_date: v })} className="vehiq-input text-xs w-36" testId={`term-edit-date-${r.id}`} />
                <button type="button" onClick={save} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-gold" aria-label={t("common.save")} data-testid={`term-save-${r.id}`}><Check size={16} /></button>
                <button type="button" onClick={() => setEdit(null)} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-muted" aria-label={t("common.cancel")} data-testid={`term-cancel-${r.id}`}><X size={16} /></button>
              </>
            ) : (
              <>
                <span className="text-vehiq-text">{t(`terms.types.${r.type}`, { defaultValue: r.type })}</span>
                <span className="text-vehiq-muted text-xs ml-auto">{U.date(r.due_date)}</span>
                <button type="button" onClick={() => setEdit({ id: r.id, type: r.type, due_date: r.due_date })} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-muted hover:text-vehiq-gold" aria-label={t("common.edit")} data-testid={`term-edit-${r.id}`}><Pencil size={14} /></button>
                <button type="button" onClick={() => del(r.id)} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-muted hover:text-red-400" aria-label={t("common.delete")} data-testid={`term-delete-${r.id}`}><Trash2 size={14} /></button>
              </>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex flex-wrap gap-2">
        <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="vehiq-input text-xs flex-1 min-w-[140px]" data-testid="term-type">
          {types.map((x) => <option key={x} value={x}>{t(`terms.types.${x}`)}</option>)}
        </select>
        <DateInput value={form.due_date} onChange={(v) => setForm({ ...form, due_date: v })} className="vehiq-input text-xs w-40" testId="term-date" />
        <button type="submit" className="vehiq-btn-primary text-xs" data-testid="term-add">{t("terms.add")}</button>
      </form>
    </div>
  );
}
