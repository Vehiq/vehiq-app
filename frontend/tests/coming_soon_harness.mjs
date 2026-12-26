// Paczka 26 test harness: runs the Vercel middleware in SITE_MODE=coming_soon (env from the caller) and prints results.
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => (String(u).endsWith("/index.html") ? Promise.resolve(new Response(html, { status: 200 })) : realFetch(u, o));
const { default: middleware } = await import("../middleware.js");
const key = process.argv[2];

async function hit(url, headers = {}) {
  const res = await middleware(new Request(url, { headers, redirect: "manual" }));
  if (!res) return { status: "pass", body: "", set_cookie: null };
  const body = await res.text();
  const urls = [...body.matchAll(/(?:src|href|content)="([^"]+)"/g)].map((m) => m[1]).filter((u) => /^(https?:)?\/\//.test(u));
  return { status: res.status, location: res.headers.get("location"), set_cookie: res.headers.get("set-cookie"), body, urls };
}

const out = {};
for (const host of ["https://sharago.pl", "https://sharago.com"]) out[host + "/"] = await hit(host + "/");
const ten = ["/v/abcd1234", "/vehicles/audi-rs4", "/historia/tok123", "/marketplace", "/marketplace/abc", "/forum",
  "/login", "/register", "/demo", "/garage"];
for (const p of ten) out[p] = { ...(await hit("https://sharago.pl" + p)), kind: "redirect" };
out.legal_pl = await hit("https://sharago.pl/legal/privacy-policy");
out.legal_en = await hit("https://sharago.com/legal/terms-of-service");
out.sitemap = await hit("https://sharago.pl/sitemap.xml");
out.no_key = await hit("https://sharago.pl/admin-wejscie");
out.bad_key = await hit("https://sharago.pl/admin-wejscie?key=" + "x".repeat(40));
out.good_key = await hit("https://sharago.pl/admin-wejscie?key=" + key);
const cookie = (out.good_key.set_cookie || "").split(";")[0];
out.with_cookie_garage = await hit("https://sharago.pl/garage", { cookie });
out.fake_cookie_garage = await hit("https://sharago.pl/garage", { cookie: "sg_admin_preview=9999999999.deadbeef" });
process.env.SITE_MODE = "live";
out.live_home = await hit("https://sharago.pl/");
console.log(JSON.stringify(out));
