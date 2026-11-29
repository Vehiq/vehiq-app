import { useTranslation } from "react-i18next";
import BusinessLanding from "@/components/BusinessLanding";

// Marketing page for dealers — same layout as DlaWarsztatow.
export default function DlaDealerow() {
  const { t } = useTranslation();
  return <BusinessLanding kind="dl" ctaHref="/register/business?type=dealer" ctaLabel={t("bizland.dl.cta")} testId="dla-dealerow-page" ctaTestId="dealer-register-cta" />;
}
