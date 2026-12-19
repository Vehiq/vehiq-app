// Shared vocabularies: vehicle form, marketplace forms/filters, parts catalogue (Paczka 14).
export const ALL_MAKES = [
  "Alfa Romeo", "Aston Martin", "Audi", "Bentley", "BMW", "Bugatti", "Buick",
  "Cadillac", "Chevrolet", "Chrysler", "Citroën", "Dacia", "Daewoo", "Ferrari",
  "Fiat", "Ford", "Genesis", "Honda", "Hyundai", "Infiniti", "Jaguar", "Jeep",
  "Kia", "Lamborghini", "Land Rover", "Lexus", "Maserati", "Mazda", "McLaren",
  "Mercedes-Benz", "MG", "MINI", "Mitsubishi", "Nissan", "Opel", "Peugeot",
  "Porsche", "RAM", "Renault", "Rolls-Royce", "SEAT", "Skoda", "Smart",
  "Subaru", "Suzuki", "Tesla", "Toyota", "Volkswagen", "Volvo",
];

export const FUEL_OPTIONS = [
  "petrol_95", "petrol_98", "diesel", "lpg", "cng",
  "hybrid", "hybrid_plugin", "electric", "hydrogen",
];

export const LISTING_TYPES = ["vehicle", "part", "for_parts", "project"];
export const PART_CATEGORIES = ["engine", "timing", "fuel_system", "ignition", "cooling", "exhaust", "clutch_gearbox", "driveline",
  "suspension", "steering", "brakes", "wheels", "body", "lighting", "interior", "electrics", "air_con", "filters", "other"];
export const WORKING_PARTS = ["engine", "gearbox", "electrics", "suspension", "body", "interior"];
export const TRANSMISSIONS = ["manual", "automatic"];
export const BODY_TYPES = ["sedan", "hatchback", "estate", "suv", "coupe", "convertible", "van", "pickup", "other"];
export const PART_CONDITIONS = ["new", "used", "refurbished"];
export const DOCUMENTS = ["registered", "unregistered", "unclear"];
export const COUNTRIES = ["PL", "GB", "DE", "IE", "FR", "NL", "CZ", "LT", "UA"];
export const SORTS = ["newest", "price_asc", "price_desc", "mileage_asc"];
export const RADII = [5, 10, 25, 50, 100];
// Paczka 16 B3: viewer's home country — the domain decides (.pl → PL, .com → GB); the UI language otherwise.
export const userCountry = (lang) => {
  const h = (typeof window !== "undefined" && window.location.hostname) || "";
  if (h === "sharago.pl" || h.endsWith(".sharago.pl")) return "PL";
  if (h === "sharago.com" || h.endsWith(".sharago.com")) return "GB";
  return lang === "en" ? "GB" : "PL";
};
// Two-letter code → flag emoji (regional indicators).
export const countryFlag = (cc) => (cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");
export const normModel = (m) => String(m || "").trim().replace(/\s+/g, " ").replace(/^./, (c) => c.toUpperCase());

// Paczka 18: singular type label for badges / listing meta ("Pojazd", "Część"…); legacy types fall back.
const CANON = { car: "vehicle", parts: "part", full_parts: "for_parts" };
export const typeLabel = (type, t) => {
  const c = CANON[type] || type;
  return t(`mp.typeOne.${c}`, { defaultValue: t(`marketplace.types.${type}`, { defaultValue: type }) });
};
