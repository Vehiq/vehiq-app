import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { openCookieSettings } from "@/components/CookieBanner";
import Logo from "@/components/Logo";
import { useSiteSettings, SOCIAL_KEYS } from "@/lib/siteSettings";
import { isComingSoon } from "@/lib/siteMode";

// Paczka 21 B3: one footer for the landing page and the app. Social icons only when the admin set an address.
const SOCIAL_NAMES = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", youtube: "YouTube", tiktok: "TikTok" };

export default function Footer() {
  const { t } = useTranslation();
  const { sections, settings } = useSiteSettings();
  const cls = "text-vehiq-muted hover:text-vehiq-gold";
  const soon = isComingSoon(); // Paczka 26: only legal pages + contact while the site is switched off
  const links = soon ? [
    ["/legal/terms-of-service", t("footer.terms"), "terms"], ["/legal/marketplace-terms", t("footer.marketplace"), "mp-terms"],
    ["/legal/privacy-policy", t("footer.privacy"), "privacy"], ["/legal/cookie-policy", t("footer.cookiePolicy"), "cookie-policy"],
  ] : [
    ["/blog", t("nav.blog"), "blog"], ["/forum", t("nav.forum"), "forum"], ["/marketplace", t("nav.marketplace"), "marketplace"],
    ["/warsztaty", t("footer.findWorkshop"), "workshops"], ["/dla-warsztatow", t("footer.forWorkshops"), "for-workshops"],
    ["/dla-dealerow", t("footer.forDealers"), "for-dealers"],
    ...(sections.rentals ? [["/wynajem", t("nav.rentals"), "rentals"]] : []),
    ...(sections.swaps ? [["/zamiany", t("nav.swaps"), "swaps"]] : []),
    ...(sections.services ? [["/services", t("nav.services"), "services"]] : []),
    ...(sections.events ? [["/events", t("nav.events"), "events"]] : []),
    ["/legal/terms-of-service", t("footer.terms"), "terms"], ["/legal/marketplace-terms", t("footer.marketplace"), "mp-terms"],
    ["/legal/privacy-policy", t("footer.privacy"), "privacy"], ["/legal/cookie-policy", t("footer.cookiePolicy"), "cookie-policy"],
  ];
  const socials = soon ? [] : SOCIAL_KEYS.map((k) => [k, (settings[`social_${k}`] || "").trim()]).filter(([, u]) => /^https:\/\//.test(u));
  return (
    <footer className="border-t border-vehiq-border bg-vehiq-nav/40 mt-auto" data-testid="footer">
      <div className="max-w-7xl mx-auto px-6 py-8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-sm text-vehiq-muted" data-testid="footer-logo">
          {soon ? <a href="/"><Logo size="sm" /></a> : <Logo size="sm" />}
          <span className="min-w-0" data-testid="footer-tagline">{t("footer.tagline")}</span>
        </div>
        <nav className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {links.map(([to, label, id]) => <Link key={id} to={to} className={cls} data-testid={`footer-${id}`}>{label}</Link>)}
          <button type="button" onClick={openCookieSettings} className={cls} data-testid="footer-cookie-settings">{t("footer.cookieSettings")}</button>
          <Link to="/legal/contact" className={cls} data-testid="footer-contact">{t("footer.contact")}</Link>
        </nav>
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs text-vehiq-muted">
          <div className="space-y-1">
            <div>{t("footer.copyright")}</div>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {socials.map(([k, u]) => <a key={k} href={u} target="_blank" rel="noreferrer noopener" className={cls} data-testid={`footer-social-${k}`}>{SOCIAL_NAMES[k]}</a>)}
            <LanguageSwitcher />
          </div>
        </div>
      </div>
    </footer>
  );
}
