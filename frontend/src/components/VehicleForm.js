import { useHideFab } from "@/components/FAB";
import PremiumLimitModal from "@/components/PremiumLimitModal";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useUnits } from "@/lib/units";
import { ALL_MAKES, FUEL_OPTIONS } from "@/lib/catalog";
import { MoneyInput } from "@/components/MoneyInput";
import api, { apiErrorMessage } from "@/lib/api";
import { compressImage } from "@/lib/imageCompress";
import { photoThumb, photoId } from "@/lib/photos";
import { toast } from "sonner";
import { ArrowLeft, Upload, X, Star } from "lucide-react";
import PlateBlurDialog from "@/components/PlateBlurDialog";
import DateInput from "@/components/DateInput";

// All popular brands. Pinned (Polish market) first, alphabetical rest.
// "other" is a free-form option translated via i18n.


// Fuel ids match backend storage. Labels come from i18n (vehicle.fuels.*).


// Lifecycle status (active/sold). Mileage tracker is gated to "sold".
const STATUS_OPTIONS = ["active", "sold", "archived"];

// Vehicle CONDITION (different from lifecycle status). All optional.
const CONDITION_OPTIONS = [
  "running", "needs_repair", "renovation", "project", "damaged", "for_parts",
];

export default function VehicleForm({ initial, onSaved }) {
  useHideFab();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isEdit = !!initial?.id;
  const U0 = useUnits(initial);
  const disp = (km) => (km == null || km === "" ? "" : U0.fromKm(km));
  const [form, setForm] = useState(initial ? { ...initial, odometer_unit: U0.units.distance, mileage_current: disp(initial.mileage_current), mileage_at_purchase: disp(initial.mileage_at_purchase), mileage_at_sale: disp(initial.mileage_at_sale), visibility: initial.visibility || (initial.public ? "public" : "private"),
    purchase_price_currency: initial.purchase_price_currency || U0.currency, sale_price_currency: initial.sale_price_currency || U0.currency } : {
    purchase_price_currency: U0.currency, sale_price_currency: U0.currency, odometer_unit: U0.units.distance,
    make: "", model: "", year: "", vin: "", engine: "", fuel: "petrol_95", color: "", plate: "",
    mileage_current: "", mileage_at_purchase: "", visibility: "private", mileage_at_sale: "",
    purchase_price: "", purchase_date: "", status: "active", condition: "",
    photos: [], cover_photo_index: 0,
  });
  // Paczka 15A #7: numbers are typed in THIS car's odometer unit; stored in km.
  const U = useUnits({ odometer_unit: form.odometer_unit });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  // Iter 32: blur dialog queue — files picked but not yet reviewed/base64-encoded.
  const [blurQueue, setBlurQueue] = useState([]);

  const handleFiles = (e) => {
    const files = Array.from(e.target.files || []).filter((f) => {
      if (f.size > 15 * 1024 * 1024) {
        toast.error(`File ${f.name} > 15MB`);
        return false;
      }
      return true;
    });
    e.target.value = "";
    if (files.length === 0) return;
    setBlurQueue((q) => [...q, ...files]);
  };

  const blurConfirm = async (outFile) => {
    // Iter 44: compress after plate-blur dialog so base64 payload stays small.
    let file = outFile;
    try { file = await compressImage(outFile); } catch { /* keep raw */ }

    // Bug 18 (Iter 50): in EDIT mode, upload directly to R2 via
    // /vehicles/{id}/photos so photos actually persist. On CREATE we
    // still fall back to inline base64 since no vehicle_id exists yet.
    if (isEdit) {
      setUploading(true);
      try {
        const fd = new FormData();
        fd.append("files", file);
        const { data } = await api.post(`/vehicles/${initial.id}/photos`, fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        if ((data.failures || []).length) {
          toast.error(`${data.failures.length} ${t("common.error")}`);
        }
        if ((data.uploaded || []).length) {
          setForm((prev) => ({
            ...prev,
            photos: [...(prev.photos || []), ...data.uploaded],
          }));
          toast.success(`${data.uploaded.length} ${t("vehicle.photos")}`);
        }
      } catch (err) {
        toast.error(apiErrorMessage(err, t("common.error")));
      } finally {
        setUploading(false);
        setBlurQueue((q) => q.slice(1));
      }
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setForm((prev) => ({
        ...prev,
        photos: [...(prev.photos || []), reader.result].slice(0, 20),
      }));
    };
    reader.readAsDataURL(file);
    setBlurQueue((q) => q.slice(1));
  };

  const blurCancel = () => {
    // Discard rest of queue (user can re-pick later)
    setBlurQueue([]);
  };

  const removePhoto = async (idx) => {
    const p = (form.photos || [])[idx];
    // Bug 18: in edit mode delete via R2 endpoint by photo id.
    if (isEdit && p && typeof p === "object" && p.id) {
      try {
        await api.delete(`/vehicles/${initial.id}/photos/${p.id}`);
      } catch (err) {
        toast.error(apiErrorMessage(err, t("common.error")));
        return;
      }
    }
    const photos = (form.photos || []).filter((_, i) => i !== idx);
    let cover = form.cover_photo_index || 0;
    if (cover >= photos.length) cover = 0;
    setForm({ ...form, photos, cover_photo_index: cover });
  };

  const setMain = async (idx) => {
    const p = (form.photos || [])[idx];
    if (isEdit && p && typeof p === "object" && p.id) {
      try {
        await api.post(`/vehicles/${initial.id}/photos/${p.id}/main`);
      } catch (err) {
        toast.error(apiErrorMessage(err, t("common.error")));
        return;
      }
    }
    setForm({ ...form, cover_photo_index: idx });
  };

  const [limitHit, setLimitHit] = useState(0);
  const submit = async (e) => {
    e.preventDefault();
    if (String(form.mileage_current ?? "").trim() === "") { toast.error(t("forms.mileageRequired")); return; }
    setBusy(true);
    try {
      const payload = {
        ...form,
        year: form.year ? parseInt(form.year, 10) : null,
        mileage_current: U.toKm(parseInt(String(form.mileage_current).replace(/\D/g, ""), 10) || 0),
        mileage_at_purchase: form.mileage_at_purchase !== "" && form.mileage_at_purchase != null ? U.toKm(parseInt(form.mileage_at_purchase)) : null,
        mileage_at_sale: form.mileage_at_sale !== "" && form.mileage_at_sale != null ? U.toKm(parseInt(form.mileage_at_sale)) : null,
        purchase_price: form.purchase_price ? parseFloat(form.purchase_price) : null,
        sale_price: form.sale_price ? parseFloat(form.sale_price) : null,
        purchase_date: form.purchase_date || null,
        sale_date: form.sale_date || null,
        condition: form.condition || null,
      };
      // Bug 18 (Iter 50): in EDIT mode, photos are managed via R2 endpoints
      // (upload/delete/set-main) — never send them in the PUT payload, which
      // would fail Pydantic's List[str] typing on existing R2 photo dicts.
      if (isEdit) {
        delete payload.photos;
        delete payload.cover_photo_index;
      }
      let resp;
      if (initial?.id) {
        resp = await api.put(`/vehicles/${initial.id}`, payload);
        if (resp?.data?.lifecycle?.listings_closed) toast.info(t("lifecycle.listingClosed"));
      } else {
        resp = await api.post("/vehicles", payload);
        // Iter 41: GA4 conversion event — only for NEW vehicles.
        try {
          const { trackEvent } = await import("@/hooks/usePageTracking");
          trackEvent("vehicle_added", { visibility: payload.visibility });
        } catch { /* noop */ }
      }
      // Iter 41: bust cached garage listings so the just-added/edited car
      // appears immediately on next /garage navigation.
      try {
        const { cacheBust } = await import("@/lib/apiCache");
        cacheBust("/vehicles");
        cacheBust("/dashboard");
        cacheBust("/analytics/me");
      } catch { /* noop */ }
      toast.success(t("vehicle.saveSuccess"));
      if (onSaved) onSaved(resp.data);
      else navigate(`/garage/${resp.data.id}`);
    } catch (err) {
      const d = err?.response?.data?.detail;
      if (err?.response?.status === 402 && d?.code === "vehicle_limit_reached") { setLimitHit(d.limit); return; }
      const { apiErrorMessage } = await import("@/lib/api");
      toast.error(apiErrorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const isSold = form.status === "sold" || form.status === "archived";

  return (
    <form onSubmit={submit} className="space-y-6 animate-fade-in" data-testid="vehicle-form">
      <PremiumLimitModal kind="vehicles" open={!!limitHit} onClose={() => setLimitHit(0)} limit={limitHit} />
      <button type="button" onClick={() => navigate(-1)} className="text-sm text-vehiq-muted hover:text-vehiq-gold inline-flex items-center gap-1">
        <ArrowLeft size={14} /> {t("common.back")}
      </button>

      <h1 className="vehiq-display text-4xl text-vehiq-text">{initial?.id ? t("common.edit") : t("garage.addVehicle")}</h1>

      <div className="vehiq-card p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label={t("vehicle.make")}>
            <input data-testid="vehicle-make" list="makes" required value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} className="vehiq-input" placeholder={t("vehicle.makePlaceholder")} />
            <datalist id="makes">
              {ALL_MAKES.map(m => <option key={m} value={m} />)}
              <option value={t("vehicle.otherMake")} />
            </datalist>
          </Field>
          <Field label={t("vehicle.model")}>
            <input data-testid="vehicle-model" required value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} className="vehiq-input" />
          </Field>
          <Field label={t("vehicle.year")}>
            <input data-testid="vehicle-year" type="number" inputMode="numeric" placeholder={t("forms.yearPh")} min="1900" max="2030" value={form.year || ""} onChange={(e) => setForm({ ...form, year: e.target.value })} className="vehiq-input" />
          </Field>
          <Field label={t("vehicle.vin")}>
            <input data-testid="vehicle-vin" value={form.vin || ""} onChange={(e) => setForm({ ...form, vin: e.target.value })} className="vehiq-input" />
          </Field>
          <Field label={t("vehicle.engine")}>
            <input value={form.engine || ""} onChange={(e) => setForm({ ...form, engine: e.target.value })} className="vehiq-input" />
          </Field>
          <Field label={t("vehicle.fuel")}>
            <select value={form.fuel || "petrol_95"} onChange={(e) => setForm({ ...form, fuel: e.target.value })} className="vehiq-input" data-testid="vehicle-fuel">
              {FUEL_OPTIONS.map(f => <option key={f} value={f}>{t(`vehicle.fuels.${f}`)}</option>)}
            </select>
          </Field>
          <Field label={t("vehicle.color")}>
            <input value={form.color || ""} onChange={(e) => setForm({ ...form, color: e.target.value })} className="vehiq-input" />
          </Field>
          <Field label={t("vehicle.plate")}>
            <input value={form.plate || ""} onChange={(e) => setForm({ ...form, plate: e.target.value })} className="vehiq-input" />
          </Field>
          <Field label={t("vehicle.conditionLabel")}>
            <select value={form.condition || ""} onChange={(e) => setForm({ ...form, condition: e.target.value })} className="vehiq-input" data-testid="vehicle-condition">
              <option value="">—</option>
              {CONDITION_OPTIONS.map(c => <option key={c} value={c}>{t(`vehicle.conditions.${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t("vehicle.odometerIn")}>
            <div className="inline-flex rounded-md border border-vehiq-border p-1" role="radiogroup" data-testid="vf-odometer-unit">
              {["km", "mile"].map((u) => (
                <button key={u} type="button" role="radio" aria-checked={form.odometer_unit === u} onClick={() => setForm({ ...form, odometer_unit: u })}
                  className={`px-4 py-1.5 text-sm rounded ${form.odometer_unit === u ? "bg-vehiq-gold text-vehiq-bg font-medium" : "text-vehiq-muted hover:text-vehiq-text"}`} data-testid={`vf-odometer-${u}`}>
                  {u === "mile" ? "mi" : "km"}
                </button>
              ))}
            </div>
          </Field>
          <Field label={`${t("vehicle.mileage")} (${U.unit})`}>
            <input type="text" inputMode="numeric" pattern="[0-9 ]*" value={form.mileage_current ?? ""} placeholder={t("forms.mileagePh")} onChange={(e) => setForm({ ...form, mileage_current: e.target.value.replace(/[^0-9]/g, "") })} className="vehiq-input" data-testid="vf-mileage-current" />
          </Field>
          <Field label={`${t("vehicle.mileageAtPurchase")} (${U.unit})`}>
            <input type="number" inputMode="numeric" value={form.mileage_at_purchase ?? ""} onChange={(e) => setForm({ ...form, mileage_at_purchase: e.target.value })} className="vehiq-input" placeholder={t("forms.mileagePh")} data-testid="vf-mileage-at-purchase" />
          </Field>
          <Field label={t("vehicle.purchasePrice")}>
            <MoneyInput amount={form.purchase_price || ""} currency={form.purchase_price_currency} onAmount={(v) => setForm({ ...form, purchase_price: v })} onCurrency={(c) => setForm({ ...form, purchase_price_currency: c })} testId="vf-purchase-price" />
          </Field>
          <Field label={t("vehicle.purchaseDate")}>
            <DateInput value={form.purchase_date || ""} onChange={(v) => setForm({ ...form, purchase_date: v })} className="vehiq-input" testId="vf-purchase-date" />
            <div className="text-[11px] text-vehiq-muted mt-1">{t("timeline.purchaseHint")}</div>
          </Field>
          <fieldset className="sm:col-span-2" data-testid="vf-visibility">
            <legend className="vehiq-overline mb-2">{t("vis.label")}</legend>
            {["private", "public"].map((o) => (
              <label key={o} className="flex items-start gap-2 text-sm text-vehiq-text mb-1 cursor-pointer">
                <input type="radio" name="visibility" value={o} checked={form.visibility === o} onChange={() => setForm({ ...form, visibility: o })} className="accent-vehiq-gold mt-1" data-testid={`vf-visibility-${o}`} />
                <span>{t(`vis.${o}`)}</span>
              </label>
            ))}
            <div className="text-xs text-vehiq-muted mt-1">{t("vis.note")}</div>
          </fieldset>
          <Field label={t("vehicle.status")}>
            <select value={form.status || "active"} onChange={(e) => setForm({ ...form, status: e.target.value })} className="vehiq-input" data-testid="vehicle-status">
              {STATUS_OPTIONS.map(s => <option key={s} value={s}>{t(`vehicle.statuses.${s}`)}</option>)}
            </select>
          </Field>
          {isSold && (
            <>
              <Field label={t("vehicle.salePrice")}>
                <MoneyInput amount={form.sale_price || ""} currency={form.sale_price_currency} onAmount={(v) => setForm({ ...form, sale_price: v })} onCurrency={(c) => setForm({ ...form, sale_price_currency: c })} testId="vf-sale-price" />
              </Field>
              <Field label={t("vehicle.saleDate")}>
                <DateInput value={form.sale_date || ""} onChange={(v) => setForm({ ...form, sale_date: v })} className="vehiq-input" testId="vf-sale-date" />
              </Field>
              <Field label={`${t("vehicle.mileageAtSale")} (${U.unit})`}>
                <input type="number" inputMode="numeric" value={form.mileage_at_sale ?? ""} onChange={(e) => setForm({ ...form, mileage_at_sale: e.target.value })} className="vehiq-input" placeholder={String(form.mileage_current || 0)} data-testid="vf-mileage-at-sale" />
              </Field>
            </>
          )}
        </div>

        {/* Change 20 (Iter 52a): photo upload only in EDIT mode. On CREATE
            the user first saves the vehicle, then uploads photos from the
            vehicle profile — keeps the initial form quick + friction-free. */}
        {isEdit && (
        <div>
          <label className="vehiq-overline mb-2 block">{t("vehicle.photos")}</label>
          <label className="vehiq-btn-secondary cursor-pointer inline-flex items-center gap-2" data-testid="vehicle-photo-upload">
            <Upload size={14} /> {uploading ? t("common.loading") : t("vehicle.uploadPhotos")}
            <input type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" disabled={uploading} />
          </label>
          {form.photos?.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
              {form.photos.map((p, idx) => (
                <div key={photoId(p, idx)} className={`relative group rounded-lg overflow-hidden border ${form.cover_photo_index === idx ? "border-vehiq-gold" : "border-vehiq-border"}`}>
                  <img src={photoThumb(p)} alt="" className="w-full h-32 object-cover" />
                  <button type="button" onClick={() => removePhoto(idx)} className="absolute top-2 right-2 bg-vehiq-bg/80 text-vehiq-text p-1 rounded" data-testid={`vf-photo-remove-${idx}`}>
                    <X size={14} />
                  </button>
                  <button type="button" onClick={() => setMain(idx)} className="absolute bottom-0 inset-x-0 bg-vehiq-bg/85 text-xs py-1 text-vehiq-gold uppercase tracking-wider inline-flex items-center justify-center gap-1" data-testid={`vf-photo-main-${idx}`}>
                    {form.cover_photo_index === idx ? <><Star size={10} className="fill-vehiq-gold"/> {t("vehicle.selectMain")}</> : t("vehicle.selectMain")}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        )}
      </div>

      <div className="flex gap-3">
        <button type="submit" disabled={busy} className="vehiq-btn-primary" data-testid="vehicle-save">
          {busy ? t("common.loading") : t("common.save")}
        </button>
        <button type="button" onClick={() => navigate(-1)} className="vehiq-btn-secondary">{t("common.cancel")}</button>
      </div>

      {blurQueue.length > 0 && (
        <PlateBlurDialog
          file={blurQueue[0]}
          onConfirm={blurConfirm}
          onCancel={blurCancel}
        />
      )}
    </form>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <label className="vehiq-overline mb-2 block">{label}</label>
      {children}
    </div>
  );
}
