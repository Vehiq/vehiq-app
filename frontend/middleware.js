// Vercel Routing Middleware: per-URL meta tags + hreflang (sharago.pl PL, sharago.com EN), <html lang> per host, real 404 status.
import { ROUTES, ADMIN_PREFIX, findRoute } from "./src/routes/paths.js";
import { pageSeo, blogPostSeo, entitySeo, fallbackSeo, DEFAULT_OG_IMAGE, DEFAULT_OG_IMAGE_EN } from "./src/seo/pages.js";
import { siteMode, comingSoon, hasAdminPreview } from "./src/comingSoon.js";

export const config = {
  matcher: ["/((?!api/|assets/|.*\\..*).*)", "/robots.txt", "/sitemap.xml"],
};

const HOSTS = { "sharago.pl": "pl", "sharago.com": "en", "www.sharago.com": "en" };
const API_TIMEOUT_MS = 2500;
const ROBOTS_EN = "User-agent: *\nAllow: /\n\nSitemap: https://sharago.com/sitemap.xml\n";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function apiStatus(path) {
  const base = (process.env.REACT_APP_BACKEND_URL || "").replace(/\/$/, "");
  if (!base) return { status: 0, data: null };
  try {
    const r = await fetch(`${base}/api${path}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    return { status: r.status, data: r.ok ? await r.json() : null };
  } catch {
    return { status: 0, data: null };
  }
}

export function applyHead(html, { lang, seo, noindex }) {
  let out = html.replace(/<html lang="[^"]*"/, `<html lang="${lang}"`);
  if (seo) {
    out = out
      .replace(/<title>[\s\S]*?<\/title>\s*/, "")
      .replace(/<meta name="(?:title|description)"[^>]*>\s*/g, "")
      .replace(/<meta property="og:(?:url|title|description|image|type|site_name)"[^>]*>\s*/g, "")
      .replace(/<meta name="twitter:[^"]+"[^>]*>\s*/g, "")
      .replace(/<link rel="canonical"[^>]*>\s*/g, "")
      .replace(/<link rel="alternate" hreflang="[^"]*"[^>]*>\s*/g, "")
      .replace(/<meta property="og:locale" content="[^"]*"/, `<meta property="og:locale" content="${seo.locale}"`);
    if (seo.image !== DEFAULT_OG_IMAGE && seo.image !== DEFAULT_OG_IMAGE_EN) out = out.replace(/<meta property="og:image:(?:width|height)"[^>]*>\s*/g, "");
    const ogTitle = seo.ogTitle || seo.title;
    const tags = [
      `<title>${esc(seo.title)}</title>`,
      `<meta name="description" content="${esc(seo.description)}" />`,
      `<link rel="canonical" href="${esc(seo.url)}" />`,
      `<meta property="og:type" content="${esc(seo.type)}" />`,
      `<meta property="og:site_name" content="Sharago" />`,
      `<meta property="og:url" content="${esc(seo.url)}" />`,
      `<meta property="og:title" content="${esc(ogTitle)}" />`,
      `<meta property="og:description" content="${esc(seo.description)}" />`,
      `<meta property="og:image" content="${esc(seo.image)}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${esc(ogTitle)}" />`,
      `<meta name="twitter:description" content="${esc(seo.description)}" />`,
      `<meta name="twitter:image" content="${esc(seo.image)}" />`,
      ...seo.alternates.map((a) => `<link rel="alternate" hreflang="${a.hreflang}" href="${esc(a.href)}" />`),
    ];
    out = out.replace("</head>", `    ${tags.join("\n    ")}\n  </head>`);
  }
  if (noindex) out = out.replace("</head>", `    <meta name="robots" content="${noindex}" />\n  </head>`);
  return out;
}

// Returns { status, seo } for a path in the host's language.
export async function resolvePage(pathname, lang) {
  const route = findRoute(pathname);
  if (!route) return { status: 404, seo: null };
  if (route.pattern === ROUTES.blogPost) {
    const { status, data } = await apiStatus(`/blog/${encodeURIComponent(route.params.slug)}`);
    if (status === 404) return { status: 404, seo: null };
    return { status: 200, seo: blogPostSeo(route.params.slug, data, lang) };
  }
  const en = lang === "en";
  // Paczka 24A: car page, short link /v/… and service-book link /historia/{token} — title "1935 Austin 7 Ruby – Sharago" in the host's language.
  const carSeo = (path, v) => {
    const km = v.mileage_current ? (en ? `${Math.round(Number(v.mileage_current) / 1.609344).toLocaleString("en-GB")} mi` : `${Number(v.mileage_current).toLocaleString("pl-PL")} km`) : null;
    return entitySeo(path, {
      title: [v.year, v.make, v.model].filter(Boolean).join(" "),
      description: [v.year, km, v.fuel].filter(Boolean).join(" · ") || (en ? "Car in a Sharago garage" : "Auto w garażu Sharago"),
      image: v.cover_photo || (v.photos || [])[0], dash: true,
    }, lang);
  };
  if (route.pattern === ROUTES.publicVehicle) {
    const slug = route.params.slug;
    const { status, data: v } = await apiStatus(`/vehicles/public/by-slug/${encodeURIComponent(slug)}`);
    if (status === 404) return { status: 404, seo: null };
    if (status !== 200 || !v) return { status: 200, seo: null }; // Paczka 22: private / archived → no car data in meta
    return { status: 200, seo: carSeo(`/vehicles/${slug}`, v) };
  }
  if (route.pattern === ROUTES.vehicleShort) {
    const { status, data: s } = await apiStatus(`/vehicles/short/${encodeURIComponent(route.params.shortId)}`);
    if (status !== 200 || !s?.slug || s.limited) return { status: 200, seo: null };
    const { status: st, data: v } = await apiStatus(`/vehicles/public/by-slug/${encodeURIComponent(s.slug)}`);
    return { status: 200, seo: st === 200 && v ? carSeo(`/vehicles/${s.slug}`, v) : null };
  }
  if (route.pattern === ROUTES.publicHistory) {
    const { status, data: v } = await apiStatus(`/vehicles/historia/${encodeURIComponent(route.params.token)}`);
    const seo = status === 200 && v?.public ? carSeo(`/historia/${route.params.token}`, v) : null; // private car → no car data
    return { status: 200, seo: seo && { ...seo, alternates: [] } };
  }
  if (route.pattern === ROUTES.publicProfile) {
    const slug = route.params.slug;
    const { status, data } = await apiStatus(`/users/${encodeURIComponent(slug)}`);
    if (status === 404) return { status: 404, seo: null };
    if (status !== 200 || !data) return { status: 200, seo: null };
    const n = (data.vehicles || []).length;
    const first = (data.vehicles || []).find((x) => x.cover_photo);
    return { status: 200, seo: entitySeo(`/u/${slug}`, {
      title: en ? `${data.card?.name || "Driver"} on Sharago` : `${data.card?.name || "Kierowca"} w Sharago`,
      description: en ? `${n} public car(s) in the garage` : `Auta w garażu: ${n}`,
      image: first?.cover_photo,
    }, lang) };
  }
  if (route.pattern === ROUTES.listing && !["new", "mine", "messages"].includes(route.params.id)) {
    const { status, data: l } = await apiStatus(`/marketplace/listings/${encodeURIComponent(route.params.id)}`);
    // Paczka 18: ended / deleted listing → the SPA shows "no longer available"; never indexed.
    if (status === 404 || status === 410) return { status: 404, seo: null };
    if (!l) return { status: 200, seo: null };
    const ph = (l.photos || [])[0];
    const img = typeof ph === "string" ? ph : ph?.url || ph?.full || ph?.thumb;
    return { status: 200, seo: entitySeo(`/marketplace/${l.id}`, {
      title: `${l.title}${l.price ? ` – ${Number(l.price).toLocaleString(en ? "en-GB" : "pl-PL")} ${l.currency || (en ? "GBP" : "PLN")}` : ""}`,
      description: (l.description || "").slice(0, 180),
      image: img, dash: true,
    }, lang) };
  }
  if (route.pattern === ROUTES.workshop) {
    const slug = route.params.slug;
    const { status, data: b } = await apiStatus(`/business/${encodeURIComponent(slug)}`);
    if (status === 404) return { status: 404, seo: null };
    if (!b) return { status: 200, seo: null };
    const kind = b.type === "dealer" ? (en ? "Car dealer" : "Komis / dealer") : (en ? "Car workshop" : "Warsztat samochodowy");
    return { status: 200, seo: entitySeo(`/warsztaty/${slug}`, {
      title: `${b.name}${b.city ? ` – ${b.city}` : ""} | ${kind}`,
      description: (b.description || [kind, b.city, (b.specializations || []).slice(0, 4).join(", ")].filter(Boolean).join(" · ")).slice(0, 180),
      image: b.logo_url || undefined,
    }, lang) };
  }
  if (route.pattern === ROUTES.legal) {
    const { status } = await apiStatus(`/legal/${encodeURIComponent(route.params.slug)}`);
    return { status: status === 404 ? 404 : 200, seo: null };
  }
  const path = pathname.replace(/\/+$/, "") || "/";
  return { status: 200, seo: pageSeo(path.toLowerCase(), lang) };
}

export default async function middleware(request) {
  const url = new URL(request.url);
  // Paczka 26: SITE_MODE=coming_soon → static "coming soon" screen; only legal pages (+ admin with a preview cookie) pass.
  let comingSoonLegal = false;
  if (siteMode() === "coming_soon") {
    const gate = await comingSoon(request, url, HOSTS[url.hostname] || "pl");
    if (gate) return gate;
    comingSoonLegal = !(await hasAdminPreview(request));
  }
  if (request.method !== "GET" && request.method !== "HEAD") return;
  const lang = HOSTS[url.hostname];
  if (!lang) return;
  if (url.pathname === "/robots.txt") {
    if (lang !== "en") return;
    return new Response(ROBOTS_EN, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
  }

  const isAdmin = url.pathname.toLowerCase().startsWith(ADMIN_PREFIX);
  const resolved = isAdmin ? { status: 200, seo: null } : await resolvePage(url.pathname, lang);
  const status = resolved.status;
  // Paczka 24A: no page-specific data (private car, API timeout, unknown public path) → home texts in the host's language.
  const seo = resolved.seo || (!isAdmin && status === 200 ? fallbackSeo(url.pathname.replace(/\/+$/, "") || "/", lang) : null);
  const robots = isAdmin ? "noindex, nofollow" : status === 404 ? "noindex" : "";

  const indexRes = await fetch(new URL("/index.html", url.origin));
  if (!indexRes.ok) return;
  let html = applyHead(await indexRes.text(), { lang, seo, noindex: robots });
  if (comingSoonLegal) html = html.replace("</head>", '<meta name="sharago-site-mode" content="coming_soon" />\n</head>');
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": comingSoonLegal ? "no-store" : "public, max-age=0, must-revalidate",
  };
  if (robots) headers["x-robots-tag"] = robots;
  return new Response(request.method === "HEAD" ? null : html, { status, headers });
}
