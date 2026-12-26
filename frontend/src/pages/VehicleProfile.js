import { useHideListingPrompt } from "@/components/HideListingPrompt";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fuelLabel } from "@/lib/labels";
import { trackEvent } from "@/hooks/usePageTracking";
import { useUnits } from "@/lib/units";
import { MoneyInput } from "@/components/MoneyInput";
import api from "@/lib/api";
import { cacheClear } from "@/lib/apiCache";
import PublicStatus, { errorKind } from "@/components/PublicStatus";
import { toast } from "sonner";
import { ArrowLeft, Trash2, Edit2, Share2, Eye, EyeOff, Check, Copy, Tag, CheckCircle2, QrCode, HandCoins, Repeat, Loader2 } from "lucide-react";
import VehicleForm from "@/components/VehicleForm";
import PrintQrDialog from "@/components/PrintQrDialog";
import OverviewTab from "./vehicle-tabs/OverviewTab";
import HistoryTab from "./vehicle-tabs/HistoryTab";
import ProjectTab from "./vehicle-tabs/ProjectTab";
import FuelTab from "./vehicle-tabs/FuelTab";
import PLTab from "./vehicle-tabs/PLTab";
import AITab from "./vehicle-tabs/AITab";
import Confetti from "@/components/Confetti";
import DateInput from "@/components/DateInput";

const TABS = [
  { id: "overview", key: "vehicle.tabs.overview" },
  { id: "history", key: "vehicle.tabs.history" },
  { id: "fuel", key: "vehicle.tabs.fuel" },
  { id: "project", key: "vehicle.tabs.project" },
  { id: "pl", key: "vehicle.tabs.pl" },
  { id: "ai", key: "vehicle.tabs.ai" },
];

export default function VehicleProfile() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const [vehicle, setVehicle] = useState(null);
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get("tab") || "overview");
  useEffect(() => { const q = searchParams.get("tab"); if (q) setTab(q); }, [searchParams]);
  const [editing, setEditing] = useState(false);
  const [showSell, setShowSell] = useState(false);
  const [showMarkSold, setShowMarkSold] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [soldResult, setSoldResult] = useState(null);
  const [showPrintQr, setShowPrintQr] = useState(false);
  const [askQrPublic, qrPublicDialog] = useHideListingPrompt({ q: "p24.qrPrivateQ", yes: "p24.yes", no: "p24.cancel", testId: "qr-make-public" });
  // Paczka 24A 5b: the QR opens the public car page — a private car is made public first (or nothing is printed).
  const printQr = async () => {
    if (vehicle?.visibility === "public") { setShowPrintQr(true); return; }
    if (!(await askQrPublic())) return;
    try {
      await api.post(`/vehicles/${vehicle.id}/visibility`, { visibility: "public" });
      toast.success(t("share.madePublic"));
      await reload();
      setShowPrintQr(true);
    } catch { toast.error(t("common.error")); }
  };
  const tabsRef = useRef(null);
  const barTop = useRef(null);
  useLayoutEffect(() => {
    if (barTop.current == null || !tabsRef.current) return;
    const diff = tabsRef.current.getBoundingClientRect().top - barTop.current;
    if (Math.abs(diff) > 1) window.scrollBy(0, diff);
    barTop.current = null;
  }, [tab]);

  const [loadError, setLoadError] = useState(null);
  // Paczka 16 A2: never spin forever — deleted/unknown car → "no longer available".
  const reload = () => api.get(`/vehicles/${id}`, { timeout: 15000 })
    .then((r) => { setVehicle(r.data); setLoadError(null); })
    .catch((err) => setLoadError(err?.response?.status === 404 ? "not-found" : errorKind(err)));

  useEffect(() => { reload(); /* eslint-disable-next-line */ }, [id]);

  const [deleting, setDeleting] = useState(false);
  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await api.delete(`/vehicles/${id}`, { timeout: 15000 });
      cacheClear();
      toast.success(t("vehicle.deleted"));
      setShowDelete(false);
      navigate("/garage", { replace: true });
    } catch {
      toast.error(t("vehicle.deleteFailed"));
      setDeleting(false);
    }
  };

  if (loadError && !vehicle) return <PublicStatus kind={loadError} onRetry={reload} />;
  if (!vehicle) {
    return <div className="text-vehiq-muted">{t("common.loading")}</div>;
  }

  if (editing) {
    return (
      <div className="max-w-3xl mx-auto" data-testid="vehicle-edit">
        <VehicleForm initial={vehicle} onSaved={(v) => { setVehicle(v); setEditing(false); }} />
      </div>
    );
  }

  const isActive = vehicle.status !== "archived";
  const hasActiveListing = !!vehicle.active_listing;

  return (
    <div className="space-y-6 animate-fade-in" data-testid="vehicle-profile">
      <button onClick={() => navigate("/garage")} className="text-sm text-vehiq-muted hover:text-vehiq-gold inline-flex items-center gap-1">
        <ArrowLeft size={14} /> {t("common.back")}
      </button>

      {/* Bug 25 (Iter 52a): action buttons moved into OverviewTab; header
          shows only the title + Powrót do garażu. Print-QR / open-to-offers /
          sell / mark-sold / delete still live here as they open modals that
          must remain mounted across tab switches. */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="vehiq-overline flex items-center gap-2">
            <span>{[vehicle.year, vehicle.fuel && fuelLabel(vehicle.fuel)].filter(Boolean).join(" • ") || "—"}</span>
            {hasActiveListing && (
              <span className="text-[10px] uppercase tracking-widest px-2 py-0.5 rounded bg-vehiq-gold text-vehiq-bg" data-testid="vehicle-for-sale-badge">{t("sell.forSale")}</span>
            )}
          </div>
          <h1 className="vehiq-display text-3xl sm:text-5xl text-vehiq-text mt-1 break-anywhere min-w-0" data-testid="vehicle-title">
            {vehicle.make} {vehicle.model}
          </h1>
        </div>
      </div>

      {showDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" data-testid="vehicle-delete-modal" onClick={() => setShowDelete(false)}>
          <div onClick={(e) => e.stopPropagation()} className="vehiq-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-red-500/15 text-red-400 flex items-center justify-center"><Trash2 size={18}/></div>
              <h2 className="vehiq-display text-2xl text-vehiq-text">{t("vehicle.deleteTitle")}</h2>
            </div>
            <p className="text-sm text-vehiq-muted">{t("vehicle.deleteConfirm")}</p>
            <p className="text-xs text-vehiq-muted">
              <strong className="text-vehiq-text">{vehicle.make} {vehicle.model} {vehicle.year || ""}</strong>
            </p>
            <div className="flex gap-2 justify-end pt-2">
              <button onClick={() => setShowDelete(false)} disabled={deleting} className="vehiq-btn-secondary" data-testid="vehicle-delete-cancel">{t("common.cancel")}</button>
              <button onClick={remove} disabled={deleting} className="vehiq-btn-primary !bg-red-500 hover:!bg-red-400 !text-white inline-flex items-center gap-2 disabled:opacity-70" data-testid="vehicle-delete-confirm">{deleting && <Loader2 size={14} className="animate-spin" />}{t("common.delete")}</button>
            </div>
          </div>
        </div>
      )}

      {showSell && (
        <SellConfirmModal
          vehicle={vehicle}
          onClose={() => setShowSell(false)}
          onConfirm={() => navigate(`/marketplace/new?vehicle=${vehicle.id}`)}
        />
      )}

      {showMarkSold && (
        <MarkSoldModal
          vehicle={vehicle}
          onClose={() => setShowMarkSold(false)}
          onSold={(result) => { setShowMarkSold(false); setSoldResult(result); reload(); }}
        />
      )}

      {soldResult && <SoldResultBanner result={soldResult} vehicle={vehicle} onClose={() => setSoldResult(null)} />}

      {qrPublicDialog}
      {showPrintQr && (
        <PrintQrDialog
          vehicleId={vehicle.id}
          vehicleSlug={vehicle.slug}
          onClose={() => setShowPrintQr(false)}
        />
      )}

      {/* Bug 25 (Iter 52a): Overview tab now hosts the vehicle actions
          block. VehicleProfile is owner-only (route requires auth); guests
          land on PublicVehicle. So we always show the full tab set here. */}
      <div ref={tabsRef} className="vehiq-tabbar border-b border-vehiq-border flex gap-1" role="tablist" data-testid="vehicle-tabbar">
        {TABS.map(({ id: tid, key }) => (
          <button
            key={tid}
            onClick={(e) => {
              // Paczka 8: keep the tab bar at the same screen position (no vertical jump).
              barTop.current = tabsRef.current?.getBoundingClientRect().top ?? null;
              const btn = e.currentTarget;
              const bar = tabsRef.current;
              if (bar) bar.scrollTo({ left: btn.offsetLeft - (bar.clientWidth - btn.offsetWidth) / 2, behavior: "smooth" });
              setTab(tid);
            }}
            data-testid={`tab-${tid}`}
            className={`px-4 py-3 text-sm font-medium uppercase tracking-wider transition-colors border-b-2 -mb-px whitespace-nowrap ${
              tab === tid ? "border-vehiq-gold text-vehiq-gold" : "border-transparent text-vehiq-muted hover:text-vehiq-text"
            }`}
          >
            {t(key)}
          </button>
        ))}
      </div>

      <div style={{ minHeight: "100vh" }}>
        {tab === "overview" && (
          <OverviewTab
            vehicle={vehicle}
            reload={reload}
            actions={
              <VehicleActionsRow
                vehicle={vehicle}
                isActive={isActive}
                hasActiveListing={hasActiveListing}
                onSell={() => setShowSell(true)}
                onMarkSold={() => setShowMarkSold(true)}
                onPrintQr={printQr}
                onEdit={() => setEditing(true)}
                onDelete={() => setShowDelete(true)}
                reload={reload}
              />
            }
          />
        )}
        {tab === "history" && <HistoryTab vehicle={vehicle} />}
        {tab === "fuel" && <FuelTab vehicle={vehicle} />}
        {tab === "project" && <ProjectTab vehicle={vehicle} />}
        {tab === "pl" && <PLTab vehicle={vehicle} />}
        {tab === "ai" && <AITab vehicle={vehicle} />}
      </div>
    </div>
  );
}

// ---------- VehicleActionsRow (Iter 52a — moved from header to Overview) ----------
function VehicleActionsRow({ vehicle, isActive, hasActiveListing, onSell, onMarkSold, onPrintQr, onEdit, onDelete, reload }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2 flex-wrap mb-6" data-testid="vehicle-actions-row">
      {isActive && !hasActiveListing && (
        <button onClick={onSell} className="vehiq-btn-primary inline-flex items-center gap-2" data-testid="vehicle-sell-btn">
          <Tag size={14} /> {t("sell.sellVehicle")}
        </button>
      )}
      {isActive && (
        <button
          onClick={async () => {
            try {
              const next = !vehicle.open_to_offers;
              await api.patch(`/vehicles/${vehicle.id}/open-to-offers`, { open_to_offers: next });
              if (next) {
                try {
                  const { trackEvent } = await import("@/hooks/usePageTracking");
                  trackEvent("open_to_offers");
                } catch { /* noop */ }
              }
              toast.success(next ? t("ui.openToOffersOn") : t("ui.openToOffersOff"));
              reload && reload();
            } catch (e) {
              toast.error(t("ui.statusChangeFailed"));
            }
          }}
          className={`inline-flex items-center gap-2 ${vehicle.open_to_offers ? "vehiq-btn-primary" : "vehiq-btn-secondary"}`}
          data-testid="vehicle-open-to-offers-btn"
          title={t("ui.openToOffersHint")}
        >
          <HandCoins size={14} />
          {vehicle.open_to_offers ? t("ui.openToOffersActive") : t("ui.openToOffersBtn")}
        </button>
      )}
      {isActive && hasActiveListing && (
        <button onClick={onMarkSold} className="vehiq-btn-primary inline-flex items-center gap-2" data-testid="vehicle-mark-sold-btn">
          <CheckCircle2 size={14} /> {t("sell.markSold")}
        </button>
      )}
      <ShareMenu vehicle={vehicle} reload={reload} />
      <button onClick={onPrintQr} className="vehiq-btn-secondary inline-flex items-center gap-2" data-testid="vehicle-print-qr-btn" title={t("ui.printQrHint")}>
        <QrCode size={14} /> {t("qr.printQr")}
      </button>
      <button onClick={onEdit} className="vehiq-btn-secondary inline-flex items-center gap-2" data-testid="vehicle-edit-btn"><Edit2 size={14} /> {t("common.edit")}</button>
      <button onClick={onDelete} className="vehiq-btn-secondary inline-flex items-center gap-2 !border-red-500/40 !text-red-400 hover:!bg-red-500/10" data-testid="vehicle-delete-btn"><Trash2 size={14} /> {t("common.delete")}</button>
    </div>
  );
}

function ShareMenu({ vehicle, reload }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [askHide, hideDialog] = useHideListingPrompt();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Paczka 24A 5c: two clear actions — send the service book (/historia/{token}) or copy the car page (no book).
  const isPublic = (vehicle.visibility || (vehicle.public ? "public" : "private")) === "public";
  const shareOrCopy = async (url, testId) => {
    try {
      if (navigator.share && testId === "book") await navigator.share({ url });
      else { await navigator.clipboard.writeText(url); toast.success(t("share.copied")); }
      setCopied(testId); setTimeout(() => setCopied(false), 1500);
      trackEvent("public_link_shared", { action: testId });
    } catch { /* user closed the share sheet */ }
  };
  const sendBook = async () => {
    setBusy(true);
    try { const { data } = await api.post(`/vehicles/${vehicle.id}/timeline/share`); await shareOrCopy(`${window.location.origin}/historia/${data.share_token}`, "book"); }
    catch { toast.error(t("ui.generateError")); } finally { setBusy(false); }
  };
  const copyCarLink = () => shareOrCopy(`${window.location.origin}/vehicles/${vehicle.slug}`, "car");

  const togglePublic = async () => {
    setBusy(true);
    try {
      const goPublic = vehicle.visibility ? vehicle.visibility !== "public" : !vehicle.public;
      const hide_listing = !goPublic && vehicle.active_listing ? await askHide() : undefined;
      const { data } = await api.post(`/vehicles/${vehicle.id}/visibility`, { visibility: goPublic ? "public" : "private", hide_listing });
      toast.success(data.public ? t("share.madePublic") : t("share.madePrivate"));
      reload();
    } catch {
      toast.error(t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const sellThisCar = () => {
    navigate(`/marketplace/new?vehicle=${vehicle.id}`);
  };

  return (
    <div className="relative">
      {hideDialog}
      <button onClick={() => setOpen((s) => !s)} className="vehiq-btn-secondary inline-flex items-center gap-2" data-testid="vehicle-share-btn">
        <Share2 size={14} /> {t("share.share")}
      </button>
      {open && (
        <>
          {/* Iter 46 (Bug 12): mobile-only backdrop → tap outside closes.
              On desktop the dropdown floats next to the button; on mobile it
              slides up from the bottom (bottom-sheet) so it never clips off
              the right edge of the viewport. */}
          <div
            className="fixed inset-0 z-30 bg-black/40 sm:hidden"
            onClick={() => setOpen(false)}
            data-testid="vehicle-share-backdrop"
          />
          <div
            className="fixed inset-x-0 bottom-0 z-40 vehiq-card p-4 rounded-b-none rounded-t-xl border-b-0 max-h-[80vh] overflow-y-auto sm:static sm:inset-auto sm:z-30 sm:rounded sm:border sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-80"
            data-testid="vehicle-share-menu"
          >
            {isPublic && vehicle.slug ? (
              <div className="space-y-4">
                <div>
                  <div className="text-[11px] text-vehiq-muted mb-1.5">{t("p24.bookLinkHint")}</div>
                  <button onClick={sendBook} disabled={busy} className="vehiq-btn-primary w-full text-xs inline-flex items-center justify-center gap-2" data-testid="share-send-book">
                    {copied === "book" ? <Check size={14} /> : <Share2 size={14} />} {t("p24.sendBook")}
                  </button>
                </div>
                <div>
                  <div className="text-[11px] text-vehiq-muted mb-1.5">{t("p24.carLinkHint")}</div>
                  <button onClick={copyCarLink} className="vehiq-btn-secondary w-full text-xs inline-flex items-center justify-center gap-2" data-testid="share-copy-car-link">
                    {copied === "car" ? <Check size={14} /> : <Copy size={14} />} {t("p24.copyCarLink")}
                  </button>
                </div>
              </div>
            ) : (
              <div data-testid="share-private-note">
                <div className="text-sm text-vehiq-text">{t("pv.privateShare")}</div>
                <button onClick={togglePublic} disabled={busy} className="vehiq-btn-primary w-full mt-3 text-xs inline-flex items-center justify-center gap-2" data-testid="share-toggle-public">
                  <Eye size={12} /> {t("pv.makePublic")}
                </button>
              </div>
            )}

            <button onClick={sellThisCar} className="vehiq-btn-secondary w-full mt-4 text-xs" data-testid="share-sell-this">
              {t("share.sellThisCar")}
            </button>

            {/* Iter 46 (Bug 12): mobile-visible close bar so users always have
                a tap-target when the sheet occupies the full width. */}
            <button
              onClick={() => setOpen(false)}
              className="sm:hidden w-full mt-3 py-2 text-xs text-vehiq-muted hover:text-vehiq-text"
              data-testid="vehicle-share-close"
            >
              {t("common.close", { defaultValue: "Zamknij" })}
            </button>
          </div>
        </>
      )}
    </div>
  );
}



/* ---------- Sell confirmation modal ---------- */
function SellConfirmModal({ vehicle, onClose, onConfirm }) {
  const { t } = useTranslation();
  const label = `${vehicle.make} ${vehicle.model}${vehicle.year ? " " + vehicle.year : ""}`;
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center px-4" data-testid="sell-confirm-modal" onClick={onClose}>
      <div className="vehiq-card max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
        <div className="vehiq-display text-2xl text-vehiq-text">{t("sell.confirmTitle", { vehicle: label })}</div>
        <p className="text-sm text-vehiq-muted mt-2">{t("sell.confirmDesc")}</p>
        <div className="flex justify-end gap-2 mt-6">
          <button onClick={onClose} className="vehiq-btn-secondary" data-testid="sell-cancel">{t("common.cancel")}</button>
          <button onClick={onConfirm} className="vehiq-btn-primary" data-testid="sell-create-listing">{t("sell.createListing")}</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Mark as sold modal ---------- */
function MarkSoldModal({ vehicle, onClose, onSold }) {
  const { t } = useTranslation();
  const today = new Date().toISOString().slice(0, 10);
  const [salePrice, setSalePrice] = useState(vehicle.active_listing?.price || "");
  const [saleDate, setSaleDate] = useState(today);
  const U = useUnits(vehicle);
  const [saleCur, setSaleCur] = useState(vehicle.active_listing?.currency || vehicle.purchase_price_currency || U.currency);
  const [addEntry, setAddEntry] = useState(true);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!salePrice || Number(salePrice) <= 0) { toast.error(t("sell.priceRequired")); return; }
    setBusy(true);
    try {
      const { data } = await api.post(`/vehicles/${vehicle.id}/mark-sold`, {
        sale_price: Number(salePrice),
        sale_date: saleDate,
        sale_price_currency: saleCur,
        add_sale_entry: addEntry,
      });
      if (data?.lifecycle?.listings_closed) toast.info(t("lifecycle.listingClosed"));
      onSold(data);
    } catch (e) {
      toast.error(t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center px-4" data-testid="mark-sold-modal" onClick={onClose}>
      <div className="vehiq-card max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
        <div className="vehiq-display text-2xl text-vehiq-text">{t("sell.markSold")}</div>
        <div className="space-y-3 mt-4">
          <div>
            <label className="vehiq-overline mb-1 block">{t("sell.salePrice")}</label>
            <MoneyInput amount={salePrice} currency={saleCur} onAmount={setSalePrice} onCurrency={setSaleCur} testId="mark-sold-price" />
          </div>
          <div>
            <label className="vehiq-overline mb-1 block">{t("sell.saleDate")}</label>
            <DateInput value={saleDate} onChange={setSaleDate} className="vehiq-input py-2.5" testId="mark-sold-date" />
          </div>
          <label className="flex items-start gap-2 text-sm text-vehiq-text cursor-pointer" data-testid="mark-sold-add-entry">
            <input type="checkbox" checked={addEntry} onChange={(e) => setAddEntry(e.target.checked)} className="accent-vehiq-gold mt-1" data-testid="mark-sold-add-entry-checkbox" />
            <span>{t("timeline.addSaleEntry")}</span>
          </label>
        </div>
        <div className="flex justify-end gap-2 mt-6">
          <button onClick={onClose} className="vehiq-btn-secondary" data-testid="mark-sold-cancel">{t("common.cancel")}</button>
          <button onClick={submit} disabled={busy} className="vehiq-btn-primary" data-testid="mark-sold-confirm">
            {busy ? t("common.loading") : t("sell.confirmSold")}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Sold result banner with confetti ---------- */
function SoldResultBanner({ result, vehicle, onClose }) {
  const { t } = useTranslation();
  const U = useUnits(vehicle);
  const cur = result.currency;
  const profit = result.net_result >= 0;
  const label = `${vehicle.make} ${vehicle.model}`;
  return (
    <>
      <Confetti active duration={2400} />
      <div className="fixed inset-x-4 top-24 z-40 flex justify-center pointer-events-none" data-testid="sold-banner">
        <div className={`pointer-events-auto vehiq-card max-w-lg w-full p-5 border-2 ${profit ? "border-vehiq-gold" : "border-red-500/50"}`}>
          <div className="flex items-start gap-3">
            <div className={`h-10 w-10 rounded-full flex items-center justify-center ${profit ? "bg-vehiq-gold-dim text-vehiq-gold" : "bg-red-500/15 text-red-400"}`}>
              <CheckCircle2 size={20} />
            </div>
            <div className="flex-1">
              <div className="vehiq-display text-2xl text-vehiq-text leading-tight">
                {t("sell.congratsTitle", { vehicle: label })}
              </div>
              <div className={`text-lg font-medium mt-1 ${profit ? "text-vehiq-gold" : "text-red-400"}`} data-testid="sold-net-result">
                {profit ? "+" : ""}{U.money(result.net_result, cur, { dp: 0 })} {profit ? "✅" : "❌"}
              </div>
              <div className="text-xs text-vehiq-muted mt-2">
                {t("sell.salePrice")}: {U.money(result.sale_price, cur, { dp: 0 })} · {t("sell.purchasePrice")}: {U.money(result.purchase_price, result.purchase_price_currency, { dp: 0 })} · {t("sell.serviceCost")}: {U.money(result.total_service_cost, cur, { dp: 0 })}
              </div>
            </div>
            <button onClick={onClose} className="text-vehiq-muted hover:text-vehiq-text" data-testid="sold-close" aria-label="close">×</button>
          </div>
        </div>
      </div>
    </>
  );
}


