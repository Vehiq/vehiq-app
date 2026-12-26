import { useHideFab } from "@/components/FAB";
import { useEffect, useRef, useState } from "react";
import { useTranslation, Trans } from "react-i18next";
import { Plus, X, ClipboardList, BookOpen, Copy, Check, Pencil, Trash2, FileDown } from "lucide-react";
import VehicleWorkshopAccess from "@/components/VehicleWorkshopAccess";
import { Timeline } from "@/components/Timeline";
import { RichTextEditor } from "@/components/RichTextEditor";
import { MoneyInput } from "@/components/MoneyInput";
import api from "@/lib/api";
import { useUnits } from "@/lib/units";
import { serviceTypeLabel, normalizeServiceType, SERVICE_TYPE_KEYS, PURCHASE_TYPE_KEYS } from "@/lib/labels";
import { toast } from "sonner";
import { trackEvent } from "@/hooks/usePageTracking";
import DateInput from "@/components/DateInput";

// Paczka 14 B5/B10: year-grouped timeline (purchase → entries → sale), filter, summary, PDF export (owner only).
export default function HistoryTab({ vehicle, isOwner = true }) {
  const { t } = useTranslation();
  const U = useUnits(vehicle);
  const [data, setData] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [editing, setEditing] = useState(null);

  const load = () => {
    api.get(`/vehicles/${vehicle.id}/timeline`)
      .then((r) => setData({ events: r.data.events || [], milestones: r.data.milestones || {} }))
      .catch(() => { toast.error(t("common.error")); setData({ events: [], milestones: {} }); });
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [vehicle.id]);

  const removeEntry = async (ev) => {
    if (!window.confirm(t("history.deleteConfirm"))) return;
    try { await api.delete(`/service/${ev.ref_id}`); toast.success(t("history.deleted")); load(); }
    catch (err) { toast.error(err?.response?.data?.detail || t("common.error")); }
  };
  const downloadPdf = async () => {
    const { exportServicePdf } = await import("@/lib/pdfExport");
    try { await exportServicePdf({ vehicle, events: data.events, milestones: data.milestones, units: U.units, lang: U.lang }); }
    catch { toast.error(t("common.error")); return; }
    trackEvent("history_pdf_downloaded");
  };

  const actions = (ev) => {
    if (!isOwner || !ev.editable) return null;
    if (editing === ev.ref_id) return <AddEntryForm vehicleId={vehicle.id} odometerUnit={vehicle.odometer_unit} initial={ev} onDone={() => { setEditing(null); load(); }} />;
    return (
      <div className="flex gap-3 mt-2">
        <button type="button" onClick={() => setEditing(ev.ref_id)} className="text-[11px] text-vehiq-gold inline-flex items-center gap-1 hover:underline min-h-[32px]" data-testid={`history-edit-${ev.ref_id}`}><Pencil size={11} /> {t("history.edit")}</button>
        <button type="button" onClick={() => removeEntry(ev)} className="text-[11px] text-red-400 inline-flex items-center gap-1 hover:underline min-h-[32px]" data-testid={`history-delete-${ev.ref_id}`}><Trash2 size={11} /> {t("history.delete")}</button>
      </div>
    );
  };

  return (
    <div className="space-y-6" data-testid="history-tab">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-lg font-semibold text-vehiq-text inline-flex items-center gap-2"><ClipboardList size={16} className="text-vehiq-gold" />{t("timeline.title")}</h2>
        {isOwner && (
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" onClick={() => setShowShare(true)} className="vehiq-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs" data-testid="history-share-btn"><BookOpen size={12} /> {t("timeline.share")}</button>
            <button type="button" onClick={() => setShowForm((s) => !s)} className="vehiq-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs" data-testid="history-add-entry-btn">
              {showForm ? <><X size={12} /> {t("history.cancel")}</> : <><Plus size={12} /> {t("timeline.addEntry")}</>}
            </button>
          </div>
        )}
      </div>
      {isOwner && data && (
        <div className="flex items-center gap-3 flex-wrap text-xs" data-testid="history-pdf">
          <button type="button" onClick={downloadPdf} className="vehiq-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs" data-testid="history-pdf-btn"><FileDown size={12} /> {t("timeline.pdf")}</button>
        </div>
      )}
      {isOwner && showForm && <AddEntryForm vehicleId={vehicle.id} odometerUnit={vehicle.odometer_unit} onDone={() => { setShowForm(false); load(); }} />}
      {isOwner && showShare && <ServiceBookShareModal vehicle={vehicle} onClose={() => setShowShare(false)} />}
      {data === null ? <div className="text-sm text-vehiq-muted py-8 text-center">…</div> : (
        <Timeline events={data.events} milestones={data.milestones} units={U.units} showCosts={isOwner} ownerTotals={isOwner} renderExtra={actions} emptyText={t("timeline.empty")} />
      )}
      {isOwner && <VehicleWorkshopAccess vehicle={vehicle} />}
    </div>
  );
}

export function AddEntryForm({ vehicleId, odometerUnit, onDone, initial = null, preset = null }) {
  useHideFab();
  const { t } = useTranslation();
  const U = useUnits({ odometer_unit: odometerUnit });
  const base = initial || preset;
  const [form, setForm] = useState({
    service_type: base ? ([...SERVICE_TYPE_KEYS, ...PURCHASE_TYPE_KEYS].includes(normalizeServiceType(base.type)) ? normalizeServiceType(base.type) : "other") : "oil_change",
    date: (base?.date || new Date().toISOString()).slice(0, 10),
    mileage: base?.mileage != null ? U.fromKm(base.mileage) : "",
    notes: base?.notes || "",
    cost: initial?.cost ?? "",
    currency: initial?.currency || U.currency,
    workshop: initial?.workshop || "",
  });
  const [busy, setBusy] = useState(false);
  const body = () => ({
    service_type: form.service_type, date: form.date,
    mileage: form.mileage !== "" ? U.toKm(Number(form.mileage)) : null,
    notes: form.notes || null, cost: form.cost !== "" ? Number(form.cost) : (initial ? 0 : null),
    currency: form.currency, workshop: form.workshop || null,
  });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (initial) { await api.patch(`/service/${initial.ref_id}`, body()); toast.success(t("history.saved")); }
      else {
        const { data } = await api.post(`/vehicles/${vehicleId}/service`, body());
        trackEvent("service_added", { service_type: form.service_type });
        trackEvent("reminder_set", { type: form.service_type });
        toast.success(t("timeline.added"));
        onDone(data); return;
      }
      onDone();
    } catch (err) { toast.error(err?.response?.data?.detail || t("common.error")); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="rounded-lg border border-vehiq-border bg-vehiq-nav/30 p-4 space-y-3 mt-2" data-testid={initial ? "history-edit-entry-form" : "history-add-entry-form"}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <select value={form.service_type} onChange={(e) => setForm({ ...form, service_type: e.target.value })} className="vehiq-input text-sm" data-testid="history-add-type">
          <optgroup label={t("timeline.filters.service")}>{SERVICE_TYPE_KEYS.map((k) => (<option key={k} value={k}>{serviceTypeLabel(k, U.lang)}</option>))}</optgroup>
          <optgroup label={t("timeline.filters.purchase")}>{PURCHASE_TYPE_KEYS.map((k) => (<option key={k} value={k}>{serviceTypeLabel(k, U.lang)}</option>))}</optgroup>
        </select>
        <DateInput value={form.date} onChange={(v) => setForm({ ...form, date: v })} className="vehiq-input text-sm w-full" testId="history-add-date" required />
        <input type="number" inputMode="numeric" min={0} placeholder={t("timeline.mileagePh", { unit: U.unit })} value={form.mileage} onChange={(e) => setForm({ ...form, mileage: e.target.value })} className="vehiq-input text-sm" data-testid="history-add-mileage" />
        <MoneyInput amount={form.cost} currency={form.currency} onAmount={(v) => setForm({ ...form, cost: v })} onCurrency={(c) => setForm({ ...form, currency: c })} placeholder={t("timeline.costPh")} testId="history-add-cost" />
      </div>
      <input type="text" placeholder={t("timeline.workshopPh")} value={form.workshop} onChange={(e) => setForm({ ...form, workshop: e.target.value })} className="vehiq-input text-sm w-full" data-testid="history-add-workshop" />
      <RichTextEditor value={form.notes} onChange={(v) => setForm((f) => ({ ...f, notes: v }))} placeholder={t("timeline.notesPh")} testId="history-add-notes" />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="vehiq-btn-primary flex-1 py-2 text-sm" data-testid={initial ? "history-edit-submit" : "history-add-submit"}>{busy ? "…" : initial ? t("history.save") : t("timeline.saveEntry")}</button>
        {initial && <button type="button" onClick={() => onDone()} className="vehiq-btn-secondary px-4 py-2 text-sm" data-testid="history-edit-cancel">{t("history.cancel")}</button>}
      </div>
    </form>
  );
}

// ---------- Cyfrowa książka serwisowa share modal (moved from vehicle header) ----------
function ServiceBookShareModal({ vehicle, onClose }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const inited = useRef(false);

  useEffect(() => {
    if (inited.current) return;
    inited.current = true;
    setLoading(true);
    api.get(`/vehicles/${vehicle.id}/timeline/share`)
      .then(({ data }) => setStatus(data))
      .catch(() => toast.error(t("ui.statusFetchError")))
      .finally(() => setLoading(false));
  }, [vehicle.id]);

  const generate = async () => {
    setLoading(true);
    try {
      const { data } = await api.post(`/vehicles/${vehicle.id}/timeline/share`);
      setStatus(data);
      // Paczka 2 — GA4 event (no PII).
      trackEvent("public_link_shared", { action: "generated" });
      toast.success(t("timeline.linkGenerated"));
    } catch { toast.error(t("ui.generateError")); }
    finally { setLoading(false); }
  };

  const toggle = async (enabled) => {
    setLoading(true);
    try {
      const { data } = await api.patch(`/vehicles/${vehicle.id}/timeline/share`, { enabled });
      setStatus(data);
      toast.success(enabled ? t("timeline.linkActive") : t("timeline.linkInactive"));
    } catch { toast.error(t("ui.statusChangeError")); }
    finally { setLoading(false); }
  };

  // Link always on the domain the owner is using (sharago.pl / sharago.com), not the backend's APP_URL.
  const shareUrl = status?.share_token ? `${window.location.origin}/historia/${status.share_token}` : "";
  const regenerate = async () => {
    if (!window.confirm(t("lifecycle.regenerateConfirm"))) return;
    setLoading(true);
    try {
      const { data } = await api.post(`/vehicles/${vehicle.id}/timeline/share/regenerate`);
      setStatus(data);
      toast.success(t("timeline.linkGenerated"));
    } catch { toast.error(t("ui.generateError")); }
    finally { setLoading(false); }
  };

  const copy = async () => {
    const url = shareUrl;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      // Paczka 2 — GA4 event (no PII).
      trackEvent("public_link_shared", { action: "copied" });
      toast.success(t("timeline.copied"));
    } catch { toast.error(t("ui.copyFailed")); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" data-testid="service-book-modal" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="vehiq-card max-w-md w-full p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-vehiq-gold-dim text-vehiq-gold flex items-center justify-center">
            <BookOpen size={18} />
          </div>
          <h2 className="vehiq-display text-2xl text-vehiq-text">{t("ui.serviceBookTitle")}</h2>
        </div>
        <p className="text-sm text-vehiq-muted leading-relaxed">
          <Trans i18nKey="ui.serviceBookIntro" components={{ b: <strong className="text-vehiq-text" /> }} />
        </p>

        {loading && !status ? (
          <div className="text-sm text-vehiq-muted py-4 text-center">…</div>
        ) : !status?.share_token ? (
          <button
            onClick={generate}
            disabled={loading}
            className="vehiq-btn-primary w-full py-2.5"
            data-testid="service-book-generate"
          >
            {t("ui.serviceBookGenerate")}
          </button>
        ) : (
          <>
            <div className={`flex items-stretch gap-0 rounded-lg overflow-hidden border ${status.share_enabled ? "border-vehiq-gold/50" : "border-vehiq-border"}`}>
              <input
                type="text"
                readOnly
                value={shareUrl}
                className="flex-1 bg-vehiq-bg px-3 py-2 text-xs text-vehiq-text font-mono truncate"
                data-testid="service-book-url"
                onFocus={(e) => e.target.select()}
              />
              <button
                onClick={copy}
                className="px-3 bg-vehiq-gold-dim text-vehiq-gold text-xs uppercase tracking-wider hover:bg-vehiq-gold hover:text-vehiq-bg transition-colors"
                data-testid="service-book-copy"
              >
                {copied ? <Check size={14}/> : <Copy size={14}/>}
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!status.share_enabled}
                  onChange={(e) => toggle(e.target.checked)}
                  disabled={loading}
                  className="accent-vehiq-gold"
                  data-testid="service-book-toggle"
                />
                <span className={status.share_enabled ? "text-vehiq-gold" : "text-vehiq-muted"}>
                  {status.share_enabled ? t("timeline.linkActive") : t("timeline.linkInactive")}
                </span>
              </label>
              {status.share_enabled && (
                <a
                  href={shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-vehiq-muted hover:text-vehiq-gold underline"
                  data-testid="service-book-preview"
                >
                  {t("ui.preview")}
                </a>
              )}
            </div>
          </>
        )}
        <div className="pt-2 flex justify-between gap-2">
          {status?.share_token ? <button type="button" onClick={regenerate} disabled={loading} className="text-xs text-vehiq-muted hover:text-vehiq-gold underline" data-testid="service-book-regenerate">{t("lifecycle.regenerate")}</button> : <span />}
          <button onClick={onClose} className="vehiq-btn-secondary" data-testid="service-book-close">{t("common.close")}</button>
        </div>
      </div>
    </div>
  );
}
