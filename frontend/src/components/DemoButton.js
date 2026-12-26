import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";

// Paczka 24B: demo in one click — create, sign in and go straight to the demo garage; locked while preparing; retry on error.
export function DemoButton({ label, className, testId, children, wrapperClassName = "w-full sm:w-auto" }) {
  const { t } = useTranslation();
  const { loginAsDemo } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await loginAsDemo();
      navigate("/garage", { replace: true });
    } catch (err) {
      setError(err?.response?.status === 429 ? t("auth.demoRateLimited") : t("auth.demoFailed"));
      setBusy(false);
    }
  };

  return (
    <div className={`inline-flex flex-col items-center ${wrapperClassName}`}>
      <button type="button" onClick={start} disabled={busy} aria-busy={busy} data-testid={testId} className={className}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
        {busy ? t("p24.demoPreparing") : error ? t("p24.demoRetry") : label}
        {!busy && children}
      </button>
      {error && <p role="alert" className="text-xs text-red-400 mt-2 text-center" data-testid={`${testId}-error`}>{error}</p>}
    </div>
  );
}
