// Per-URL SEO for sharago.pl (PL) and sharago.com (EN): shared by /middleware.js and React pages.
import { ROUTES } from "../routes/paths.js";

export const SITE_URL = "https://sharago.pl";
export const SITE_URL_EN = "https://sharago.com";
export const DEFAULT_OG_IMAGE = "https://sharago.pl/og-pl.jpg"; // Paczka 24A: slogan images per language
export const DEFAULT_OG_IMAGE_EN = "https://sharago.com/og-en.jpg";

export const SEO_PL = {
  [ROUTES.home]: {
    title: "Sharago – Buduj. Naprawiaj. Sprzedawaj. Historia zostaje.",
    description: "Twój darmowy garaż online – historia serwisowa, przypomnienia o przeglądzie i OC oraz giełda dla ludzi od aut.",
  },
  [ROUTES.blog]: {
    title: "Blog Sharago – porady dla kierowców",
    description: "Serwis, koszty utrzymania auta, kupno i sprzedaż, projekty garażowe.",
  },
  [ROUTES.forWorkshops]: {
    title: "Elektroniczna historia serwisowa dla warsztatów | Sharago",
    description: "Dodawaj wpisy serwisowe klientów i zyskaj powracających klientów. Rejestracja warsztatu bezpłatna.",
  },
  [ROUTES.workshops]: {
    title: "Znajdź warsztat samochodowy | Sharago",
    description: "Sprawdzone warsztaty w Twojej okolicy.",
  },
  [ROUTES.forum]: {
    title: "Forum motoryzacyjne | Sharago",
    description: "Porady, recenzje i rozmowy o motoryzacji.",
  },
  [ROUTES.marketplace]: {
    title: "Giełda samochodowa | Sharago",
    description: "Kup, sprzedaj, wynajmij lub wymień auto z udokumentowaną historią serwisową.",
  },
  [ROUTES.events]: {
    title: "Wydarzenia motoryzacyjne | Sharago",
    description: "Zloty, spoty i wydarzenia dla kierowców.",
  },
};

export const SEO_EN = {
  [ROUTES.home]: {
    title: "Sharago – Build it. Fix it. Sell it. Keep the story.",
    description: "Your free online garage – service history, MOT & insurance reminders and a marketplace for car people.",
  },
  [ROUTES.blog]: {
    title: "Sharago Blog – tips for drivers",
    description: "Servicing, running costs, buying and selling cars, garage projects.",
  },
  [ROUTES.forWorkshops]: {
    title: "Digital service history for workshops | Sharago",
    description: "Add service records for your customers and win repeat business. Free workshop sign-up.",
  },
  [ROUTES.workshops]: {
    title: "Find a car workshop | Sharago",
    description: "Trusted workshops near you.",
  },
  [ROUTES.forum]: {
    title: "Car forum | Sharago",
    description: "Advice, reviews and conversations about cars.",
  },
  [ROUTES.marketplace]: {
    title: "Car marketplace | Sharago",
    description: "Buy, sell, rent or swap cars with a documented service history.",
  },
  [ROUTES.events]: {
    title: "Car events | Sharago",
    description: "Meets, shows and events for drivers.",
  },
};

const SITES = {
  pl: { url: SITE_URL, image: DEFAULT_OG_IMAGE, seo: SEO_PL, locale: "pl_PL", blogSuffix: "Blog Sharago" },
  en: { url: SITE_URL_EN, image: DEFAULT_OG_IMAGE_EN, seo: SEO_EN, locale: "en_GB", blogSuffix: "Sharago Blog" },
};

export function canonicalFor(path, lang = "pl") {
  const base = SITES[lang].url;
  return path === "/" ? base : `${base}${path}`;
}

// hreflang alternates: pl → sharago.pl, en → sharago.com, x-default → sharago.pl.
export function alternatesFor(path) {
  return [
    { hreflang: "pl", href: canonicalFor(path, "pl") },
    { hreflang: "en", href: canonicalFor(path, "en") },
    { hreflang: "x-default", href: canonicalFor(path, "pl") },
  ];
}

// Paczka 24A: any public page without its own entry gets the home texts in the host's language (never the PL defaults on .com).
export function fallbackSeo(path, lang = "pl") {
  return { ...pageSeo("/", lang), url: canonicalFor(path, lang), alternates: alternatesFor(path) };
}

export function pageSeo(path, lang = "pl") {
  const site = SITES[lang];
  const s = site.seo[path];
  if (!s) return null;
  return { ...s, url: canonicalFor(path, lang), image: site.image, type: "website", locale: site.locale, alternates: alternatesFor(path) };
}

export function blogPostSeo(slug, post, lang = "pl") {
  const site = SITES[lang];
  const base = site.seo[ROUTES.blog];
  const title = lang === "en" ? post?.title_en : post?.title;
  const excerpt = lang === "en" ? post?.excerpt_en : post?.excerpt;
  const path = `/blog/${slug}`;
  return {
    title: title ? `${title} | ${site.blogSuffix}` : base.title,
    ogTitle: title || base.title,
    description: excerpt || base.description,
    url: canonicalFor(path, lang),
    image: title && post?.cover_image && /^https?:\/\//.test(post.cover_image) ? post.cover_image : site.image,
    type: "article",
    locale: site.locale,
    alternates: alternatesFor(path),
  };
}

// Paczka 7: OG tags for shared entities (vehicle, driver profile, listing).
export function entitySeo(path, { title, description, image, dash = false }, lang = "pl") {
  const site = SITES[lang];
  return {
    title: dash ? `${title} – Sharago` : `${title} | Sharago`,
    ogTitle: dash ? `${title} – Sharago` : title,
    description: description || site.seo[ROUTES.home]?.description || "",
    url: canonicalFor(path, lang),
    image: image && /^https?:\/\//.test(image) ? image : site.image,
    type: "website",
    locale: site.locale,
    alternates: alternatesFor(path),
  };
}
