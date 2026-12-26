import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import api from "@/lib/api";

// Paczka 21: public admin switches (sections, founding counter, blog dates, social links). Fetched once per page load.
let cache = null;
let pending = null;
const load = () => {
  if (!pending) pending = api.get("/cms/settings/public").then((r) => (cache = r.data.settings || {})).catch(() => (cache = {}));
  return pending;
};

export const SECTION_PATHS = { rentals: ["/wynajem", "/rentals"], swaps: ["/zamiany"], services: ["/services"], events: ["/events"] };
export const SOCIAL_KEYS = ["instagram", "facebook", "linkedin", "x", "youtube", "tiktok"];

export function useSiteSettings() {
  const [s, setS] = useState(cache);
  useEffect(() => { if (!cache) load().then(setS); }, []);
  const on = (k) => String((s || {})[k]).toLowerCase() === "true";
  const sections = Object.fromEntries(Object.keys(SECTION_PATHS).map((k) => [k, on(`section_${k}_enabled`)]));
  const hiddenPath = (to) => Object.entries(SECTION_PATHS).some(([k, ps]) => !sections[k] && ps.some((p) => to === p || to.startsWith(`${p}/`)));
  return { ready: !!s, settings: s || {}, on, sections, hiddenPath };
}

// Section switched off → direct URL redirects (events → home, others → marketplace).
export function SectionGate({ section, children }) {
  const { ready, sections } = useSiteSettings();
  if (!ready) return null;
  if (!sections[section]) return <Navigate to={section === "events" ? "/" : "/marketplace"} replace />;
  return children;
}
