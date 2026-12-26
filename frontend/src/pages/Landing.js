import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import usePageSeo from "@/hooks/usePageSeo";
import { ROUTES } from "@/routes/paths";
import { Wrench, Bot, ShoppingBag, BellRing, ArrowRight, Loader2 } from "lucide-react";
import FoundingCounter from "@/components/FoundingCounter";
import PublicHeader from "@/components/layout/PublicHeader";
import Footer from "@/components/layout/Footer";
import { useSiteSettings } from "@/lib/siteSettings";

/** Public landing page (served at `/` to anonymous visitors). Paczka 21 A1: content per the trust review. */

const FEATURES = [
  { key: "service", Icon: Wrench },
  { key: "reminders", Icon: BellRing },
  { key: "marketplace", Icon: ShoppingBag, to: "/marketplace" },
  { key: "ai", Icon: Bot },
];

export default function Landing() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language?.startsWith("en") ? "en" : "pl";
  const { loginAsDemo } = useAuth();
  const navigate = useNavigate();
  const [demoBusy, setDemoBusy] = useState(false);
  const { on, settings } = useSiteSettings();
  const founding = on("landing_founding_visible"); // Paczka 21 A1: hidden by default, admin switch
  const ttlDays = Math.max(1, parseInt(settings.demo_ttl_days, 10) || 7); // A2: real demo cleanup period (default 7 days)

  usePageSeo(ROUTES.home);

  const startDemo = async () => {
    if (demoBusy) return;
    setDemoBusy(true);
    try {
      await loginAsDemo();
      toast.success(t("auth.demoStarted"));
      navigate("/garage");
    } catch (err) {
      const code = err?.response?.status;
      toast.error(code === 429 ? t("auth.demoRateLimited") : t("auth.demoFailed"));
    } finally {
      setDemoBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-vehiq-bg text-vehiq-text overflow-x-hidden" data-testid="landing-page">
      <header className="relative">
        <PublicHeader />
        <div className="max-w-3xl mx-auto px-6 pt-6 sm:pt-10 pb-16 text-center flex flex-col">
          <h1 className="mb-4 sm:mb-6" data-testid="landing-hero-h1">
            <span className="block text-4xl sm:text-5xl lg:text-6xl font-semibold leading-tight">{t("landing.heroH1")}</span>
          </h1>
          <p className="text-base sm:text-lg text-vehiq-muted max-w-2xl mx-auto mb-5 sm:mb-8 leading-relaxed">{t("landing.heroSub")}</p>
          <AppShot lang={lang} t={t} />
          {founding && <p className="text-sm sm:text-base text-vehiq-gold/90 max-w-2xl mx-auto mb-8 leading-relaxed" data-testid="landing-hero-join">{t("landing.heroJoin")}</p>}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link to="/register" data-testid="landing-cta-register"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-md bg-[#2B7FE8] hover:bg-[#1F6FD8] text-white font-medium transition-colors">
              {t("landing.ctaRegister")} <ArrowRight size={16} />
            </Link>
            <button onClick={startDemo} disabled={demoBusy} data-testid="landing-cta-demo"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-md border border-[#2B7FE8]/60 text-[#2B7FE8] hover:bg-[#2B7FE8]/10 font-medium transition-colors disabled:opacity-60">
              {demoBusy ? <Loader2 size={16} className="animate-spin" /> : null}
              {t("landing.ctaDemo")}
            </button>
          </div>
          <p className="text-xs text-vehiq-muted mt-3" data-testid="landing-cta-note">{t("landing.ctaNote")}</p>
          {founding && <div className="max-w-xl mx-auto mt-10"><FoundingCounter /></div>}
        </div>
      </header>

      <section className="border-y border-vehiq-border bg-[#0A111E]/60">
        <div className="max-w-6xl mx-auto px-6 py-20">
          <h2 className="text-2xl sm:text-3xl font-semibold mb-12 text-center" data-testid="landing-features-title">{t("landing.featuresTitle")}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {FEATURES.map(({ key, Icon, to }) => {
              const Tile = to ? Link : "div";
              return (
                <Tile key={key} {...(to ? { to } : {})} data-testid={`landing-feature-${key}`}
                  className={`block bg-vehiq-nav border border-vehiq-border rounded-lg p-6 hover:border-[#2B7FE8]/60 transition-colors ${to ? "cursor-pointer" : ""}`}>
                  <div className="h-10 w-10 rounded bg-[#2B7FE8]/15 text-[#2B7FE8] flex items-center justify-center mb-4"><Icon size={20} /></div>
                  <h3 className="font-medium text-lg mb-1.5 text-vehiq-text">{t(`landing.features.${key}.title`)}</h3>
                  <p className="text-sm text-vehiq-muted leading-relaxed">{t(`landing.features.${key}.desc`)}</p>
                </Tile>
              );
            })}
          </div>
        </div>
      </section>

      {founding && (
        <section className="max-w-4xl mx-auto px-6 py-20" data-testid="landing-founding-section">
          <div className="text-center mb-10">
            <h2 className="text-3xl sm:text-4xl font-semibold mb-4 text-vehiq-text">{t("landing.foundingTitle")}</h2>
            <p className="text-base text-vehiq-muted leading-relaxed max-w-2xl mx-auto">{t("landing.foundingText")}</p>
          </div>
          <div className="text-center">
            <Link to="/register" data-testid="landing-founding-cta"
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-md bg-vehiq-gold text-vehiq-bg font-semibold hover:bg-vehiq-gold/90 transition-colors">
              {t("landing.foundingCta")}
            </Link>
          </div>
        </section>
      )}

      <section className="bg-gradient-to-r from-[#1F4FB8] via-[#2B7FE8] to-[#1F4FB8] text-white" data-testid="landing-demo-section">
        <div className="max-w-3xl mx-auto px-6 py-16 text-center">
          <h2 className="text-2xl sm:text-3xl font-semibold mb-3">{t("landing.demoTitle")}</h2>
          <p className="text-sm text-white/85 mb-6 leading-relaxed" data-testid="landing-demo-text">{t("landing.demoText", { period: t("landing.demoPeriod", { count: ttlDays }) })}</p>
          <button onClick={startDemo} disabled={demoBusy} data-testid="landing-cta-demo-bottom"
            className="inline-flex items-center gap-2 bg-white text-[#0D1626] px-8 py-3.5 rounded-md font-semibold hover:bg-white/90 transition-colors disabled:opacity-60">
            {demoBusy ? <Loader2 size={16} className="animate-spin" /> : null}
            {t("landing.demoBtn")} <ArrowRight size={16} />
          </button>
        </div>
      </section>

      <Footer />
    </div>
  );
}

// Real screenshots of the app (demo car: history + due dates) in phone frames; PL on .pl, EN on .com.
function AppShot({ lang, t }) {
  const frame = "rounded-[1.6rem] border-[5px] border-[#1E2A42] bg-[#0B1220] shadow-2xl overflow-hidden";
  return (
    <div className="order-last sm:order-none mx-auto mt-8 sm:mt-0 mb-0 sm:mb-8 flex items-start justify-center gap-3 sm:gap-5 max-w-[560px]" data-testid="landing-app-shot">
      <div className={`${frame} w-1/2 max-w-[250px]`}>
        <img src={`/landing-app-${lang}.jpg`} alt={t("landing.appShotAlt")} width="390" height="800" className="w-full h-[260px] sm:h-[300px] object-cover object-top block" />
      </div>
      <div className={`${frame} w-1/2 max-w-[250px] mt-6`}>
        <img src={`/landing-app-${lang}-terms.jpg`} alt={t("landing.appShotTermsAlt")} width="390" height="800" className="w-full h-[260px] sm:h-[300px] object-cover object-top block" />
      </div>
    </div>
  );
}
