// Shared labels for raw keys (service types, fuels) — one dictionary for forms, public pages, PDF, business panel.
import i18n from "@/i18n";

export const SERVICE_TYPE_KEYS = [
  "oil_change", "timing_belt", "brake_pads", "brake_discs", "tires",
  "inspection", "insurance", "battery", "suspension", "repair", "modification", "other",
];
// Paczka 16 B4: purchase & paperwork costs (date + amount + currency, mileage optional).
export const PURCHASE_TYPE_KEYS = [
  "transport", "excise", "import_duty", "registration_fees", "registration_inspection", "doc_translation", "purchase_insurance", "formal_other",
];

// Legacy / free-text keys found in the database → canonical type (Paczka 14 B2).
const TYPE_ALIASES = {
  brakes: "brake_pads", hamulce: "brake_pads", maintenance: "other", "oil change": "oil_change", oil: "oil_change",
  mot: "inspection", przeglad: "inspection", planned: "modification", service: "other",
};
const FUEL_ALIASES = { petrol: "petrol_95", benzyna: "petrol_95", gas: "lpg" };

export const normalizeServiceType = (k) => {
  const key = String(k || "").trim();
  return TYPE_ALIASES[key.toLowerCase()] || key || "other";
};

// Timeline filter groups (Paczka 14 B5e).
export const TYPE_GROUPS = {
  service: ["oil_change", "timing_belt", "battery", "tires", "other"],
  repairs: ["brake_pads", "brake_discs", "suspension", "repair"],
  modifications: ["modification"],
  inspections: ["inspection", "insurance"],
  purchase: PURCHASE_TYPE_KEYS,
};
export const groupOfType = (k) => Object.keys(TYPE_GROUPS).find((g) => TYPE_GROUPS[g].includes(normalizeServiceType(k))) || "service";

export const humanizeKey = (k) => {
  const s = String(k || "").replace(/[_-]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "—";
};

const tr = (ns, key, lng) => {
  if (!key) return "—";
  const full = `${ns}.${key}`;
  return i18n.exists(full, lng ? { lng } : undefined) ? i18n.t(full, lng ? { lng } : undefined) : humanizeKey(key);
};

export const serviceTypeLabel = (key, lng) => tr("serviceTypes", normalizeServiceType(key), lng);
export const fuelLabel = (key, lng) => tr("vehicle.fuels", FUEL_ALIASES[String(key || "").toLowerCase()] || key, lng);

export const editedLabel = (iso, lng) => {
  if (!iso) return null;
  const en = (lng || i18n.language || "pl").startsWith("en");
  const d = new Date(iso).toLocaleDateString(en ? "en-GB" : "pl-PL", { day: "2-digit", month: "2-digit", year: "numeric" });
  return i18n.t("history.editedOn", { date: d, lng: en ? "en" : "pl" });
};
