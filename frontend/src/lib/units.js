// Units & money (Paczka 13/14). Mileage is stored in km; money is stored as amount + currency, never converted.
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthContext";
import i18n from "@/i18n";

export const KM_PER_MILE = 1.609344;
export const CURRENCIES = ["PLN", "GBP", "EUR"];

export const defaultUnits = (lang) =>
  lang === "en" ? { distance: "mile", currency: "GBP" } : { distance: "km", currency: "PLN" };

export function getUnits(user, lang) {
  const base = defaultUnits(lang || user?.language);
  const u = user?.units || {};
  return {
    distance: u.distance === "mile" || u.distance === "mi" ? "mile" : u.distance === "km" ? "km" : base.distance,
    currency: CURRENCIES.includes(u.currency) ? u.currency : base.currency,
  };
}

const group = (n, sep) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);

export function fmtNumber(n, lang, dp = 0) {
  if (n == null || n === "" || isNaN(n)) return "—";
  const v = Number(n);
  const neg = v < 0 ? "-" : "";
  const [int, frac] = Math.abs(v).toFixed(dp).split(".");
  const out = lang === "en" ? group(int, ",") + (frac ? "." + frac : "") : group(int, "\u00a0") + (frac ? "," + frac : "");
  return neg + out;
}

export const kmToDisplay = (km, units) =>
  km == null || km === "" ? null : Math.round(units?.distance === "mile" ? Number(km) / KM_PER_MILE : Number(km));

export const displayToKm = (val, units) =>
  val == null || val === "" ? null : Math.round(units?.distance === "mile" ? Number(val) * KM_PER_MILE : Number(val));

export const distUnit = (units) => (units?.distance === "mile" ? "mi" : "km");

export function fmtDistance(km, units, lang) {
  if (km == null || km === "" || isNaN(km)) return "—";
  return `${fmtNumber(kmToDisplay(km, units), lang)} ${distUnit(units)}`;
}

const SYMBOL = { PLN: "zł", GBP: "£", EUR: "€" };

export function fmtMoney(amount, currency, lang, opts = {}) {
  if (amount == null || amount === "" || isNaN(amount)) return "—";
  const cur = CURRENCIES.includes(currency) ? currency : "PLN";
  const v = Number(amount);
  const dp = opts.dp ?? (Number.isInteger(Math.round(v * 100) / 100) ? 0 : 2);
  if (lang === "en") {
    const n = fmtNumber(Math.abs(v), "en", dp);
    const sign = v < 0 ? "-" : "";
    return cur === "PLN" ? `${sign}${n} zł` : `${sign}${SYMBOL[cur]}${n}`;
  }
  return `${fmtNumber(v, "pl", dp)} ${SYMBOL[cur]}`;
}

// {"PLN": 1250, "GBP": 300} → "1 250 zł + £300" (one sum per currency, never converted)
export function fmtMoneyTotals(totals, lang, fallbackCurrency = "PLN") {
  const entries = Object.entries(totals || {}).filter(([, v]) => v);
  if (!entries.length) return fmtMoney(0, fallbackCurrency, lang);
  return entries.map(([c, v]) => fmtMoney(v, c, lang, { dp: 0 })).join(" + ");
}

export function fmtDate(d, lang) {
  if (!d) return "—";
  const s = String(d).slice(0, 10);
  const [y, m, day] = s.split("-");
  if (!y || !m || !day) return s;
  return lang === "en" ? `${day}/${m}/${y}` : `${day}.${m}.${y}`;
}

// Paczka 15A #6/#7: odometer unit of a vehicle/listing ("km" | "mile") overrides the profile distance.
export const withDistance = (units, dist) => (dist === "mile" || dist === "mi" ? { ...units, distance: "mile" } : dist === "km" ? { ...units, distance: "km" } : units);

// "62,000 mi (99,779 km)" — viewer's unit first, original odometer unit in brackets when different.
export function fmtDistanceDual(km, viewerUnits, originalDist, lang) {
  const main = fmtDistance(km, viewerUnits, lang);
  if (!originalDist || km == null || km === "" || withDistance(viewerUnits, originalDist).distance === viewerUnits.distance) return main;
  return `${main} (${fmtDistance(km, withDistance(viewerUnits, originalDist), lang)})`;
}

export function useUnits(vehicle) {
  const { user } = useAuth() || {};
  const { i18n } = useTranslation();
  const lang = (i18n.language || "pl").startsWith("en") ? "en" : "pl";
  const profileUnits = getUnits(user, lang);
  const units = withDistance(profileUnits, vehicle?.odometer_unit);
  return {
    units, lang, currency: units.currency, unit: distUnit(units),
    dist: (km, u = units) => fmtDistance(km, u, lang),
    money: (amount, cur, opts) => fmtMoney(amount, cur || units.currency, lang, opts),
    totals: (t, fallback) => fmtMoneyTotals(t, lang, fallback || units.currency),
    date: (d) => fmtDate(d, lang),
    num: (n, dp) => fmtNumber(n, lang, dp),
    toKm: (v) => displayToKm(v, units),
    fromKm: (km) => kmToDisplay(km, units),
    profile: profileUnits,
    distProfile: (km) => fmtDistance(km, profileUnits, lang),
    dual: (km, originalDist) => fmtDistanceDual(km, profileUnits, originalDist, lang),
  };
}

// Non-hook helper for small list cards: current UI language.
export const curLang = () => ((i18n.language || "pl").startsWith("en") ? "en" : "pl");
export const moneyNow = (amount, currency, opts) => fmtMoney(amount, currency, curLang(), opts);
