import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthContext";
import usePageSeo from "@/hooks/usePageSeo";
import { ROUTES } from "@/routes/paths";
import BusinessLanding from "@/components/BusinessLanding";

// Marketing page for workshops. Logged-in with business → dashboard; otherwise → business registration.
export default function DlaWarsztatow() {
  usePageSeo(ROUTES.forWorkshops);
  const { t } = useTranslation();
  const { user } = useAuth();
  const ctaHref = user
    ? (user.business_id ? "/business/dashboard" : "/register/business?type=workshop")
    : "/login?next=/register/business%3Ftype%3Dworkshop";
  const ctaLabel = user?.business_id ? t("bizland.ws.ctaOpen") : t("bizland.ws.ctaRegister");
  return <BusinessLanding kind="ws" ctaHref={ctaHref} ctaLabel={ctaLabel} testId="dla-warsztatow-page" ctaTestId="warsztat-register-cta" />;
}
