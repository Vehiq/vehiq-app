import { useTranslation } from "react-i18next";
import { useUnits } from "@/lib/units";
import { serviceTypeLabel } from "@/lib/labels";
import { useEffect, useState } from "react";
import { AlertTriangle, Clock, Wrench, Pencil, Trash2, Check, X } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import { roundInterval } from "@/lib/roundInterval";

/**
 * Service reminders widget — Iter 39.
 *
 * Reads `reminders[]` from GET /api/service/stats/{vehicle_id}. Backend emits
 * only entries whose status is "overdue" or "due_soon" (rules in
 * REMINDER_RULES on the server). Hidden entirely when there is nothing to
 * remind about — the widget must not add empty-state noise to the dashboard.
 */
export default function ServiceReminders({ vehicleId, odometerUnit }) {
  const { t } = useTranslation();
  const [reminders, setReminders] = useState(null);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data } = await api.get(`/service/stats/${vehicleId}`);
        if (mounted) setReminders(data.reminders || []);
      } catch {
        if (mounted) setReminders([]);
      }
    })();
    return () => { mounted = false; };
  }, [vehicleId, tick]);

  if (!reminders || reminders.length === 0) return null;

  return (
    <div className="vehiq-card p-5 border-l-2 border-l-vehiq-gold/70" data-testid="service-reminders">
      <div className="flex items-center gap-2 mb-3">
        <Wrench size={16} className="text-vehiq-gold" />
        <div className="vehiq-overline">{t("reminders.title")}</div>
      </div>
      <div className="space-y-2">
        {reminders.map((r) => (
          <ReminderItem key={r.service_type} r={r} odometerUnit={odometerUnit} vehicleId={vehicleId} onChanged={() => setTick((n) => n + 1)} />
        ))}
      </div>
    </div>
  );
}

const isOverdueKey = (r) => (r.status === "overdue" ? "reminders.overdueMsg" : "reminders.soonMsg");

function ReminderItem({ r, odometerUnit, vehicleId, onChanged }) {
  const { t } = useTranslation();
  const U = useUnits({ odometer_unit: odometerUnit });
  // Paczka 16 A3: owner can change the interval or remove this reminder for this car.
  const [edit, setEdit] = useState(null);
  const url = `/service/reminder-rules/${vehicleId}/${r.service_type}`;
  const remove = async () => {
    if (!window.confirm(t("p24.disableQ"))) return;
    try { await api.delete(url); toast.success(t("p24.disabled")); onChanged(); } catch { toast.error(t("common.error")); }
  };
  const save = async () => {
    const months = edit.months === "" ? null : parseInt(edit.months, 10);
    const km = edit.dist === "" ? null : U.toKm(parseInt(edit.dist, 10));
    try { await api.put(url, { months, km }); setEdit(null); toast.success(t("common.saved")); onChanged(); } catch { toast.error(t("common.error")); }
  };
  const limit = r.rule?.months;
  const noData = r.status === "no_data"; // Paczka 24A 2b: no purchase date → "No data – add an entry", never "Overdue"
  const msg = limit != null && !noData ? t(isOverdueKey(r), { months: r.months_since, limit }) : null;
  // Paczka 24A 2c: intervals rounded — 500 mi / 1 000 km.
  const roundDist = (km) => roundInterval(U.fromKm(km), U.unit);
  const kmRule = r.rule?.km ? t("reminders.everyDistance", { dist: `${roundDist(r.rule.km).toLocaleString(U.lang === "en" ? "en-GB" : "pl-PL")} ${U.unit}` }) : null;
  const isOverdue = r.status === "overdue";
  const badgeCls = isOverdue
    ? "bg-red-500/15 text-red-400 border-red-500/30"
    : noData ? "bg-vehiq-nav text-vehiq-muted border-vehiq-border" : "bg-vehiq-gold-dim text-vehiq-gold border-vehiq-gold/30";
  const badgeLabel = isOverdue ? t("ui.reminderOverdue") : noData ? t("p24.noData") : t("ui.reminderSoon");
  const Icon = isOverdue ? AlertTriangle : Clock;
  return (
    <div
      className="flex items-start gap-3 p-2 rounded hover:bg-vehiq-gold-dim/30 transition-colors"
      data-testid={`reminder-${r.service_type}`}
    >
      <Icon size={16} className={isOverdue ? "text-red-400 mt-0.5" : "text-vehiq-gold mt-0.5"} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-vehiq-text">{serviceTypeLabel(r.service_type, U.lang)}</span>
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${badgeCls}`}
            data-testid={`reminder-badge-${r.service_type}`}
          >
            {badgeLabel}
          </span>
        </div>
        {(msg || kmRule) && (
          <p className="text-xs text-vehiq-muted mt-0.5">{[msg, kmRule].filter(Boolean).join(" ")}</p>
        )}
        {r.last_date && (
          <p className="text-[10px] text-vehiq-muted/70 mt-0.5">
            {t("ui.reminderLast")}: {U.date(r.last_date)}
          </p>
        )}
        {edit && (
          <div className="flex flex-wrap items-center gap-2 mt-2" data-testid={`reminder-edit-form-${r.service_type}`}>
            <label className="text-xs text-vehiq-muted">{t("reminders.everyMonths")}</label>
            <input type="number" min="0" value={edit.months} onChange={(e) => setEdit({ ...edit, months: e.target.value })} className="vehiq-input text-xs w-20" data-testid={`reminder-edit-months-${r.service_type}`} />
            <label className="text-xs text-vehiq-muted">{t("reminders.everyDist", { unit: U.unit })}</label>
            <input type="number" min="0" value={edit.dist} onChange={(e) => setEdit({ ...edit, dist: e.target.value })} className="vehiq-input text-xs w-24" data-testid={`reminder-edit-dist-${r.service_type}`} />
            <button type="button" onClick={save} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-gold" aria-label={t("common.save")} data-testid={`reminder-save-${r.service_type}`}><Check size={16} /></button>
            <button type="button" onClick={() => setEdit(null)} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-muted" aria-label={t("common.cancel")}><X size={16} /></button>
          </div>
        )}
      </div>
      {!edit && (
        <div className="flex shrink-0">
          <button type="button" onClick={() => setEdit({ months: r.rule?.months ?? "", dist: r.rule?.km ? roundDist(r.rule.km) : "" })} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-muted hover:text-vehiq-gold" aria-label={t("common.edit")} data-testid={`reminder-edit-${r.service_type}`}><Pencil size={14} /></button>
          <button type="button" onClick={remove} className="h-8 w-8 inline-flex items-center justify-center text-vehiq-muted hover:text-red-400" aria-label={t("p24.disable")} title={t("p24.disable")} data-testid={`reminder-delete-${r.service_type}`}><Trash2 size={14} /></button>
        </div>
      )}
    </div>
  );
}
