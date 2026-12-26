// Paczka 26: "Już wkrótce" mode for the Vercel middleware (edge). SITE_MODE=coming_soon switches it on; missing = live.
// Allowed: "/" (static screen), legal pages, robots.txt, sitemap.xml, /admin-wejscie. Everything else → 302 "/".
const LEGAL = ["terms-of-service", "privacy-policy", "cookie-policy", "marketplace-terms", "contact", "polityka-cookies"];
const COOKIE = "sg_admin_preview";
const TTL_S = 12 * 3600;
const SITE = { pl: "https://sharago.pl", en: "https://sharago.com" };

export const siteMode = () => ((process.env.SITE_MODE || "live").trim().toLowerCase() === "coming_soon" ? "coming_soon" : "live");

const previewKey = () => {
  const k = process.env.ADMIN_PREVIEW_KEY || "";
  return k.length >= 32 ? k : null; // shorter or missing key → admin entry switched off
};

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const safeEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

// The cookie is a signed expiry (never the key itself).
export async function hasAdminPreview(request) {
  const key = previewKey();
  if (!key) return false;
  const raw = (request.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return false;
  const [exp, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!exp || !sig || Number(exp) * 1000 < Date.now()) return false;
  return safeEqual(sig, await hmac(key, `sharago-admin-preview:${exp}`));
}

const redirectHome = (extra = {}) => new Response(null, { status: 302, headers: { location: "/", "cache-control": "no-store", ...extra } });

const TEXT = {
  pl: {
    title: "Sharago już wkrótce", lead: "Porządkujemy serwis, zanim ruszymy na dobre. Garaż, historia serwisowa i giełda wrócą po zakończeniu prac.",
    small: "Masz konto? Jeśli chcesz dostać swoje dane albo usunąć konto, napisz:",
    links: [["terms-of-service", "Regulamin"], ["privacy-policy", "Polityka prywatności"], ["cookie-policy", "Cookies"], ["contact", "Kontakt"]],
    desc: "Sharago – garaż online, historia serwisowa i giełda – wkrótce wraca. Porządkujemy serwis przed pełnym startem.",
  },
  en: {
    title: "Sharago is coming soon", lead: "We're getting everything in order before the full launch. Your garage, service history and marketplace will be back once we're done.",
    small: "Have an account? To get a copy of your data or delete your account, email",
    links: [["terms-of-service", "Terms"], ["privacy-policy", "Privacy policy"], ["cookie-policy", "Cookies"], ["contact", "Contact"]],
    desc: "Sharago – online garage, service history and marketplace – is coming back soon. We're getting everything in order before the full launch.",
  },
};

export function comingSoonHtml(lang) {
  const t = TEXT[lang] || TEXT.pl;
  const site = SITE[lang] || SITE.pl;
  const img = `${site}/${lang === "en" ? "og-en.jpg" : "og-pl.jpg"}`;
  const links = t.links.map(([s, l]) => `<a href="/legal/${s}">${l}</a>`).join("");
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${t.title}</title>
<meta name="description" content="${t.desc}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Sharago" />
<meta property="og:locale" content="${lang === "en" ? "en_GB" : "pl_PL"}" />
<meta property="og:url" content="${site}/" />
<meta property="og:title" content="${t.title}" />
<meta property="og:description" content="${t.desc}" />
<meta property="og:image" content="${img}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${t.title}" />
<meta name="twitter:description" content="${t.desc}" />
<meta name="twitter:image" content="${img}" />
<link rel="icon" href="/favicon.png" />
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{background:#0A0E16;color:#E8EDF5;font-family:"DM Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;display:flex;flex-direction:column;min-height:100svh}
main{flex:1;display:flex;flex-direction:column;justify-content:center;max-width:640px;margin:0 auto;padding:32px 24px}
img.logo{height:44px;width:auto;align-self:flex-start;margin-bottom:36px}
h1{font-size:clamp(30px,7vw,46px);line-height:1.1;margin:0 0 18px;letter-spacing:-.02em;color:#fff}
.bar{width:56px;height:4px;border-radius:2px;background:#2B7FE8;margin-bottom:22px}
p.lead{font-size:clamp(16px,4.2vw,19px);line-height:1.55;margin:0 0 22px;color:#C9D3E0}
p.small{font-size:14px;line-height:1.5;margin:0;color:#8A96A8}
a{color:#2B7FE8;text-decoration:none}a:hover{text-decoration:underline}
footer{display:flex;flex-wrap:wrap;gap:8px 22px;justify-content:center;padding:18px 24px 24px;font-size:13px;border-top:1px solid #1A2232}
footer a{color:#8A96A8}
</style>
</head>
<body data-testid="coming-soon">
<main>
<img class="logo" src="/logo-wordmark.png" alt="Sharago" width="191" height="44" />
<div class="bar"></div>
<h1>${t.title}</h1>
<p class="lead">${t.lead}</p>
<p class="small">${t.small} <a href="mailto:kontakt@sharago.com">kontakt@sharago.com</a></p>
</main>
<footer>${links}</footer>
</body>
</html>`;
}

// Returns a Response to send, or null to continue with the normal page (legal pages, admin with preview cookie).
export async function comingSoon(request, url, lang) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path === "/admin-wejscie") {
    const key = previewKey();
    const given = url.searchParams.get("key") || "";
    if (!key || !safeEqual(given, key)) return redirectHome();
    const exp = Math.floor(Date.now() / 1000) + TTL_S;
    const value = `${exp}.${await hmac(key, `sharago-admin-preview:${exp}`)}`;
    return redirectHome({ "set-cookie": `${COOKIE}=${value}; Path=/; Max-Age=${TTL_S}; HttpOnly; Secure; SameSite=Lax` });
  }
  if (await hasAdminPreview(request)) return null;
  if (path === "/robots.txt") {
    return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${SITE[lang] || SITE.pl}/sitemap.xml\n`,
      { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  if (path === "/sitemap.xml") {
    const base = SITE[lang] || SITE.pl;
    const urls = ["/", ...LEGAL.filter((s) => s !== "polityka-cookies").map((s) => `/legal/${s}`)];
    const body = urls.map((u) => `<url><loc>${base}${u}</loc></url>`).join("");
    return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`,
      { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "no-store" } });
  }
  if (path === "/") {
    return new Response(request.method === "HEAD" ? null : comingSoonHtml(lang), {
      status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const m = path.match(/^\/legal\/([a-z0-9-]+)$/);
  if (m && LEGAL.includes(m[1]) && (request.method === "GET" || request.method === "HEAD")) return null;
  return redirectHome();
}
