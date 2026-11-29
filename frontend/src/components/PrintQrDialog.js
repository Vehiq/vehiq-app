import i18n from "@/i18n";
import { useState, useEffect, useCallback } from "react";
import { useTranslation, Trans } from "react-i18next";
import { QrCode, Download, X, Printer } from "lucide-react";
import { toast } from "sonner";
import { useBackClose } from "@/hooks/useBackClose";

/**
 * Print-ready QR generator for a vehicle — owner-only.
 *
 * Renders a button "Drukuj kod QR" and a modal with:
 *   - dark/light variant toggle
 *   - inline preview of /api/vehicles/{id}/qr?variant=...
 *   - download PNG action
 *   - browser print action (with print-only CSS to hide everything but the image)
 *
 * The backend returns a 900x900 mirrored PNG so the sticker can be applied to
 * the INSIDE of a window and remain readable from OUTSIDE the vehicle.
 *
 * Auth: uses browser fetch with Bearer token pulled from localStorage so the
 * image request goes through the auth gate (200 → owner, 403 → other users).
 */
export default function PrintQrDialog({ vehicleId, vehicleSlug, onClose, qrKind = "vehicle" }) {
  const { t } = useTranslation();
  const [variant, setVariant] = useState("dark");
  const [zoom, setZoom] = useState(false);
  const close = useBackClose(onClose);
  const [downloading, setDownloading] = useState(false);

  const apiBase = (process.env.REACT_APP_BACKEND_URL || "").replace(/\/$/, "");
  const token = typeof window !== "undefined" ? window.localStorage.getItem("sharago_token") : null;
  const qrPath = qrKind === "fuel" ? "qr/fuel" : "qr";
  const isFuel = qrKind === "fuel";

  // Use an authenticated fetch → blob URL so <img> can render without cookies.
  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadPreview = useCallback(async (v) => {
    setLoading(true);
    setPreviewError(null);
    try {
      const r = await fetch(`${apiBase}/api/vehicles/${vehicleId}/${qrPath}?variant=${v}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (e) {
      setPreviewError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  }, [apiBase, vehicleId, token, qrPath]);

  // Load initial + on variant change
  useEffect(() => {
    loadPreview(variant);
    return () => {
      // Cleanup blob URL when dialog unmounts
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant]);

  const changeVariant = (v) => {
    setVariant(v);
  };

  const download = async () => {
    setDownloading(true);
    try {
      const r = await fetch(`${apiBase}/api/vehicles/${vehicleId}/${qrPath}?variant=${variant}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sharago-${isFuel ? "fuel-" : ""}qr-${vehicleSlug || vehicleId.slice(0, 8)}-${variant}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(String(e.message || e));
    } finally {
      setDownloading(false);
    }
  };

  const printQr = () => {
    // Open a tiny print-only window carrying the current QR blob URL.
    if (!previewUrl) {
      toast.error(t("common.loading"));
      return;
    }
    // Paczka 15A #5: print from a hidden iframe — no new tab the user can get stuck in.
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(frame);
    const d = frame.contentDocument;
    d.open();
    d.write(`<!doctype html><html><head><title>QR</title><style>html,body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:${variant === "light" ? "#fff" : "#0D1626"}}img{max-width:80vmin;max-height:80vmin}@media print{html,body{background:${variant === "light" ? "#fff" : "transparent"}}}</style></head><body><img src="${previewUrl}" alt="QR"/></body></html>`);
    d.close();
    const img = d.querySelector("img");
    const go = () => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 1000); };
    if (img.complete) go(); else img.onload = go;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={close}
      data-testid="print-qr-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="vehiq-card max-w-md w-full p-6 space-y-4"
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-vehiq-gold-dim text-vehiq-gold flex items-center justify-center">
              <QrCode size={18} />
            </div>
            <div>
              <h2 className="vehiq-display text-xl text-vehiq-text">{isFuel ? i18n.t("qr.fuelTitle") : i18n.t("qr.printTitle")}</h2>
              <p className="text-[11px] text-vehiq-muted">{isFuel ? i18n.t("qr.stickFuel") : i18n.t("qr.stickGlass")}</p>
            </div>
          </div>
          <button
            onClick={close}
            className="text-vehiq-muted hover:text-vehiq-text"
            data-testid="print-qr-close"
            aria-label={i18n.t("qr.close")}
          >
            <X size={18} />
          </button>
        </div>

        <div className="inline-flex rounded-md border border-vehiq-border bg-vehiq-card p-1" data-testid="print-qr-variant-toggle">
          {[
            { v: "dark", label: i18n.t("qr.dark") },
            { v: "light", label: i18n.t("qr.light") },
          ].map((opt) => (
            <button
              key={opt.v}
              type="button"
              onClick={() => changeVariant(opt.v)}
              className={`px-3 py-1.5 text-xs rounded transition-colors ${
                variant === opt.v ? "bg-vehiq-gold text-vehiq-bg font-medium" : "text-vehiq-muted hover:text-vehiq-text"
              }`}
              data-testid={`print-qr-variant-${opt.v}`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div
          className="w-full aspect-square rounded flex items-center justify-center overflow-hidden"
          style={{ background: variant === "light" ? "#ffffff" : "repeating-conic-gradient(#1E2A42 0 25%, #0D1626 0 50%) 50%/16px 16px" }}
          data-testid="print-qr-preview-wrap"
        >
          {loading && <div className="text-xs text-vehiq-muted">{i18n.t("qr.loading")}</div>}
          {!loading && previewError && (
            <div className="text-xs text-red-400 px-4 text-center" data-testid="print-qr-error">
              {i18n.t("common.error")}: {previewError}
            </div>
          )}
          {!loading && !previewError && previewUrl && (
            <button type="button" onClick={() => setZoom(true)} className="max-w-full max-h-full cursor-zoom-in" aria-label={i18n.t("qr.zoom")} data-testid="print-qr-zoom-btn">
              <img src={previewUrl} alt="QR" className="max-w-full max-h-full pointer-events-none" draggable={false} data-testid="print-qr-image" />
            </button>
          )}
        </div>

        <p className="text-[11px] text-vehiq-muted leading-snug">
          {isFuel ? (
            <Trans i18nKey="qr.fuelHint" components={{ b: <strong /> }} />
          ) : (
            <Trans i18nKey="qr.glassHint" components={{ b: <strong /> }} />
          )}
        </p>

        <div className="flex gap-2 justify-end pt-2 border-t border-vehiq-border">
          <button
            onClick={download}
            disabled={downloading || !previewUrl}
            className="vehiq-btn-secondary inline-flex items-center gap-2"
            data-testid="print-qr-download"
          >
            <Download size={14} /> {i18n.t("qr.downloadPng")}
          </button>
          <button
            onClick={printQr}
            disabled={!previewUrl}
            className="vehiq-btn-primary inline-flex items-center gap-2"
            data-testid="print-qr-print"
          >
            <Printer size={14} /> {i18n.t("qr.print")}
          </button>
        </div>
      </div>
      {zoom && previewUrl && <QrZoom src={previewUrl} light={variant === "light"} onClose={() => setZoom(false)} />}
    </div>
  );
}

function QrZoom({ src, light, onClose }) {
  const close = useBackClose(onClose);
  return (
    <div className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4" onClick={(e) => { e.stopPropagation(); close(); }} data-testid="qr-zoom-modal" role="dialog" aria-modal="true">
      <button type="button" onClick={(e) => { e.stopPropagation(); close(); }} className="absolute top-4 right-4 h-11 w-11 rounded-full bg-vehiq-card text-vehiq-text inline-flex items-center justify-center" aria-label={i18n.t("qr.close")} data-testid="qr-zoom-close"><X size={20} /></button>
      <img src={src} alt="QR" onClick={(e) => e.stopPropagation()} className="max-w-[90vmin] max-h-[90vmin] rounded" style={{ background: light ? "#fff" : "#0D1626" }} draggable={false} data-testid="qr-zoom-image" />
    </div>
  );
}
