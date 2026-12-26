"""Paczka 21B: demo garage from db.demo_template (built by scripts/build_demo_template.py).

The template holds sanitised copies only (no VIN, plate, owner data, links, QR, access codes). Photos live under
the R2 prefix `demo-template/` which R2Storage.delete refuses to remove (only the build script may) — so deleting
a demo car / demo account can never touch the template or the owner's original photos.
"""
import uuid
from datetime import datetime, timedelta, timezone

TEMPLATE_ID = "default"
TEMPLATE_PREFIX = "demo-template/"

VEHICLE_FIELDS = ("make", "model", "generation", "year", "engine", "fuel", "color", "body_type", "transmission",
                  "odometer_unit", "mileage_current", "mileage_at_purchase", "condition", "is_project", "purchase_date")
VEHICLE_COST_FIELDS = ("purchase_price", "purchase_price_currency", "current_value", "current_value_currency")
ENTRY_FIELDS = ("service_type", "type", "date", "mileage", "title", "notes", "workshop",
                "business_id", "business_name", "business_slug", "business_verified")
ENTRY_COST_FIELDS = ("cost", "currency")
# Never copied (reported by the dry-run): identity, owner, sharing and money (money only with --with-costs).
SKIPPED_FIELDS = ("vin", "plate", "registration", "notes", "project_notes", "private_notes", "user_id", "slug",
                  "share_token", "public", "visibility", "searchable", "open_to_offers", "active_listing", "qr",
                  "public_share", "privacy", "location", "sale_price", "sale_date", "mileage_at_sale")


# Paczka 24A 1: due dates per demo language. UK-only types never in the PL demo, PL-only types never in the EN demo.
UK_ONLY = {"road_tax", "ved", "mot"}
PL_ONLY = {"oc", "ac", "przeglad", "przegląd"}
SAMPLE_DUES = {"pl": (("OC", 25), ("przeglad", 91)), "en": (("insurance", 25), ("mot", 91))}


def demo_reminders(tv: dict, sample_dues: bool, lang: str) -> list:
    banned = UK_ONLY if lang == "pl" else PL_ONLY
    sample = list(SAMPLE_DUES["en" if lang == "en" else "pl"]) if sample_dues else []
    taken = {t.lower() for t, _ in sample}
    src = [(r["type"], r["due_in_days"]) for r in tv.get("reminders") or []
           if (r.get("type") or "").lower() not in banned | taken]
    return sample + src


async def seed_from_template(db, user_id: str, now: datetime, lang: str = "pl") -> int:
    """Copy the template into a fresh demo account. Empty / missing template → empty garage (0)."""
    tpl = await db.demo_template.find_one({"id": TEMPLATE_ID}, {"_id": 0})
    if not tpl:
        return 0
    from routers.demo import _slugify, _unique_vehicle_slug
    from activity import log_activity
    now_iso = now.isoformat()
    for tv in tpl.get("vehicles") or []:
        v_id = str(uuid.uuid4())
        car = {k: tv[k] for k in (*VEHICLE_FIELDS, *VEHICLE_COST_FIELDS) if tv.get(k) is not None}
        await db.vehicles.insert_one({
            **car, "id": v_id, "user_id": user_id, "status": "active",
            "slug": await _unique_vehicle_slug(db, _slugify(f"{car.get('make', '')}-{car.get('model', '')}-{v_id[:6]}")),
            "photos": [dict(p, template=True) if isinstance(p, dict) else p for p in tv.get("photos") or []],
            "cover_photo_index": tv.get("cover_photo_index") or 0,
            "visibility": "private", "public": False, "public_show_service": False, "searchable": False,
            "privacy": {"profile_visible": False},  # Paczka 24A 3a: switch and badge read the same value
            "is_demo": True, "created_at": now_iso, "updated_at": now_iso,
        })
        for e in tv.get("entries") or []:
            await db.service_entries.insert_one({**{k: e[k] for k in (*ENTRY_FIELDS, *ENTRY_COST_FIELDS) if k in e},
                                                 "id": str(uuid.uuid4()), "vehicle_id": v_id, "user_id": user_id,
                                                 "is_demo": True, "created_at": now_iso})
        label = f"{car.get('make', '')} {car.get('model', '')}".strip()
        for rtype, days in demo_reminders(tv, bool(tpl.get("sample_dues")), lang):
            await db.reminders.insert_one({
                "id": str(uuid.uuid4()), "user_id": user_id, "vehicle_id": v_id, "type": rtype, "note": None,
                "due_date": (now + timedelta(days=int(days))).date().isoformat(),
                "notified": False, "is_demo": True, "created_at": now_iso})
            await log_activity(user_id, "reminder.add", "vehicle", v_id, f"{label} — {rtype}")
        for e in (tv.get("entries") or [])[-3:]:  # Paczka 24A 3c: same source as a normal account (activity log)
            await log_activity(user_id, "service.add", "vehicle", v_id, f"{label} — {e.get('title') or e.get('service_type') or ''}")
    return len(tpl.get("vehicles") or [])


def reminder_offset(rtype: str, due_date: str, now: datetime) -> int:
    """Nearest insurance ≈ 25 days, MOT / inspection ≈ 3 months; other dates keep their distance (min. 7 days)."""
    t = (rtype or "").lower()
    if t in ("oc", "insurance", "ubezpieczenie"):
        return 25
    if t in ("przeglad", "przegląd", "mot", "inspection"):
        return 91
    try:
        due = datetime.fromisoformat(str(due_date)[:10]).replace(tzinfo=timezone.utc)
        return max(7, (due - now).days)
    except ValueError:
        return 30
