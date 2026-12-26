import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

// Paczka 22 3a: going private with an active listing → ask whether to pause the listing too.
// ask() resolves true ("Yes, hide it") / false ("No, keep the listing").
// Paczka 22-2: same dialog reused with other texts (opts.q / yes / no / testId).
export function useHideListingPrompt(opts = {}) {
  const { q = "privacy.hideListingQ", yes = "privacy.hideListingYes", no = "privacy.hideListingNo", testId = "hide-listing" } = opts;
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const resolver = useRef(null);
  const ask = () => new Promise((res) => { resolver.current = res; setOpen(true); });
  const done = (v) => { setOpen(false); resolver.current?.(v); resolver.current = null; };
  const dialog = (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o && resolver.current) done(false); }}>
      <AlertDialogContent data-testid={`${testId}-dialog`}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(q)}</AlertDialogTitle>
          <AlertDialogDescription className="sr-only">{t(q)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => done(false)} data-testid={`${testId}-no`}>{t(no)}</AlertDialogCancel>
          <AlertDialogAction onClick={() => done(true)} data-testid={`${testId}-yes`}>{t(yes)}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return [ask, dialog];
}
