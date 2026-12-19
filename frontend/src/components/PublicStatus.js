import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Car, Lock, WifiOff, Link2Off } from "lucide-react";

export const PUBLIC_TIMEOUT = 15000;

export function errorKind(err) {
  const st = err?.response?.status;
  const code = err?.response?.data?.detail;
  if (st === 410) return code === "link_inactive" ? "link-inactive" : code === "listing_inactive" ? "listing-inactive" : "unavailable";
  if (st === 403) return "private";
  if (st === 404) return "not-found";
  return "error";
}

// Shared message for public pages: private / not found / server or network error (with retry).
export default function PublicStatus({ kind, onRetry, entity = "vehicle" }) {
  const { t } = useTranslation();
  const Icon = kind === "private" ? Lock : kind === "error" ? WifiOff : kind === "link-inactive" ? Link2Off : Car;
  const title = kind === "private" ? t(entity === "profile" ? "pp.private" : "pv.privateTitle")
    : kind === "not-found" ? t(entity === "vehicle" ? "lifecycle.gone" : "pst.notFound")
    : kind === "unavailable" ? t("lifecycle.unavailable")
    : kind === "link-inactive" ? t("lifecycle.linkInactive")
    : kind === "listing-inactive" ? t("pubmp.listingInactive") : t("pst.error");
  const toMarket = entity === "listing" && (kind === "listing-inactive" || kind === "not-found");
  return (
    <div className="min-h-[70vh] flex items-center justify-center bg-vehiq-bg text-center px-4" data-testid={`public-status-${kind}`}>
      <div>
        <Icon size={44} className="mx-auto text-vehiq-gold/50" />
        <h1 className="vehiq-display text-3xl text-vehiq-text mt-4">{title}</h1>
        {kind === "private" && entity === "vehicle" && <p className="text-vehiq-muted mt-2">{t("pv.privateDesc")}</p>}
        <div className="flex gap-2 justify-center mt-6">
          {kind === "error" && onRetry && <button onClick={onRetry} className="vehiq-btn-secondary" data-testid="public-status-retry">{t("pst.retry")}</button>}
          {toMarket ? <Link to="/marketplace" className="vehiq-btn-primary" data-testid="public-status-marketplace">{t("pubmp.backToMarket")}</Link>
            : <Link to="/" className="vehiq-btn-primary" data-testid="public-status-home">{t("pst.home")}</Link>}
        </div>
      </div>
    </div>
  );
}
