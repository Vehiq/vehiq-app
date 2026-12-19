import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import Logo from "@/components/Logo";

// Paczka 18: one guest header for the home page and the public marketplace (logo, Marketplace first, PL/EN, Log in).
export default function PublicHeader({ className = "" }) {
  const { t, i18n } = useTranslation();
  const lang = (i18n.language || "pl").startsWith("en") ? "en" : "pl";
  const loc = useLocation();
  const link = "text-vehiq-muted hover:text-vehiq-text transition-colors";
  return (
    <nav className={`max-w-6xl mx-auto px-4 sm:px-6 pt-6 pb-2 flex items-center justify-between gap-3 text-sm ${className}`} data-testid="public-header">
      <Link to="/" className="shrink-0" data-testid="public-header-logo"><span className="sm:hidden"><Logo size="sm" /></span><span className="hidden sm:block"><Logo size="md" /></span></Link>
      <div className="flex items-center gap-3 sm:gap-4 min-w-0">
        <Link to="/marketplace" className="text-vehiq-text font-medium hover:text-vehiq-gold" data-testid="landing-nav-marketplace">{t("pubnav.marketplace")}</Link>
        <Link to="/blog" className={link} data-testid="landing-nav-blog">Blog</Link>
        <Link to="/warsztaty" className={`${link} hidden md:inline`} data-testid="landing-nav-workshops">{t("pubnav.findWorkshop")}</Link>
        <Link to="/dla-warsztatow" className={`${link} hidden md:inline`} data-testid="landing-nav-for-workshops">{t("pubnav.forWorkshops")}</Link>
        <button type="button" onClick={() => i18n.changeLanguage(lang === "pl" ? "en" : "pl")} className={`${link} text-xs uppercase tracking-widest`} data-testid="landing-lang-toggle">
          {lang === "pl" ? "EN" : "PL"}
        </button>
        <Link to={loc.pathname === "/" ? "/login" : `/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} className={link} data-testid="landing-login-link">{t("pubnav.login")}</Link>
      </div>
    </nav>
  );
}
