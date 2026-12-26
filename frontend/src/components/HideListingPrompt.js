import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

// Paczka 22 3a: going private with an active listing → ask whether to pause the listing too.
// ask() resolves true ("Yes, hide it") / false ("No, keep the listing").
export function useHideListingPrompt() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const resolver = useRef(null);
  const ask = () => new Promise((res) => { resolver.current = res; setOpen(true); });
  const done = (v) => { setOpen(false); resolver.current?.(v); resolver.current = null; };
  const dialog = (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o && resolver.current) done(false); }}>
      <AlertDialogContent data-testid="hide-listing-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("privacy.hideListingQ")}</AlertDialogTitle>
          <AlertDialogDescription className="sr-only">{t("privacy.hideListingQ")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => done(false)} data-testid="hide-listing-no">{t("privacy.hideListingNo")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => done(true)} data-testid="hide-listing-yes">{t("privacy.hideListingYes")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return [ask, dialog];
}
