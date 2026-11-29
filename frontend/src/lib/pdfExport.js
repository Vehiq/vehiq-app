/**
 * Sharago Service-history PDF export — premium dark-on-gold header + tabular body.
 * Uses jsPDF (already installed).
 */
import jsPDF from "jspdf";
import i18n from "@/i18n";
import { serviceTypeLabel, fuelLabel } from "@/lib/labels";
import { fmtDistance, fmtDate } from "@/lib/units";
import { buildTimeline } from "@/components/Timeline";

// Sharago brand palette (Iter 34: navy #0D1626 + blue #2B7FE8)
const BLUE = [43, 127, 232];   // #2B7FE8
const DARK = [13, 22, 38];     // #0D1626
const TEXT = [34, 34, 34];
const MUTED = [107, 112, 144];

const STR = {
  pl: {
    title: "Historia pojazdu", generated: "Wygenerowano", page: "Strona", of: "z", entries: "Liczba wpisów", since: "Od", lastService: "Ostatni serwis",
    workshopEntries: "Wpisy warsztatu", vin: "VIN", plate: "Tablice", mileage: "Przebieg", publicPage: "Strona pojazdu",
    cols: ["Data", "Przebieg", "Typ", "Opis"], noCosts: "Dokument bez kosztów i ceny zakupu.",
  },
  en: {
    title: "Vehicle history", generated: "Generated", page: "Page", of: "of", entries: "Entries", since: "Since", lastService: "Last service",
    workshopEntries: "Workshop entries", vin: "VIN", plate: "Plate", mileage: "Mileage", publicPage: "Vehicle page",
    cols: ["Date", "Mileage", "Type", "Description"], noCosts: "This document contains no costs or purchase price.",
  },
};

const plain = (s) => String(s || "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/^\s*-\s+/gm, "• ");
const dateStr = (lang) => `${fmtDate(new Date().toISOString(), lang)} ${new Date().toTimeString().slice(0, 5)}`;

const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
async function fetchAsDataUrl(url) { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); return toDataUrl(await r.blob()); }
async function fetchFontB64(url) {
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Paczka 16 B5: buyer-facing PDF — never costs or purchase price; DejaVu Sans (Polish glyphs), Sharago logo,
// summary, entries table, footer with generation date + public page URL + QR, "Page X of Y".
export async function exportServicePdf({ vehicle, events, milestones, units, lang = "pl" }) {
  const L = STR[lang] || STR.pl;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const [reg, bold] = await Promise.all([fetchFontB64("/fonts/DejaVuSans.ttf"), fetchFontB64("/fonts/DejaVuSans-Bold.ttf")]);
  doc.addFileToVFS("DejaVuSans.ttf", reg); doc.addFont("DejaVuSans.ttf", "DejaVu", "normal");
  doc.addFileToVFS("DejaVuSans-Bold.ttf", bold); doc.addFont("DejaVuSans-Bold.ttf", "DejaVu", "bold");
  const F = (w = "normal", size = 9, color = TEXT) => { doc.setFont("DejaVu", w); doc.setFontSize(size); doc.setTextColor(...color); };
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 16;
  const isPublic = vehicle.visibility === "public" || vehicle.public === true;
  const publicUrl = isPublic && vehicle.slug ? `${window.location.origin}/vehicles/${vehicle.slug}` : null;
  let logo = null, qr = null;
  try { logo = await fetchAsDataUrl("/email/logo.png"); } catch { /* text fallback */ }
  if (publicUrl) { try { qr = await fetchAsDataUrl(`${process.env.REACT_APP_BACKEND_URL}/api/vehicles/${vehicle.id}/qr`); } catch { /* no QR */ } }

  // Header
  doc.setFillColor(...DARK); doc.rect(0, 0, W, 28, "F");
  if (logo) doc.addImage(logo, "PNG", M, 7, 54, 14); else { F("bold", 18, [255, 255, 255]); doc.text("Sharago", M, 17); }
  F("bold", 11, [255, 255, 255]); doc.text(L.title.toUpperCase(), W - M, 13, { align: "right" });
  F("normal", 8, BLUE); doc.text(`${L.generated}: ${dateStr(lang)}`, W - M, 19, { align: "right" });

  // Vehicle
  let y = 40;
  F("bold", 18); doc.text([vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(" "), M, y);
  y += 7; F("normal", 9, MUTED);
  const meta = [vehicle.engine, vehicle.fuel && fuelLabel(vehicle.fuel, lang),
    vehicle.mileage_current ? `${L.mileage}: ${fmtDistance(vehicle.mileage_current, units, lang)}` : null,
    vehicle.vin ? `${L.vin}: ${vehicle.vin}` : null].filter(Boolean);
  doc.text(meta.join("  ·  "), M, y);

  // Summary
  const items = buildTimeline(events, milestones).flatMap((e) => (e.children?.length ? [e, ...e.children] : [e]));
  const entries = items.filter((e) => !e.milestone);
  const since = items.find((e) => e.type === "purchase")?.date || entries[entries.length - 1]?.date;
  const last = entries.find((e) => !["transport", "excise", "import_duty", "registration_fees", "doc_translation", "purchase_insurance", "formal_other"].includes(e.type));
  y += 8;
  doc.setFillColor(243, 246, 251); doc.roundedRect(M, y - 5, W - 2 * M, 12, 2, 2, "F");
  F("normal", 9);
  doc.text([`${L.entries}: ${entries.length}`, since ? `${L.since}: ${String(since).slice(0, 4)}` : null,
    last ? `${L.lastService}: ${fmtDate(last.date, lang)}` : null,
    `${L.workshopEntries}: ${entries.filter((e) => e.business_name && e.business_verified).length}`].filter(Boolean).join("     "), M + 4, y + 2.5);
  y += 16;

  // Table
  const X = [M, M + 26, M + 54, M + 100];
  const header = () => {
    doc.setFillColor(...DARK); doc.rect(M, y - 5, W - 2 * M, 8, "F");
    F("bold", 8.5, [255, 255, 255]); L.cols.forEach((c, i) => doc.text(c, X[i] + 2, y));
    y += 7;
  };
  header();
  let zebra = false;
  for (const e of items) {
    const type = e.milestone ? i18n.t(`timeline.${e.type}`, { lng: lang }) : (e.title || serviceTypeLabel(e.type, lang));
    const desc = [plain(e.notes ?? e.description), e.business_name && e.business_verified ? `✓ ${i18n.t("history.confirmedBy", { name: e.business_name, lng: lang })}` : (e.workshop || "")].filter(Boolean).join("\n");
    F("normal", 8.5);
    const typeLines = doc.splitTextToSize(type, X[3] - X[2] - 4);
    const descLines = doc.splitTextToSize(desc || "—", W - M - X[3] - 4);
    const rowH = Math.max(typeLines.length, descLines.length) * 4 + 3;
    if (y + rowH > H - 30) { doc.addPage(); y = 22; header(); }
    if (zebra) { doc.setFillColor(248, 249, 252); doc.rect(M, y - 4, W - 2 * M, rowH, "F"); }
    zebra = !zebra;
    F(e.milestone ? "bold" : "normal", 8.5);
    doc.text(fmtDate(e.date, lang), X[0] + 2, y);
    doc.text(e.mileage != null ? fmtDistance(e.mileage, units, lang) : "—", X[1] + 2, y);
    doc.text(typeLines, X[2] + 2, y);
    F("normal", 8.5, e.business_name && e.business_verified ? [16, 120, 80] : TEXT);
    doc.text(descLines, X[3] + 2, y);
    y += rowH;
  }
  y += 4; F("normal", 7.5, MUTED); doc.text(L.noCosts, M, Math.min(y, H - 30));

  // Footer on every page: date, public URL + QR (last page), "Page X of Y"
  const n = doc.internal.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...BLUE); doc.setLineWidth(0.3); doc.line(M, H - 18, W - M, H - 18);
    F("normal", 7.5, MUTED);
    doc.text(`${L.generated}: ${dateStr(lang)}`, M, H - 12);
    if (publicUrl) doc.text(`${L.publicPage}: ${publicUrl}`, M, H - 7.5);
    doc.text(`${L.page} ${i} ${L.of} ${n}`, W - M - (qr && i === n ? 18 : 0), H - 12, { align: "right" });
    if (qr && i === n) doc.addImage(qr, "PNG", W - M - 15, H - 17, 15, 15);
  }
  const fname = `Sharago_${[vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join("_").replace(/\s+/g, "")}_${lang === "en" ? "history" : "historia"}.pdf`;
  doc.save(fname);
}
