import { resolveCover } from "@/lib/photos";
import AiListingDescription from "@/components/AiListingDescription";
import PremiumLimitModal from "@/components/PremiumLimitModal";
import i18n from "@/i18n";
import { useState, useEffect } from "react";
import { useNavigate, useSearchParams, useParams } from "react-router-dom";
import { useTranslation, Trans } from "react-i18next";
import api, { apiErrorMessage } from "@/lib/api";
import { toast } from "sonner";
import { ArrowLeft, Plus, X } from "lucide-react";
import BulkPhotoUploader from "@/components/BulkPhotoUploader";
import ListingTypeFields from "@/components/listing/ListingTypeFields";
import { GenerationPicker, useGenerations, genSpan } from "@/components/listing/GenerationPicker";
import { MoneyInput } from "@/components/MoneyInput";
import { useUnits, kmToDisplay, displayToKm, withDistance } from "@/lib/units";
import { COUNTRIES, userCountry } from "@/lib/catalog";
import ListingFormRentalCar from "@/components/listing/ListingFormRentalCar";
import ListingFormRentalGarage from "@/components/listing/ListingFormRentalGarage";
import ListingFormPart from "@/components/listing/ListingFormPart";
import ListingFormService from "@/components/listing/ListingFormService";
import {
  LISTING_TYPES, VEHICLE_CONDITIONS, STEERING_OPTIONS, SWAP_CONDITIONS,
  PARTS_CATEGORIES, POPULAR_MODELS,
} from "@/constants/marketplace";

const MAKES = Object.keys(POPULAR_MODELS);
const FORM_TYPES = { car: "vehicle", parts: "part", full_parts: "for_parts", project: "project" };

export default function CreateListing() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [draftHint, setDraftHint] = useState("");
  const [lim, setLim] = useState(null);
  const [photoLimitHit, setPhotoLimitHit] = useState(0);
  useEffect(() => { api.get("/vehicles/limits").then((r) => setLim(r.data)).catch(() => {}); }, []);
  const capPhotos = (arr) => {
    const max = lim && !lim.unlimited ? lim.max_photos || 7 : (lim ? Infinity : 7);
    if (arr.length > max) { setPhotoLimitHit(max); return arr.slice(0, max); }
    return arr;
  };
  const { id: editId } = useParams(); // Bug 23 (Iter 51): edit mode via /marketplace/:id/edit
  const isEdit = !!editId;
  const [vehicles, setVehicles] = useState([]);
  const [garagePhotos, setGaragePhotos] = useState([]); // Bug 22: photos of selected vehicle
  const U = useUnits();
  const [form, setForm] = useState({
    country: userCountry(U.lang), currency: U.currency,
    type: "car", category: "", title: "", description: "", price: "", location: "",
    photos: [], vehicle_id: "", make: "", model: "", year: "",
    condition: "", mileage: "", steering: "left", promo_consent: false,
    parts_category: "", parts_subcategory: "",
    desired_swaps: [],
    rental: {
      price_per_day: "", price_per_week: "", price_per_month: "", currency: "PLN",
      availability_text: "", pickup_location: "", garage_address: "",
      requirements: "", owner_type: "private", business_name: "",
      // Change 27 (Iter 52a) — car-only extras
      deposit: "", min_days: "", max_days: "",
      delivery: false, delivery_radius_km: "",
      min_driver_age: "", min_license_years: "",
      // Change 27 (Iter 52a) — garage-only extras
      garage_type: "closed", area_m2: "", height_m: "",
      monitoring: false, access_24h: false, electricity: false, heating: false,
    },
    service: {
      pricing_type: "hourly", price_from: "", coverage_area: "",
      contact_phone: "", contact_email: "",
      service_category: "",
    },
    part: {
      part_condition: "used", part_make: "", part_model: "",
      part_year_from: "", part_year_to: "", part_oem: "",
      shipping: false, price_type: "fixed",
    },
  });
  const [busy, setBusy] = useState(false);
  const [limitModal, setLimitModal] = useState(false);
  const forPartsGens = useGenerations(form.type === "full_parts" ? form.make : "", form.model);

  // Bug 23 (Iter 51): Edit mode — load the existing listing and prefill.
  useEffect(() => {
    if (!isEdit) return;
    api.get(`/marketplace/listings/${editId}`)
      .then(({ data }) => {
        setForm((f) => ({
          ...f,
          type: ({ vehicle: "car", part: "parts", for_parts: "full_parts" })[data.type] || data.type || "car",
          category: data.category || "",
          country: data.country || f.country, currency: data.currency || f.currency,
          fuel: data.fuel || "", transmission: data.transmission || "", body_type: data.body_type || "", power_hp: data.power_hp || "",
          engine: data.engine || "", working: data.working || [], parts_separately: !!data.parts_separately,
          stage: data.stage ?? 50, done_text: data.done_text || "", todo_text: data.todo_text || "", documents: data.documents || "",
          title: data.title || "",
          description: data.description || "",
          price: data.price ?? "",
          location: data.location || "",
          photos: data.photos || [],
          vehicle_id: data.vehicle_id || "",
          make: data.make || "",
          model: data.model || "",
          year: data.year || "",
          condition: data.condition || "",
          mileage_unit: data.mileage_unit || U.units.distance,
          mileage: data.mileage != null ? kmToDisplay(data.mileage, withDistance(U.units, data.mileage_unit)) : "",
          steering: data.steering || "left",
          parts_category: data.parts_category || "",
          parts_subcategory: data.parts_subcategory || "",
          desired_swaps: data.desired_swaps || [],
          rental: data.rental || f.rental,
          service: data.service || f.service,
          part: data.part ? { ...data.part, category14: data.part.part_category } : f.part,
          generations: data.generations || [],
          title_manual: true,
          promo_consent: !!data.promo_consent,
        }));
      })
      .catch(() => {
        toast.error(i18n.t("lst.notFound"));
        navigate("/marketplace/mine");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);
  useEffect(() => {
    const cat = searchParams.get("category");
    if (cat === "rental_car" || cat === "rental_garage") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm((f) => ({ ...f, type: "rental", category: cat }));
    }
    const tp = searchParams.get("type");
    const legacy = ({ vehicle: "car", part: "parts", for_parts: "full_parts" })[tp] || tp;
    if (["car", "parts", "full_parts", "project", "swap"].includes(legacy)) setForm((f) => ({ ...f, type: legacy }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    api.get("/vehicles").then(r => {
      setVehicles(r.data);
      const prefillId = searchParams.get("vehicle");
      if (prefillId) {
        const v = (r.data || []).find((x) => x.id === prefillId);
        if (v) {
          // Fetch full vehicle to hydrate photos[] (list endpoint strips them).
          api.get(`/vehicles/${v.id}`).then(({ data }) => {
            const full = _normalisePhotos(data.photos);
            setGaragePhotos(full);
            setForm((f) => ({
              ...f,
              vehicle_id: v.id,
              make: v.make || "",
              model: v.model || "",
              year: v.year || "",
              mileage_unit: v.odometer_unit || U.units.distance,
              mileage: v.mileage_current ? kmToDisplay(v.mileage_current, withDistance(U.units, v.odometer_unit)) : "",
              photos: capPhotos(full), // Paczka 8: max photo limit (7) from the garage
            }));
            applyDraft(v.id);
          }).catch(() => { /* silent — form still usable */ });
        }
      }
    }).catch(() => { /* silent — form still usable without garage */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Iter 40 (Bug 3): normalise photos from the garage — historically vehicles
  // store `photos` as either an array of strings (data URLs / hosted URLs)
  // or an array of `{url, thumbnail_url}` objects. Listings expect an array
  // of strings, so we coerce here to avoid runtime render errors and 4xx
  // when POSTing.
  const _photoStr = (p) => {
    if (!p) return null;
    if (typeof p === "string") return p;
    return p.url || p.thumbnail_url || null;
  };
  const _normalisePhotos = (arr) => (arr || []).map(_photoStr).filter(Boolean);

  // Paczka 7 (F): auto title + description from the garage car — only fills empty fields, stays editable.
  const applyDraft = (vid) => {
    const lang = i18n.language?.startsWith("en") ? "en" : "pl";
    api.get(`/vehicles/${vid}/listing-draft`, { params: { lang } }).then(({ data }) => {
      setForm((f) => ({ ...f, title: f.title || data.title, description: f.description || data.description }));
      setDraftHint(data.hint);
    }).catch(() => {});
  };

  const prefill = async (vid) => {
    const v = vehicles.find(x => x.id === vid);
    if (!v) return;
    // Iter 46 (Bug 10): garage list endpoint only returns `cover_photo` (a
    // single thumb URL) — the full `photos[]` array is stripped for payload
    // hygiene. So we optimistically prefill with the cover thumb, then fetch
    // the full vehicle to hydrate the rest of the photos in the background.
    const seed = [];
    if (v.cover_photo) seed.push(v.cover_photo);
    setForm((prev) => ({
      ...prev,
      vehicle_id: vid,
      make: v.make || "",
      model: v.model || "",
      year: v.year || "",
      mileage_unit: v.odometer_unit || U.units.distance,
      mileage: v.mileage_current ? kmToDisplay(v.mileage_current, withDistance(U.units, v.odometer_unit)) : "",
      photos: seed,
    }));
    applyDraft(vid);
    setGaragePhotos(seed);
    try {
      const { data } = await api.get(`/vehicles/${vid}`);
      const full = _normalisePhotos(data.photos);
      setGaragePhotos(full);
      if (full.length) {
        // Bug 22: pre-select ALL garage photos by default — user can uncheck
        // any they don't want in the listing via the checkbox gallery below.
        setForm((prev) => ({ ...prev, photos: capPhotos(full) }));
      }
    } catch { /* keep seed cover — user can also upload more */ }
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      // Sanitize ALL string fields: never send undefined/null, send "" instead.
      // Pydantic rejects undefined for non-Optional string fields with
      // "input should be a valid string" — this is the root cause of issue #1.
      const s = (v) => (v == null ? "" : String(v));
      const isRental = form.category === "rental_car" || form.category === "rental_garage";
      const isService = form.type === "service" || form.category === "service";
      const payload = {
        type: s(form.type) || "car",
        category: form.category || null,
        title: s(form.title),
        description: s(form.description),
        location: s(form.location),
        make: s(form.make),
        model: s(form.model),
        steering: form.steering || null,
        condition: form.condition || null,
        parts_category: form.parts_category || null,
        parts_subcategory: form.parts_subcategory || null,
        vehicle_id: form.vehicle_id || null,
        photos: Array.isArray(form.photos) ? form.photos.filter(Boolean) : [],
        desired_swaps: Array.isArray(form.desired_swaps) ? form.desired_swaps : [],
        price: parseFloat(form.price) || 0,
        mileage: form.mileage ? displayToKm(parseInt(form.mileage), withDistance(U.units, form.mileage_unit)) : null,
        mileage_unit: form.mileage ? (form.mileage_unit || U.units.distance) : null,
        year: form.year ? parseInt(form.year) : null,
        promo_consent: !!form.promo_consent,
        country: form.country, currency: form.currency,
        fuel: form.fuel || null, transmission: form.transmission || null, body_type: form.body_type || null,
        power_hp: form.power_hp ? parseInt(form.power_hp) : null, engine: s(form.engine) || null,
        working: form.type === "full_parts" ? (form.working || []) : null, parts_separately: form.type === "full_parts" ? !!form.parts_separately : null,
        stage: form.type === "project" ? Number(form.stage ?? 50) : null, done_text: s(form.done_text) || null, todo_text: s(form.todo_text) || null,
        documents: form.type === "project" ? (form.documents || null) : null,
        generations: form.type === "full_parts" ? (form.generations || []) : null,
      };
      // Drop fields not relevant for current type — but ALWAYS send valid types
      if (payload.type !== "parts") { payload.parts_category = null; payload.parts_subcategory = null; }
      if (payload.type !== "swap") { payload.desired_swaps = []; }
      if (!["car", "project", "rental", "full_parts"].includes(payload.type)) {
        payload.condition = null;
        payload.steering = null;
      }
      if (isService) {
        // Service listings never carry vehicle-specific data
        payload.make = null;
        payload.model = null;
        payload.year = null;
        payload.mileage = null;
        payload.condition = null;
        payload.steering = null;
      }
      // Rental-specific payload
      if (isRental) {
        const r = form.rental || {};
        if (!r.price_per_day) {
          toast.error(i18n.t("lst.dayPriceRequired"));
          return;
        }
        payload.rental = {
          price_per_day: parseFloat(r.price_per_day) || 0,
          price_per_week: r.price_per_week ? parseFloat(r.price_per_week) : null,
          price_per_month: r.price_per_month ? parseFloat(r.price_per_month) : null,
          currency: r.currency || "PLN",
          availability_text: s(r.availability_text),
          pickup_location: form.category === "rental_car" ? s(r.pickup_location) : null,
          garage_address: form.category === "rental_garage" ? s(r.garage_address) : null,
          requirements: s(r.requirements),
          owner_type: r.owner_type || "private",
          business_name: r.owner_type === "business" ? s(r.business_name) : null,
          // Change 27 (Iter 52a) — car extras
          deposit: r.deposit ? parseFloat(r.deposit) : null,
          min_days: r.min_days ? parseInt(r.min_days) : null,
          max_days: r.max_days ? parseInt(r.max_days) : null,
          delivery: form.category === "rental_car" ? !!r.delivery : null,
          delivery_radius_km: (form.category === "rental_car" && r.delivery && r.delivery_radius_km)
            ? parseInt(r.delivery_radius_km) : null,
          min_driver_age: (form.category === "rental_car" && r.min_driver_age)
            ? parseInt(r.min_driver_age) : null,
          min_license_years: (form.category === "rental_car" && r.min_license_years)
            ? parseInt(r.min_license_years) : null,
          // Change 27 (Iter 52a) — garage extras
          garage_type: form.category === "rental_garage" ? (r.garage_type || "closed") : null,
          area_m2: (form.category === "rental_garage" && r.area_m2) ? parseFloat(r.area_m2) : null,
          height_m: (form.category === "rental_garage" && r.height_m) ? parseFloat(r.height_m) : null,
          monitoring:  form.category === "rental_garage" ? !!r.monitoring  : null,
          access_24h:  form.category === "rental_garage" ? !!r.access_24h  : null,
          electricity: form.category === "rental_garage" ? !!r.electricity : null,
          heating:     form.category === "rental_garage" ? !!r.heating     : null,
        };
        // For rentals the top-level `price` mirrors price_per_day to keep
        // existing sort/filter queries by `price` consistent.
        payload.price = payload.rental.price_per_day;
      } else {
        payload.rental = null;
      }
      // Service-specific payload
      if (isService) {
        const sv = form.service || {};
        if (!s(form.title).trim() || !s(form.description).trim()) {
          toast.error(t("marketplace.serviceTitleDescRequired"));
          return;
        }
        payload.service = {
          pricing_type: sv.pricing_type || "hourly",
          price_from: sv.price_from ? parseFloat(sv.price_from) : null,
          coverage_area: s(sv.coverage_area) || null,
          contact_phone: s(sv.contact_phone) || null,
          contact_email: s(sv.contact_email) || null,
          service_category: sv.service_category || null,
          price_type: sv.pricing_type || null,
        };
      } else {
        payload.service = null;
      }
      // Part-specific payload (Iter 54b)
      if (form.type === "parts") {
        const pr = form.part || {};
        payload.part = {
          part_category: pr.category14 || pr.part_category || null,
          fits: (pr.fits || []).filter((x) => x.make && (x.model || x.other_model)).map((x) => ({ ...x, model: x.other_model ? "other" : x.model, year_from: x.year_from ? parseInt(x.year_from) : null, year_to: x.year_to ? parseInt(x.year_to) : null, engine: (x.engine || "").trim().slice(0, 30) || null })),
          name: (pr.name || "").trim() || null,
          part_subcategory: form.parts_subcategory || null,
          part_condition: pr.part_condition || null,
          part_make: s(pr.part_make) || null,
          part_model: s(pr.part_model) || null,
          part_year_from: pr.part_year_from || null,
          part_year_to: pr.part_year_to || null,
          part_oem: s(pr.part_oem) || null,
          shipping: !!pr.shipping,
          price_type: pr.price_type || "fixed",
        };
      } else {
        payload.part = null;
      }
      if (form.type === "parts" && (!payload.part.part_category || !payload.part.fits.length)) { toast.error(t("mp.partRequired")); return; }
      // Title is required by backend — block empty submission early
      if (!payload.title.trim()) { toast.error(t("marketplace.titleRequired")); return; }
      if (isEdit) {
        await api.put(`/marketplace/listings/${editId}`, payload);
      } else {
        await api.post("/marketplace/listings", payload);
        // Iter 41: GA4 conversion event (only on create — not on edit)
        try {
          const { trackEvent } = await import("@/hooks/usePageTracking");
          trackEvent("create_listing", { category: payload.category || payload.type });
        } catch { /* noop */ }
      }
      toast.success(t("common.success"));
      navigate(isEdit ? "/marketplace/mine" : (isRental ? "/wynajem" : "/marketplace/mine"));
    } catch (err) {
      const detail = err?.response?.data?.detail;
      if (err?.response?.status === 402 && (detail?.code === "rental_limit_free" || detail?.code === "service_limit_free")) {
        setLimitModal(detail.code === "service_limit_free" ? "service" : "rental");
        return;
      }
      if (detail?.code === "email_not_verified") return; // verify modal opens via api interceptor
      if (detail?.code === "listing_limit") { toast.error(t("mp.listingLimit", { max: detail.max })); return; }
      toast.error(apiErrorMessage(err, t("common.error")));
    } finally { setBusy(false); }
  };

  const addDesiredSwap = () => {
    if ((form.desired_swaps || []).length >= 5) { toast.error(t("marketplace.maxSwaps")); return; }
    setForm({ ...form, desired_swaps: [...(form.desired_swaps || []), { make: "", model: "", year_from: "", year_to: "", condition: "any" }] });
  };
  const updateDesiredSwap = (idx, patch) => {
    const arr = [...(form.desired_swaps || [])];
    arr[idx] = { ...arr[idx], ...patch };
    setForm({ ...form, desired_swaps: arr });
  };
  const removeDesiredSwap = (idx) => {
    setForm({ ...form, desired_swaps: (form.desired_swaps || []).filter((_, i) => i !== idx) });
  };

  const modelOptions = form.make && POPULAR_MODELS[form.make] ? POPULAR_MODELS[form.make] : [];
  // Vehicle-specific fields (make/model/year/mileage/condition) make sense for:
  //   - classic car listing (type=car / project / full_parts)
  //   - rental_car (vehicle is being rented)
  // NOT for rental_garage (parking spot — no vehicle attached) or service (not a vehicle sale).
  const isRentalGarage = form.category === "rental_garage";
  const isServiceType = form.type === "service" || form.category === "service";
  const showVehicleFields =
    !isRentalGarage && !isServiceType &&
    ["car", "project", "rental", "full_parts"].includes(form.type);
  const showPartsFields = form.type === "parts";
  const showSwapFields = form.type === "swap";
  const activeCategory = PARTS_CATEGORIES.find((c) => c.id === form.parts_category);

  return (
    <form onSubmit={submit} className="max-w-3xl mx-auto space-y-6 animate-fade-in" data-testid="create-listing">
      <PremiumLimitModal kind="photos" open={!!photoLimitHit} onClose={() => setPhotoLimitHit(0)} limit={photoLimitHit} />
      <button type="button" onClick={() => navigate(-1)} className="text-sm text-vehiq-muted hover:text-vehiq-gold inline-flex items-center gap-1">
        <ArrowLeft size={14} /> {t("common.back")}
      </button>
      <h1 className="vehiq-display text-4xl text-vehiq-text">{t("marketplace.create")}</h1>

      {/* Iter 40: garage picker moved to the TOP so users see it before
          having to fill title / make. Clicking a card prefills everything —
          title, make/model, year, mileage, description and photos. */}
      {vehicles.length > 0 && (
        <div className="vehiq-card p-5 space-y-3" data-testid="listing-from-garage">
          <div>
            <div className="vehiq-display text-lg text-vehiq-text">{i18n.t("lst.haveInGarage")}</div>
            <p className="text-xs text-vehiq-muted mt-1">{i18n.t("lst.pickVehicleHint")}</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {vehicles.map((v) => {
              const isSelected = form.vehicle_id === v.id;
              const cover = (Array.isArray(v.photos) && v.photos[v.cover_photo_index || 0]) || null;
              const coverUrl = resolveCover(v.cover_photo) || (typeof cover === "string" ? cover : cover?.url || cover?.thumbnail_url || null);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => prefill(v.id)}
                  className={`flex items-center gap-3 p-3 rounded border text-left transition-colors ${
                    isSelected
                      ? "border-vehiq-gold bg-vehiq-gold-dim"
                      : "border-vehiq-border hover:border-vehiq-gold"
                  }`}
                  data-testid={`listing-vehicle-card-${v.id}`}
                >
                  <div className="h-12 w-16 rounded overflow-hidden bg-vehiq-bg shrink-0">
                    {coverUrl ? (
                      <img
                        src={coverUrl}
                        alt=""
                        className="h-full w-full object-cover"
                        onError={(e) => { e.currentTarget.style.display = "none"; }}
                      />
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-vehiq-text truncate">
                      {v.make} {v.model}
                    </div>
                    <div className="text-[11px] text-vehiq-muted">
                      {v.year || ""}{v.year && v.mileage_current != null ? " · " : ""}
                      {v.mileage_current != null ? U.dist(v.mileage_current, withDistance(U.units, v.odometer_unit)) : ""}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          {form.vehicle_id && (
            <button
              type="button"
              onClick={() => { setGaragePhotos([]); setForm({ ...form, vehicle_id: "", make: "", model: "", year: "", mileage: "", title: "", description: "", photos: [] }); }}
              className="text-xs text-vehiq-muted hover:text-vehiq-gold underline"
              data-testid="listing-clear-vehicle"
            >
              {i18n.t("lst.clearPick")}
            </button>
          )}
        </div>
      )}

      <div className="vehiq-card p-6 space-y-4">
        <div>
          <label className="vehiq-overline mb-2 block">{t("marketplace.filterType")}</label>
          <select value={form.type} onChange={(e) => {
            const newType = e.target.value;
            let newCategory = form.category;
            if (newType === "rental") newCategory = form.category || "rental_car";
            else if (newType === "service") newCategory = "service";
            else newCategory = "";
            setForm({...form, type: newType, category: newCategory});
          }} className="vehiq-input" data-testid="listing-type">
            {LISTING_TYPES.filter((tp) => FORM_TYPES[tp.id] || tp.id === form.type).map((tp) => (
              <option key={tp.id} value={tp.id}>{FORM_TYPES[tp.id] ? t(`mp.types.${FORM_TYPES[tp.id]}`) : t(tp.labelKey)}</option>
            ))}
          </select>
        </div>
        <ListingTypeFields form={form} setForm={setForm} />

        {form.type === "rental" && (
          <div data-testid="listing-rental-category">
            <label className="vehiq-overline mb-2 block">{i18n.t("lst.whatRent")}</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { value: "rental_car", label: i18n.t("lst.rentCar") },
                { value: "rental_garage", label: i18n.t("lst.rentGarage") },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setForm({ ...form, category: opt.value })}
                  className={`text-left p-3 rounded border transition-colors ${
                    form.category === opt.value
                      ? "border-vehiq-gold bg-vehiq-gold-dim text-vehiq-text"
                      : "border-vehiq-border text-vehiq-muted hover:border-vehiq-gold hover:text-vehiq-text"
                  }`}
                  data-testid={`listing-cat-${opt.value}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Old select-based garage picker moved to a card grid above the
            form (Iter 40). Kept only the guard so nothing else on this
            file references it. */}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="vehiq-overline mb-2 block">{t("marketplace.title_field")}</label>
            <input required value={form.title} onChange={(e) => setForm({...form, title: e.target.value, title_manual: form.type === "parts" ? true : form.title_manual})} className="vehiq-input" data-testid="listing-title" />
            {form.type === "parts" && form.title_manual && (
              <button type="button" onClick={() => setForm({ ...form, title_manual: false })} className="text-xs text-vehiq-gold mt-1" data-testid="listing-title-restore">{t("mp.titleRestore")}</button>
            )}
          </div>
        </div>

        {showVehicleFields && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="listing-make-model">
            <div>
              <label className="vehiq-overline mb-2 block">{t("vehicle.make")}</label>
              <input list="cl-makes" value={form.make} onChange={(e) => setForm({...form, make: e.target.value, model: ""})} className="vehiq-input" data-testid="listing-make" />
              <datalist id="cl-makes">
                {MAKES.map(m => <option key={m} value={m} />)}
              </datalist>
            </div>
            <div>
              <label className="vehiq-overline mb-2 block">{t("vehicle.model")}</label>
              {modelOptions.length > 0 ? (
                <>
                  <input list={`cl-models-${form.make}`} value={form.model} onChange={(e) => setForm({...form, model: e.target.value})} className="vehiq-input" data-testid="listing-model" placeholder={t("marketplace.modelPlaceholder")} />
                  <datalist id={`cl-models-${form.make}`}>
                    {modelOptions.map((m) => <option key={m} value={m} />)}
                  </datalist>
                </>
              ) : (
                <input value={form.model} onChange={(e) => setForm({...form, model: e.target.value})} className="vehiq-input" data-testid="listing-model" />
              )}
            </div>
            {form.type === "full_parts" && (
              <div className="md:col-span-2">
                <GenerationPicker gens={forPartsGens} value={form.generations} onChange={(codes) => {
                  const sp = genSpan(forPartsGens, codes);
                  const y = Number(form.year);
                  setForm({ ...form, generations: codes, year: sp && !(y >= sp[0] && y <= sp[1]) ? "" : form.year });
                }} testId="listing-generation" />
              </div>
            )}
          </div>
        )}

        {/* Vehicle-specific fields */}
        {showVehicleFields && (
          <div className="space-y-4 pt-2 border-t border-vehiq-border" data-testid="listing-vehicle-fields">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="vehiq-overline mb-2 block">{t("vehicle.year")}</label>
                <input type="number" inputMode="numeric" min="1900" max="2030" value={form.year} onChange={(e) => setForm({...form, year: e.target.value})} className="vehiq-input" data-testid="listing-year" />
              </div>
              <div>
                <label className="vehiq-overline mb-2 block">{t("vehicle.mileage")}</label>
                <div className="flex gap-2">
                  <input type="number" inputMode="numeric" min="0" value={form.mileage} onChange={(e) => setForm({...form, mileage: e.target.value})} className="vehiq-input flex-1 min-w-0" data-testid="listing-mileage" />
                  <select value={form.mileage_unit || U.units.distance} onChange={(e) => setForm({ ...form, mileage_unit: e.target.value })} className="vehiq-input w-20" aria-label={t("vehicle.odometerIn")} data-testid="listing-mileage-unit">
                    <option value="km">km</option>
                    <option value="mile">mi</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="vehiq-overline mb-2 block">{t("marketplace.steeringLabel")}</label>
                <select value={form.steering} onChange={(e) => setForm({...form, steering: e.target.value})} className="vehiq-input" data-testid="listing-steering">
                  {STEERING_OPTIONS.map((s) => <option key={s.id} value={s.id}>{t(s.labelKey)}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="vehiq-overline mb-2 block">{t("marketplace.conditionLabel")}</label>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2" data-testid="listing-condition-group">
                {VEHICLE_CONDITIONS.map((c) => (
                  <label key={c.id} className={`flex items-center gap-2 px-3 py-2 rounded border cursor-pointer text-xs ${form.condition === c.id ? "border-vehiq-gold bg-vehiq-gold-dim text-vehiq-gold" : "border-vehiq-border text-vehiq-muted hover:text-vehiq-text"}`}>
                    <input type="radio" name="condition" value={c.id} checked={form.condition === c.id} onChange={(e) => setForm({...form, condition: e.target.value})} className="hidden" data-testid={`listing-cond-${c.id}`} />
                    <span>{t(c.labelKey)}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Parts category tree */}
        {showPartsFields && (
          <div className="space-y-3 pt-2 border-t border-vehiq-border" data-testid="listing-parts-fields">
            {/* Iter 54b — extended part fields */}
            <ListingFormPart form={form} setForm={setForm} />
          </div>
        )}

        {/* Swap — desired list */}
        {showSwapFields && (
          <div className="space-y-3 pt-2 border-t border-vehiq-border" data-testid="listing-swap-fields">
            <div className="flex items-center justify-between">
              <label className="vehiq-overline">{t("marketplace.lookingFor")}</label>
              <button type="button" onClick={addDesiredSwap} className="vehiq-btn-secondary text-xs inline-flex items-center gap-1" data-testid="add-desired-swap">
                <Plus size={12}/> {t("marketplace.addDesired")}
              </button>
            </div>
            {(form.desired_swaps || []).length === 0 && <div className="text-xs text-vehiq-muted">{t("marketplace.noDesired")}</div>}
            {(form.desired_swaps || []).map((d, i) => (
              <div key={i} className="vehiq-card border-vehiq-border p-3 grid grid-cols-1 md:grid-cols-5 gap-2 items-end" data-testid={`desired-swap-${i}`}>
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-vehiq-muted">{t("vehicle.make")}</label>
                  <input list="cl-makes" value={d.make || ""} onChange={(e) => updateDesiredSwap(i, { make: e.target.value, model: "" })} className="vehiq-input text-sm py-1.5" />
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-vehiq-muted">{t("vehicle.model")}</label>
                  <input list={`cl-d-models-${i}-${d.make}`} value={d.model || ""} onChange={(e) => updateDesiredSwap(i, { model: e.target.value })} className="vehiq-input text-sm py-1.5" />
                  {d.make && POPULAR_MODELS[d.make] && (
                    <datalist id={`cl-d-models-${i}-${d.make}`}>
                      {POPULAR_MODELS[d.make].map((m) => <option key={m} value={m} />)}
                    </datalist>
                  )}
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-vehiq-muted">{t("marketplace.yearFrom")}</label>
                  <input type="number" inputMode="numeric" value={d.year_from || ""} onChange={(e) => updateDesiredSwap(i, { year_from: parseInt(e.target.value) || null })} className="vehiq-input text-sm py-1.5" />
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-vehiq-muted">{t("marketplace.yearTo")}</label>
                  <input type="number" inputMode="numeric" value={d.year_to || ""} onChange={(e) => updateDesiredSwap(i, { year_to: parseInt(e.target.value) || null })} className="vehiq-input text-sm py-1.5" />
                </div>
                <div className="flex gap-1 items-end">
                  <select value={d.condition || "any"} onChange={(e) => updateDesiredSwap(i, { condition: e.target.value })} className="vehiq-input text-sm py-1.5 flex-1">
                    {SWAP_CONDITIONS.map((c) => <option key={c.id} value={c.id}>{t(c.labelKey)}</option>)}
                  </select>
                  <button type="button" onClick={() => removeDesiredSwap(i)} className="vehiq-btn-secondary !p-1.5" data-testid={`remove-desired-${i}`}><X size={12}/></button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div>
          <label className="vehiq-overline mb-2 block">{t("marketplace.description")}</label>
          <textarea value={form.description} placeholder={draftHint} onChange={(e) => setForm({...form, description: e.target.value})} className="vehiq-input" rows={6} data-testid="listing-description" />
          {draftHint && <div className="text-xs text-vehiq-muted mt-1" data-testid="listing-draft-hint">{draftHint}</div>}
          {form.type === "car" && <AiListingDescription vehicleId={form.vehicle_id} price={form.price} onResult={(d) => setForm((f) => ({ ...f, description: d }))} />}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {!(form.category === "rental_car" || form.category === "rental_garage" || isServiceType) && (
            <div>
              <label className="vehiq-overline mb-2 block">{t("marketplace.price")}</label>
              <MoneyInput amount={form.price} currency={form.currency} onAmount={(v) => setForm((f) => ({ ...f, price: v }))} onCurrency={(c) => setForm((f) => ({ ...f, currency: c }))} testId="listing-price" />
            </div>
          )}
          <div>
            <label className="vehiq-overline mb-2 block">{t("marketplace.filterLocation")}</label>
            <input value={form.location} onChange={(e) => setForm({...form, location: e.target.value})} className="vehiq-input" data-testid="listing-location" />
          </div>
          <div>
            <label className="vehiq-overline mb-2 block">{t("mp.country")}</label>
            <select value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="vehiq-input" data-testid="listing-country">
              {COUNTRIES.map((c) => <option key={c} value={c}>{t(`mp.countries.${c}`)}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className="vehiq-overline mb-2 block">{t("vehicle.photos")}</label>
          {/* Iter 52b: BulkPhotoUploader replaces the ad-hoc uploader.
              Provides drag-and-drop, multi-file, checkbox reuse of garage
              photos, and 10-photo cap. Photo processing (plate-cover +
              compression) happens inside the component. */}
          <BulkPhotoUploader
            photos={form.photos}
            onPhotosChange={(next) => setForm((prev) => ({ ...prev, photos: next }))}
            existingVehiclePhotos={garagePhotos}
            maxPhotos={lim && lim.unlimited ? 30 : (lim?.max_photos || 7)}
            testIdPrefix="listing-photos"
          />
        </div>
      </div>

      {(form.category === "rental_car" || form.category === "rental_garage") && (
        <div className="vehiq-card p-6 space-y-4" data-testid="listing-rental-fields">
          <div className="vehiq-overline">{i18n.t("lst.rentTerms")}</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.priceDay")}</label>
              <input
                type="number" inputMode="numeric" min="0" step="1" required
                value={form.rental.price_per_day}
                onChange={(e) => setForm({ ...form, rental: { ...form.rental, price_per_day: e.target.value } })}
                className="vehiq-input"
                data-testid="rental-price-day"
              />
            </div>
            <div>
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.priceWeek")}</label>
              <input
                type="number" inputMode="numeric" min="0" step="1"
                value={form.rental.price_per_week}
                onChange={(e) => setForm({ ...form, rental: { ...form.rental, price_per_week: e.target.value } })}
                className="vehiq-input"
                data-testid="rental-price-week"
              />
            </div>
            <div>
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.priceMonth")}</label>
              <input
                type="number" inputMode="numeric" min="0" step="1"
                value={form.rental.price_per_month}
                onChange={(e) => setForm({ ...form, rental: { ...form.rental, price_per_month: e.target.value } })}
                className="vehiq-input"
                data-testid="rental-price-month"
              />
            </div>
          </div>

          <div>
            <label className="vehiq-overline mb-2 block">{i18n.t("lst.availability")}</label>
            <input
              value={form.rental.availability_text}
              onChange={(e) => setForm({ ...form, rental: { ...form.rental, availability_text: e.target.value } })}
              placeholder={i18n.t("lst.egAvailability")}
              className="vehiq-input"
              data-testid="rental-availability"
            />
          </div>

          {form.category === "rental_car" && (
            <ListingFormRentalCar form={form} setForm={setForm} />
          )}

          {form.category === "rental_garage" && (
            <ListingFormRentalGarage form={form} setForm={setForm} />
          )}

          <div>
            <label className="vehiq-overline mb-2 block">{i18n.t("lst.renterReq")}</label>
            <textarea
              rows={2}
              value={form.rental.requirements}
              onChange={(e) => setForm({ ...form, rental: { ...form.rental, requirements: e.target.value } })}
              placeholder={i18n.t("lst.egRenterReq")}
              className="vehiq-input"
              data-testid="rental-requirements"
            />
          </div>

          <div>
            <label className="vehiq-overline mb-2 block">{i18n.t("lst.sellerType")}</label>
            <div className="flex gap-4">
              {[
                { v: "private", label: i18n.t("lst.private") },
                { v: "business", label: i18n.t("lst.business") },
              ].map((opt) => (
                <label key={opt.v} className="inline-flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="owner_type"
                    value={opt.v}
                    checked={form.rental.owner_type === opt.v}
                    onChange={(e) => setForm({ ...form, rental: { ...form.rental, owner_type: e.target.value } })}
                    data-testid={`rental-owner-${opt.v}`}
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          {form.rental.owner_type === "business" && (
            <div data-testid="rental-business-name-wrap">
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.companyName")}</label>
              <input
                value={form.rental.business_name}
                onChange={(e) => setForm({ ...form, rental: { ...form.rental, business_name: e.target.value } })}
                className="vehiq-input"
                data-testid="rental-business-name"
              />
            </div>
          )}
        </div>
      )}

      {isServiceType && (
        <div className="vehiq-card p-6 space-y-4" data-testid="listing-service-fields">
          <div className="vehiq-overline">{i18n.t("lst.serviceDetails")}</div>
          {/* Iter 54b — category selector */}
          <ListingFormService form={form} setForm={setForm} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.pricingType")}</label>
              <select
                value={form.service.pricing_type}
                onChange={(e) => setForm({ ...form, service: { ...form.service, pricing_type: e.target.value } })}
                className="vehiq-input"
                data-testid="service-pricing-type"
              >
                <option value="hourly">{i18n.t("lst.perHour")}</option>
                <option value="fixed">{i18n.t("lst.perJob")}</option>
                <option value="negotiable">{i18n.t("lst.byArrangement")}</option>
              </select>
            </div>
            <div>
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.priceFrom")}</label>
              <input
                type="number" inputMode="numeric" min="0" step="1"
                value={form.service.price_from}
                onChange={(e) => setForm({ ...form, service: { ...form.service, price_from: e.target.value } })}
                className="vehiq-input"
                data-testid="service-price-from"
                placeholder={i18n.t("lst.eg150")}
              />
            </div>
          </div>
          <div>
            <label className="vehiq-overline mb-2 block">{i18n.t("lst.area")}</label>
            <input
              value={form.service.coverage_area}
              onChange={(e) => setForm({ ...form, service: { ...form.service, coverage_area: e.target.value } })}
              placeholder={i18n.t("lst.egCoverage")}
              className="vehiq-input"
              data-testid="service-coverage"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.phone")}</label>
              <input
                type="tel"
                value={form.service.contact_phone}
                onChange={(e) => setForm({ ...form, service: { ...form.service, contact_phone: e.target.value } })}
                placeholder="+48 ..."
                className="vehiq-input"
                data-testid="service-phone"
              />
            </div>
            <div>
              <label className="vehiq-overline mb-2 block">{i18n.t("lst.email")}</label>
              <input
                type="email"
                value={form.service.contact_email}
                onChange={(e) => setForm({ ...form, service: { ...form.service, contact_email: e.target.value } })}
                className="vehiq-input"
                data-testid="service-email"
              />
            </div>
          </div>
          <div className="text-[11px] text-vehiq-muted">
            {i18n.t("lst.freeServiceNote")}
          </div>
        </div>
      )}

      <label className="flex items-start gap-2 text-sm text-vehiq-text cursor-pointer" data-testid="listing-promo-consent-label">
        <input type="checkbox" checked={!!form.promo_consent} onChange={(e) => setForm({ ...form, promo_consent: e.target.checked })} className="mt-1 h-4 w-4 accent-[#2B7FE8]" data-testid="listing-promo-consent" />
        <span>{t("lst.promoConsent")}</span>
      </label>

      <button type="submit" disabled={busy} className="vehiq-btn-primary" data-testid="listing-submit">{busy ? t("common.loading") : t("common.save")}</button>

      {limitModal && (
        <div className="fixed inset-0 z-50 bg-vehiq-bg/80 backdrop-blur-sm flex items-center justify-center p-4" data-testid="rental-limit-modal">
          <div className="vehiq-card p-8 max-w-md w-full space-y-4 border-vehiq-gold/40">
            <h2 className="vehiq-display text-2xl text-vehiq-text">{i18n.t("lst.freeLimit")}</h2>
            <p className="text-sm text-vehiq-muted">
              {limitModal === "service" ? (
                <Trans i18nKey="lst.limitService" components={{ b: <strong className="text-vehiq-text" /> }} />
              ) : (
                <Trans i18nKey="lst.limitRental" components={{ b: <strong className="text-vehiq-text" /> }} />
              )}
            </p>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLimitModal(false)}
                className="vehiq-btn-secondary flex-1"
                data-testid="rental-limit-close"
              >
                {i18n.t("lst.close")}
              </button>
              {/* Paczka 1 P4: płatności wyłączone — "Przejdź na Premium"
                 zastąpione nieklikalną etykietą "Wkrótce". */}
              <div
                className="flex-1 inline-flex items-center justify-center px-4 py-2 rounded border border-vehiq-border bg-vehiq-card text-vehiq-muted text-sm cursor-not-allowed select-none"
                aria-disabled="true"
                data-testid="rental-limit-upgrade-soon"
              >
                {i18n.t("lst.soon")}
              </div>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
