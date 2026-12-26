// Paczka 26: the middleware marks legal pages served in SITE_MODE=coming_soon with <meta name="sharago-site-mode">.
export const isComingSoon = () =>
  typeof document !== "undefined" && document.querySelector('meta[name="sharago-site-mode"]')?.content === "coming_soon";
