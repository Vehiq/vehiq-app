import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import PublicHeader from "@/components/layout/PublicHeader";
import { useTranslation } from "react-i18next";
import { Wrench, QrCode, Users, Search, Store, TrendingUp, Check, ArrowRight, BadgeCheck } from "lucide-react";

// Shared layout for /dla-warsztatow and /dla-dealerow (Paczka 16 B1: all copy via i18n; B8: no plans/prices).
const ICONS = { ws: [Users, QrCode, Wrench, Search], dl: [Users, QrCode, Store, TrendingUp] };

export function FreeBetaNotice({ className = "" }) {
  const { t } = useTranslation();
  return (
    <div className={`inline-flex items-center gap-2 rounded-md border border-vehiq-gold/40 bg-vehiq-gold-dim px-3 py-2 text-sm text-vehiq-gold ${className}`} data-testid="biz-free-beta">
      <BadgeCheck size={16} className="shrink-0" /> {t("bizland.freeBeta")}
    </div>
  );
}

export default function BusinessLanding({ kind, ctaHref, ctaLabel, testId, ctaTestId }) {
  const { t } = useTranslation();
  const { user, loading } = useAuth();
  const k = (x) => t(`bizland.${kind}.${x}`);
  const BadgeIcon = kind === "ws" ? Wrench : Store;
  const Cta = ({ suffix = "" }) => (
    <Link to={ctaHref} className="inline-flex items-center gap-2 vehiq-btn-primary text-base px-6 py-3" data-testid={`${ctaTestId}${suffix}`}>
      {ctaLabel} <ArrowRight size={16} />
    </Link>
  );
  return (
    <div className="min-h-screen bg-vehiq-bg text-vehiq-text" data-testid={testId}>
      {!user && !loading && <header className="border-b border-vehiq-border"><PublicHeader className="!pt-3 !pb-3" /></header>}
      <section className="max-w-4xl mx-auto px-6 pt-16 pb-12 text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-vehiq-gold/40 bg-vehiq-gold-dim px-3 py-1 text-[11px] text-vehiq-gold uppercase tracking-widest mb-6">
          <BadgeIcon size={12} /> {k("badge")}
        </div>
        <h1 className="vehiq-display text-4xl sm:text-5xl lg:text-6xl leading-tight mb-6">
          {k("h1a")}<br /><span className="text-vehiq-gold">{k("h1b")}</span>
        </h1>
        <p className="text-lg text-vehiq-muted max-w-2xl mx-auto mb-8">{k("lead")}</p>
        <Cta />
        <div className="text-xs text-vehiq-muted mt-3">{k("note")}</div>
        <FreeBetaNotice className="mt-6" />
      </section>
      <section className="max-w-4xl mx-auto px-6 py-16">
        <h2 className="vehiq-display text-3xl text-center mb-12">{k("how")}</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          {ICONS[kind].map((Icon, i) => (
            <div key={i} className="vehiq-card p-6 space-y-3">
              <div className="h-10 w-10 rounded-full bg-vehiq-gold-dim text-vehiq-gold flex items-center justify-center"><Icon size={18} /></div>
              <h3 className="text-base font-semibold text-vehiq-text">{k(`s${i + 1}t`)}</h3>
              <p className="text-sm text-vehiq-muted leading-relaxed">{k(`s${i + 1}b`)}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="max-w-4xl mx-auto px-6 py-16 border-t border-vehiq-border">
        <h2 className="vehiq-display text-3xl mb-8">{k(kind === "ws" ? "why" : "gain")}</h2>
        <ul className="space-y-4">
          {[1, 2, 3, 4, 5].map((i) => (
            <li key={i} className="flex items-start gap-3"><Check size={18} className="text-vehiq-gold mt-1 shrink-0" /><span className="text-vehiq-text">{k(`b${i}`)}</span></li>
          ))}
        </ul>
      </section>
      <section className="max-w-3xl mx-auto px-6 py-16 text-center border-t border-vehiq-border">
        <h2 className="vehiq-display text-3xl mb-4">{k(kind === "ws" ? "ready" : "start")}</h2>
        {kind === "ws" && <p className="text-vehiq-muted mb-6">{k("readyLead")}</p>}
        <Cta suffix="-bottom" />
      </section>
    </div>
  );
}
