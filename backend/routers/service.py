"""Service history router."""
from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel, Field
from typing import Optional, List
from datetime import datetime, timezone
import uuid

from db_helper import get_db
from auth_utils import get_current_user
from units import clean_currency, user_units, sum_by_currency
from sanitizer import tidy_text

router = APIRouter(prefix="/service", tags=["service"])


class ServiceEntryIn(BaseModel):
    vehicle_id: str
    date: str
    type: str  # legacy 7-value type (oil/inspection/repair/tires/insurance/mot/other)
    # Iter 38: fine-grained subcategory (24 values, see frontend SERVICE_CATEGORIES).
    # Optional so legacy rows keep working — treat missing as "other".
    service_type: Optional[str] = None
    workshop: Optional[str] = None
    cost: float = 0
    currency: Optional[str] = None
    mileage: Optional[int] = Field(default=None, ge=0, le=5_000_000)
    notes: Optional[str] = Field(default=None, max_length=4000)
    attachments: Optional[List[str]] = []


def _locked_msg(user: dict) -> str:
    if (user.get("language") or "pl") == "en":
        return "Entry confirmed by a workshop – it cannot be changed or deleted"
    return "Wpis potwierdzony przez warsztat – nie można go zmienić ani usunąć"


async def _check_owner(db, vehicle_id, user_id):
    v = await db.vehicles.find_one({"id": vehicle_id, "user_id": user_id})
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found")


@router.get("/by-vehicle/{vehicle_id}")
async def list_for_vehicle(vehicle_id: str, user=Depends(get_current_user)):
    db = get_db()
    await _check_owner(db, vehicle_id, user["id"])
    items = await db.service_entries.find({"vehicle_id": vehicle_id}, {"_id": 0}).sort("date", -1).to_list(500)
    return items


@router.post("")
async def create(payload: ServiceEntryIn, user=Depends(get_current_user)):
    db = get_db()
    await _check_owner(db, payload.vehicle_id, user["id"])
    doc = payload.model_dump()
    doc["currency"] = clean_currency(doc.get("currency"), user_units(user)["currency"])
    doc["notes"] = tidy_text(doc.get("notes"))
    doc.update({
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "created_at": datetime.now(timezone.utc).isoformat(),
    })
    await db.service_entries.insert_one(doc)
    doc.pop("_id", None)
    from activity import log_activity
    await log_activity(user["id"], "service.add", "vehicle", payload.vehicle_id, f"{payload.type} — {payload.cost} {doc['currency']}")
    # Paczka 1 P3: user's first service entry → flips any pending referral row to "active".
    try:
        from routers.referral import activate_referral_on_service_entry
        await activate_referral_on_service_entry(db, user["id"])
    except Exception:
        pass
    return doc


class ServiceEntryPatch(BaseModel):
    date: Optional[str] = None
    type: Optional[str] = None
    service_type: Optional[str] = Field(default=None, max_length=64)
    workshop: Optional[str] = Field(default=None, max_length=200)
    cost: Optional[float] = None
    currency: Optional[str] = None
    mileage: Optional[int] = Field(default=None, ge=0, le=5_000_000)
    notes: Optional[str] = Field(default=None, max_length=4000)


def _prev_owner_msg(user: dict) -> str:
    if (user.get("language") or "pl") == "en":
        return "Entry added by a previous owner – read only"
    return "Wpis poprzedniego właściciela – tylko do odczytu"


def entry_editable_by(entry: dict, vehicle: dict, user_id: str) -> bool:
    """Owner may change only own entries from the current ownership period; never workshop entries."""
    if entry.get("business_id") or vehicle.get("user_id") != user_id or entry.get("user_id") != user_id:
        return False
    since = vehicle.get("owned_since")
    return not (since and (entry.get("created_at") or "") < since)


async def _editable_entry(db, entry_id: str, user: dict) -> dict:
    e = await db.service_entries.find_one({"id": entry_id}, {"_id": 0})
    v = e and await db.vehicles.find_one({"id": e.get("vehicle_id"), "user_id": user["id"]}, {"_id": 0, "user_id": 1, "owned_since": 1})
    if not e or not v:
        raise HTTPException(status_code=404, detail="Entry not found")
    if e.get("business_id"):
        raise HTTPException(status_code=403, detail=_locked_msg(user))
    if not entry_editable_by(e, v, user["id"]):
        raise HTTPException(status_code=403, detail=_prev_owner_msg(user))
    return e


async def apply_entry_patch(db, entry_id: str, update: dict, actor_id: str) -> dict:
    if "service_type" in update and "type" not in update:
        update["type"] = update["service_type"]
    if "currency" in update:
        update["currency"] = clean_currency(update["currency"])
    if update.get("notes"):
        update["notes"] = tidy_text(update["notes"])
    update["edited_at"] = datetime.now(timezone.utc).isoformat()
    update["edited_by"] = actor_id
    await db.service_entries.update_one({"id": entry_id}, {"$set": update})
    return await db.service_entries.find_one({"id": entry_id}, {"_id": 0})


async def delete_entry_with_audit(db, entry: dict, actor_id: str, actor_role: str) -> None:
    """Hard delete (no trace on the vehicle page) + audit row with the full entry."""
    await db.service_entry_audit.insert_one({
        "id": str(uuid.uuid4()), "action": "delete", "entry_id": entry["id"], "vehicle_id": entry.get("vehicle_id"),
        "actor_id": actor_id, "actor_role": actor_role, "at": datetime.now(timezone.utc).isoformat(),
        "before": {k: v for k, v in entry.items() if k != "_id"},
    })
    await db.service_entries.delete_one({"id": entry["id"]})


@router.put("/{entry_id}")
async def update(entry_id: str, payload: ServiceEntryIn, user=Depends(get_current_user)):
    db = get_db()
    await _editable_entry(db, entry_id, user)
    update = payload.model_dump(exclude_unset=True)
    update.pop("vehicle_id", None)
    return await apply_entry_patch(db, entry_id, update, user["id"])


@router.patch("/{entry_id}")
async def patch(entry_id: str, payload: ServiceEntryPatch, user=Depends(get_current_user)):
    db = get_db()
    await _editable_entry(db, entry_id, user)
    return await apply_entry_patch(db, entry_id, payload.model_dump(exclude_unset=True), user["id"])


@router.delete("/{entry_id}")
async def delete(entry_id: str, user=Depends(get_current_user)):
    db = get_db()
    e = await _editable_entry(db, entry_id, user)
    await delete_entry_with_audit(db, e, user["id"], "owner")
    return {"ok": True}


@router.get("/stats/{vehicle_id}")
async def stats(vehicle_id: str, user=Depends(get_current_user)):
    db = get_db()
    await _check_owner(db, vehicle_id, user["id"])
    veh = await db.vehicles.find_one({"id": vehicle_id}, {"_id": 0, "reminder_overrides": 1, "mileage_current": 1,
                                                          "purchase_date": 1, "mileage_at_purchase": 1, "service_reminders_off": 1}) or {}
    entries = await db.service_entries.find({"vehicle_id": vehicle_id}, {"_id": 0}).to_list(2000)
    monthly = {}
    yearly = {}
    total = 0.0
    for e in entries:
        try:
            d = e.get("date", "")[:10]
            cost = float(e.get("cost") or 0)
            total += cost
            ym = d[:7]
            y = d[:4]
            monthly[ym] = monthly.get(ym, 0) + cost
            yearly[y] = yearly.get(y, 0) + cost
        except Exception:
            continue

    # ---- Iter 39: 12-month rolling series (current year, Jan-Dec) ----
    # New chart shows a full 12-slot series with 0 for months that have no
    # entries, so the UI can render a "grey" bar for empty months.
    now = datetime.now(timezone.utc)
    current_year = now.year
    month_labels_pl = ["sty", "lut", "mar", "kwi", "maj", "cze",
                        "lip", "sie", "wrz", "paź", "lis", "gru"]
    monthly_12m = []
    for m in range(1, 13):
        key = f"{current_year}-{m:02d}"
        monthly_12m.append({
            "month": m,
            "label": month_labels_pl[m - 1],
            "cost": round(monthly.get(key, 0), 2),
            "has_data": key in monthly,
        })

    # ---- Iter 39: service reminders ----
    reminders = [] if veh.get("service_reminders_off") else _compute_reminders(
        entries, veh.get("reminder_overrides") or {}, veh.get("mileage_current"), veh.get("purchase_date"), veh.get("mileage_at_purchase"))

    by_cur = sum_by_currency(entries, "cost")
    return {
        "total": total,
        "totals_by_currency": by_cur,
        "monthly": [{"period": k, "cost": v} for k, v in sorted(monthly.items())],
        "monthly_12m": monthly_12m,
        "yearly": [{"period": k, "cost": v} for k, v in sorted(yearly.items())],
        "count": len(entries),
        "reminders": reminders,
        "service_reminders_off": bool(veh.get("service_reminders_off")),
    }


# ---------------- Iter 39: Service reminders ----------------
# Per-category rules — months and/or km since last entry of that fine-grained
# service_type. Legacy entries without service_type fall back to the coarse
# `type` field (best-effort mapping — see LEGACY_TYPE_MAP on the frontend).
REMINDER_RULES = {
    "oil_change":  {"months": 12, "km": 15000, "label": "Wymiana oleju"},
    "timing_belt": {"km": 100000,               "label": "Rozrząd"},
    "spark_plugs": {"km": 60000,                "label": "Świece zapłonowe"},
    "air_filter":  {"months": 24, "km": 30000,  "label": "Filtr powietrza"},
    "fuel_filter": {"months": 24, "km": 30000,  "label": "Filtr paliwa"},
    "brake_pads":  {"km": 40000,                "label": "Klocki hamulcowe"},
    "brake_discs": {"km": 80000,                "label": "Tarcze hamulcowe"},
    "brake_fluid": {"months": 24,               "label": "Płyn hamulcowy"},
    "tires":       {"months": 60,               "label": "Opony"},
    "battery":     {"months": 48,               "label": "Akumulator"},
    "inspection":  {"months": 12,               "label": "Przegląd techniczny"},
    "ac_service":  {"months": 24,               "label": "Klimatyzacja"},
    "coolant":     {"months": 36,               "label": "Płyn chłodniczy"},
}

# Coarse legacy type → best-guess service_type
_LEGACY_TO_SERVICE_TYPE = {
    "oil": "oil_change",
    "inspection": "inspection",
    "insurance": None,
    "mot": "inspection",
    "tires": "tires",
    "repair": None,
    "other": None,
}


def _months_between(iso_from: str, ref: datetime) -> int:
    try:
        from_dt = datetime.fromisoformat(iso_from[:10])
        delta = (ref.year - from_dt.year) * 12 + (ref.month - from_dt.month)
        return max(0, delta)
    except Exception:
        return 0


def _effective_rule(st: str, overrides: dict) -> Optional[dict]:
    """Paczka 16 A3: owner can change (months/km) or remove a service reminder per vehicle."""
    o = overrides.get(st) or {}
    if o.get("off"):
        return None
    rule = dict(REMINDER_RULES[st])
    for k in ("months", "km"):
        if k in o:
            if o[k]:
                rule[k] = int(o[k])
            else:
                rule.pop(k, None)
    rule["custom"] = bool(o)
    return rule if ("months" in rule or "km" in rule) else None


def _compute_reminders(entries: list, overrides: Optional[dict] = None, mileage_now: Optional[int] = None,
                       purchase_date: Optional[str] = None, mileage_at_purchase: Optional[int] = None) -> list:
    """Build a list of reminder objects — one per REMINDER_RULES category.

    An entry contributes to a category via:
      1. explicit `service_type` (Iter 38 24-value field), OR
      2. legacy coarse `type` mapped through _LEGACY_TO_SERVICE_TYPE.

    Status buckets:
      - overdue  → past the rule threshold
      - due_soon → within 30 days (or 5000 km) of the threshold
      - ok       → not shown to the UI
    """
    from collections import defaultdict
    now = datetime.now(timezone.utc)

    # Group latest entry per category
    latest: dict = defaultdict(lambda: None)
    for e in entries:
        st = e.get("service_type") or _LEGACY_TO_SERVICE_TYPE.get(e.get("type"))
        if not st or st not in REMINDER_RULES:
            continue
        cur = latest[st]
        if cur is None or (e.get("date", "") > cur.get("date", "")):
            latest[st] = e

    out = []
    for st in REMINDER_RULES:
        rule = _effective_rule(st, overrides or {})
        entry = latest.get(st)
        if not entry or not rule:
            # No history yet — nothing to remind about; UI can offer to add
            # the first entry but we don't spam empty rules.
            continue
        # Paczka 24A 2b: entries from before the purchase are history of earlier owners — count from the purchase.
        base_date, base_km = entry.get("date", ""), entry.get("mileage")
        if purchase_date and base_date[:10] < str(purchase_date)[:10]:
            base_date, base_km = str(purchase_date), mileage_at_purchase
        months_since = _months_between(base_date, now)
        status = "ok"
        message_parts = []
        # ---- months rule ----
        if "months" in rule:
            limit_m = rule["months"]
            if months_since > limit_m:
                status = "overdue"
                message_parts.append(
                    f"Ostatnia usługa {months_since} mies. temu (zalecana co {limit_m})."
                )
            elif limit_m - months_since <= 1:
                if status == "ok":
                    status = "due_soon"
                message_parts.append(
                    f"Termin wkrótce — ostatnia {months_since} mies. temu (limit {limit_m})."
                )
        # ---- km rule (stored km; UI formats in the car's odometer unit) ----
        if "km" in rule and mileage_now and base_km is not None:
            km_since = int(mileage_now) - int(base_km)
            if km_since > rule["km"]:
                status = "overdue"
            elif rule["km"] - km_since <= 1000 and status == "ok":
                status = "due_soon"
        if status == "ok":
            continue
        if status == "overdue" and not purchase_date:
            status = "no_data"  # Paczka 24A 2b: no purchase date → we can't tell → "No data – add an entry"
        out.append({
            "service_type": st,
            "label": rule.get("label", st),
            "status": status,
            "last_date": entry.get("date"),
            "months_since": months_since,
            "rule": rule,
            "message": " ".join(message_parts) if message_parts else None,
        })

    # Sort: overdue first, then due_soon
    out.sort(key=lambda r: ({"overdue": 0, "due_soon": 1}.get(r["status"], 2), -r["months_since"]))
    return out


class ReminderRuleIn(BaseModel):
    months: Optional[int] = Field(None, ge=0, le=240)
    km: Optional[int] = Field(None, ge=0, le=1_000_000)


@router.put("/reminder-rules/{vehicle_id}/{service_type}")
async def edit_reminder_rule(vehicle_id: str, service_type: str, payload: ReminderRuleIn, user=Depends(get_current_user)):
    db = get_db()
    await _check_owner(db, vehicle_id, user["id"])
    if service_type not in REMINDER_RULES:
        raise HTTPException(status_code=404, detail="Unknown reminder")
    await db.vehicles.update_one({"id": vehicle_id}, {"$set": {f"reminder_overrides.{service_type}": {"months": payload.months, "km": payload.km}}})
    return {"ok": True}


@router.delete("/reminder-rules/{vehicle_id}/{service_type}")
async def delete_reminder_rule(vehicle_id: str, service_type: str, user=Depends(get_current_user)):
    db = get_db()
    await _check_owner(db, vehicle_id, user["id"])
    if service_type not in REMINDER_RULES:
        raise HTTPException(status_code=404, detail="Unknown reminder")
    await db.vehicles.update_one({"id": vehicle_id}, {"$set": {f"reminder_overrides.{service_type}": {"off": True}}})
    return {"ok": True}


def service_reminder_hidden(v: dict, rtype: Optional[str]) -> bool:
    """Paczka 24A 2a: a dated reminder of a service type the owner switched off (or all, for the car) is not a notification."""
    st = (rtype or "").lower()
    if st not in REMINDER_RULES:
        return False
    return bool(v.get("service_reminders_off") or ((v.get("reminder_overrides") or {}).get(st) or {}).get("off"))
