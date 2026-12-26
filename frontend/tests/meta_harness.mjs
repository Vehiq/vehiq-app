// Paczka 24A test harness: runs the Vercel middleware locally for given URLs + User-Agent; prints the meta tags as JSON.
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => (String(u).endsWith("/index.html") ? Promise.resolve(new Response(html, { status: 200 })) : realFetch(u, o));
const { default: middleware } = await import("../middleware.js");
const { roundInterval } = await import("../src/lib/roundInterval.js");
const [, , uaArg, ...urls] = process.argv;
const out = { rounding: [roundInterval(9321, "mi"), roundInterval(24855, "mi"), roundInterval(15000, "km"), roundInterval(14400, "km")] };
for (const url of urls) {
  const res = await middleware(new Request(url, { headers: { "user-agent": uaArg } }));
  const body = res ? await res.text() : html;
  const tag = (re) => (body.match(re) || [])[1] || null;
  out[url] = {
    status: res ? res.status : 200,
    html_lang: tag(/<html lang="([^"]+)"/),
    title: tag(/<title>([^<]*)<\/title>/),
    description: tag(/<meta name="description" content="([^"]*)"/),
    og_title: tag(/<meta property="og:title" content="([^"]*)"/),
    og_description: tag(/<meta property="og:description" content="([^"]*)"/),
    og_image: tag(/<meta property="og:image" content="([^"]*)"/),
    og_locale: tag(/<meta property="og:locale" content="([^"]*)"/),
    og_site_name: tag(/<meta property="og:site_name" content="([^"]*)"/),
    twitter_title: tag(/<meta name="twitter:title" content="([^"]*)"/),
    twitter_description: tag(/<meta name="twitter:description" content="([^"]*)"/),
    twitter_image: tag(/<meta name="twitter:image" content="([^"]*)"/),
  };
}
console.log(JSON.stringify(out));
