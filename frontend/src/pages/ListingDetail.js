import PublicStatus, { errorKind, PUBLIC_TIMEOUT } from "@/components/PublicStatus";
import { useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import api from "@/lib/api";
import { ArrowLeft, Send, Flag, ShieldAlert, Building2, User as UserIcon, Calendar, MapPin } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { useUnits } from "@/lib/units";
import { userCountry, countryFlag, typeLabel } from "@/lib/catalog";

// Paczka 18: ended / deleted listing page must not be indexed.
function NoIndex() {
  useEffect(() => {
    const m = document.createElement("meta");
    m.name = "robots"; m.content = "noindex";
    document.head.appendChild(m);
    return () => m.remove();
  }, []);
  return null;
}

export default function ListingDetail() {
  const { t } = useTranslation();
  const U = useUnits();
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [listing, setListing] = useState(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(null);
  const [active, setActive] = useState(0);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setError(null);
    api.get(`/marketplace/listings/${id}`, { timeout: PUBLIC_TIMEOUT })
      .then(r => setListing(r.data))
      .catch(e => setError(errorKind(e)));
  }, [id, retry]);

  if (error) return <><NoIndex /><PublicStatus kind={error} entity="listing" onRetry={() => setRetry((n) => n + 1)} /></>;
  if (!listing) return <div className="text-vehiq-muted">{t("common.loading")}</div>;
  const isOwner = user?.id === listing.user_id;

  const sendMessage = async (e) => {
    e.preventDefault();
    if (!msg.trim()) return;
    try {
      await api.post("/marketplace/messages", { listing_id: id, receiver_id: listing.user_id, content: msg });
      toast.success(t("marketplace.sent"));
      setMsg("");
      navigate(`/marketplace/messages?listing=${id}&user=${listing.user_id}`);
    } catch { toast.error(t("common.error")); }
  };

  const report = async () => {
    await api.post(`/marketplace/listings/${id}/report`);
    toast.success(t("common.success"));
  };

  return (
    <div className="space-y-6 animate-fade-in" data-testid="listing-detail">
      <button onClick={() => navigate(-1)} className="text-sm text-vehiq-muted hover:text-vehiq-gold inline-flex items-center gap-1">
        <ArrowLeft size={14}/> {t("common.back")}
      </button>
      {listing.country && listing.country !== userCountry(U.lang) && (
        <div className="vehiq-card p-4 border-l-2 border-l-vehiq-gold text-sm text-vehiq-text flex gap-3" data-testid="listing-foreign-notice">
          <span className="text-lg leading-none">{countryFlag(listing.country)}</span><span>{t("mp.foreignNotice")}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="vehiq-card overflow-hidden">
            <div className="aspect-[16/10] bg-vehiq-bg">
              {listing.photos?.[active] ? <img src={listing.photos[active]} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center text-vehiq-muted">{t("lst2.noPhoto")}</div>}
            </div>
            {listing.photos?.length > 1 && (
              <div className="p-3 flex gap-2 overflow-auto">
                {listing.photos.map((p, i) => (
                  <button key={i} onClick={() => setActive(i)} className={`h-16 w-24 flex-shrink-0 rounded overflow-hidden border ${active === i ? "border-vehiq-gold" : "border-vehiq-border"}`}>
                    <img src={p} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="vehiq-card p-6">
            <h1 className="vehiq-display text-3xl text-vehiq-text" data-testid="listing-title">{listing.title}</h1>
            <div className="text-vehiq-gold text-2xl font-medium mt-2">{U.money(listing.price, listing.currency)}</div>
            <div className="text-sm text-vehiq-muted mt-2">{listing.location || "—"} • {typeLabel(listing.type, t)}</div>
            {(listing.year || listing.mileage || listing.condition) && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4 pt-4 border-t border-vehiq-border" data-testid="listing-specs">
                {listing.year && <Spec label={t("vehicle.year")} value={listing.year} />}
                {listing.mileage != null && <Spec label={t("vehicle.mileage")} value={U.dual(listing.mileage, listing.mileage_unit)} />}
                {listing.condition && <Spec label={t("marketplace.conditionLabel")} value={t(`marketplace.conditions.${listing.condition}`, { defaultValue: listing.condition })} />}
                {listing.generations?.length > 0 && <Spec label={t("mp.generation")} value={listing.generations.join(", ")} />}
                {listing.steering && <Spec label={t("marketplace.steeringLabel")} value={t(`marketplace.steering.${listing.steering}`, { defaultValue: listing.steering })} />}
              </div>
            )}
            <div className="text-vehiq-text mt-6 whitespace-pre-wrap">{listing.description || "—"}</div>
            {listing.part?.fits?.length > 0 && (
              <div className="mt-4" data-testid="listing-fits-list">
                <div className="vehiq-overline mb-1">{t("mp.fitsAll")}</div>
                <ul className="text-sm text-vehiq-text list-disc pl-5 space-y-0.5">
                  {listing.part.fits.map((f, i) => (
                    <li key={i}>{[f.make, f.model === "other" ? t("mp.otherModel") : [f.model, (f.generations || []).join("/")].filter(Boolean).join(" "), [f.year_from, f.year_to].filter(Boolean).join("–"), f.engine].filter(Boolean).join(" – ")}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {(listing.category === "rental_car" || listing.category === "rental_garage") && listing.rental && (
            <div className="vehiq-card p-6 space-y-4" data-testid="listing-rental-block">
              <div className="vehiq-overline inline-flex items-center gap-2">{t("lst2.rentTerms")}</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" data-testid="listing-rental-prices">
                {listing.rental.price_per_day != null && (
                  <RentalPrice label={t("ui.rentDay")} amount={listing.rental.price_per_day} currency={listing.rental.currency || listing.currency} highlight />
                )}
                {listing.rental.price_per_week != null && (
                  <RentalPrice label={t("ui.rentWeek")} amount={listing.rental.price_per_week} currency={listing.rental.currency || listing.currency} />
                )}
                {listing.rental.price_per_month != null && (
                  <RentalPrice label={t("ui.rentMonth")} amount={listing.rental.price_per_month} currency={listing.rental.currency || listing.currency} />
                )}
              </div>
              {listing.rental.availability_text && (
                <div className="text-sm">
                  <div className="text-[10px] uppercase tracking-widest text-vehiq-muted mb-1 inline-flex items-center gap-1">
                    <Calendar size={11} /> {t("ui.availability")}
                  </div>
                  <div className="text-vehiq-text">{listing.rental.availability_text}</div>
                </div>
              )}
              {(listing.rental.pickup_location || listing.rental.garage_address) && (
                <div className="text-sm">
                  <div className="text-[10px] uppercase tracking-widest text-vehiq-muted mb-1 inline-flex items-center gap-1">
                    <MapPin size={11} />
                    {listing.category === "rental_car" ? t("ui.pickupPlace") : t("ui.garageAddress")}
                  </div>
                  <div className="text-vehiq-text">
                    {listing.rental.pickup_location || listing.rental.garage_address}
                  </div>
                </div>
              )}
              {listing.rental.requirements && (
                <div className="text-sm">
                  <div className="text-[10px] uppercase tracking-widest text-vehiq-muted mb-1">
                    Wymagania od najemcy
                  </div>
                  <div className="text-vehiq-text whitespace-pre-wrap">{listing.rental.requirements}</div>
                </div>
              )}
              {listing.rental.owner_type === "business" && (
                <div
                  className="inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded bg-vehiq-gold-dim text-vehiq-gold border border-vehiq-gold/30"
                  data-testid="listing-business-badge"
                >
                  <Building2 size={12} /> {t("pubmp.verifiedBiz")}
                  {listing.rental.business_name ? ` · ${listing.rental.business_name}` : ""}
                </div>
              )}
              {listing.rental.owner_type === "private" && (
                <div className="inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded bg-vehiq-bg/60 text-vehiq-muted border border-vehiq-border" data-testid="listing-private-badge">
                  <UserIcon size={12} /> {t("pubmp.private")}
                </div>
              )}
              <div
                className="text-[11px] text-vehiq-muted leading-relaxed border-t border-vehiq-border pt-3 mt-2 inline-flex items-start gap-2"
                data-testid="listing-rental-disclaimer"
              >
                <ShieldAlert size={12} className="text-vehiq-gold mt-0.5 shrink-0" />
                <span>
                  {t("ui.platformDisclaimer")}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4">
          {listing.seller && (
            <div className="vehiq-card p-5">
              <div className="vehiq-overline mb-2">{t("lst2.seller")}</div>
              <div className="flex items-center gap-3">
                {listing.seller.avatar ? <img src={listing.seller.avatar} className="h-12 w-12 rounded-full" alt="" /> : <div className="h-12 w-12 rounded-full bg-vehiq-gold-dim text-vehiq-gold flex items-center justify-center font-bold">{listing.seller.name?.[0]}</div>}
                <div>
                  <div className="text-vehiq-text font-medium">{listing.seller.name}</div>
                  <div className="text-xs text-vehiq-muted">{listing.seller.location || "—"}</div>
                </div>
              </div>
            </div>
          )}

          {!isOwner && user && (
            <form onSubmit={sendMessage} className="vehiq-card p-5 space-y-3">
              <div className="vehiq-overline">{t("marketplace.contact")}</div>
              <textarea value={msg} onChange={(e) => setMsg(e.target.value)} className="vehiq-input" rows={4} placeholder={t("marketplace.message")} data-testid="contact-message" />
              <button type="submit" className="vehiq-btn-primary inline-flex items-center gap-2" data-testid="contact-send"><Send size={14}/> {t("ai.send")}</button>
            </form>
          )}

          {/* Paczka 18: guests see the listing; acting needs an account and brings them back here. */}
          {!user && (
            <div className="vehiq-card p-5 space-y-3" data-testid="listing-guest-actions">
              <div className="vehiq-overline">{t("marketplace.contact")}</div>
              <Link to={`/login?next=${encodeURIComponent(`/marketplace/${id}`)}`} className="vehiq-btn-primary w-full inline-flex items-center justify-center gap-2" data-testid="contact-guest-login"><Send size={14} /> {t("pubmp.writeMessage")}</Link>
              {listing.type === "swap" && <Link to={`/login?next=${encodeURIComponent(`/marketplace/${id}`)}`} className="vehiq-btn-secondary w-full text-center block" data-testid="swap-guest-login">{t("pubmp.proposeSwap")}</Link>}
              <p className="text-xs text-vehiq-muted">{t("pubmp.loginHint")}</p>
              <Link to={`/register?next=${encodeURIComponent("/marketplace/new")}`} className="text-sm text-vehiq-gold hover:underline block" data-testid="listing-guest-list-yours">{t("pubmp.listYours")}</Link>
            </div>
          )}
          {!isOwner && user && (
            <button onClick={report} className="text-sm text-vehiq-muted hover:text-red-400 inline-flex items-center gap-1" data-testid="listing-report"><Flag size={12}/> {t("marketplace.report")}</button>
          )}

          {isOwner && (
            <Link to="/marketplace/messages" className="vehiq-btn-secondary block text-center">{t("marketplace.messages")}</Link>
          )}
        </div>
      </div>
    </div>
  );
}

function Spec({ label, value }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-widest text-vehiq-muted">{label}</div>
      <div className="text-sm text-vehiq-text font-medium">{value}</div>
    </div>
  );
}

function RentalPrice({ label, amount, highlight, currency }) {
  const U = useUnits();
  return (
    <div
      className={`rounded p-3 ${highlight ? "bg-vehiq-gold-dim border border-vehiq-gold/30" : "border border-vehiq-border"}`}
    >
      <div className="text-[10px] uppercase tracking-widest text-vehiq-muted">{label}</div>
      <div className={`text-lg font-medium mt-1 ${highlight ? "text-vehiq-gold" : "text-vehiq-text"}`}>
        {U.money(amount, currency)}
      </div>
    </div>
  );
}
