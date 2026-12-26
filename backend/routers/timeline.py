"""Iter 49 — Vehicle timeline + Project Mode.

Timeline aggregator merges four sources into a single chronological event
stream for a vehicle:
  - service_entries   (Iter 38 24-subtype service log)
  - mileage_logs      (odometer readings)
  - fuel_logs         (NEW in Iter 49 — schema-only, UI in Iter 50)
  - project_items     (planned/done modifications; only status=done rows
                       surface in the timeline to avoid future events)

Project Mode CRUD lives in this same file so the schema and endpoints stay
co-located.
"""
from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel, Field
from typing import Optional, List, Literal
from datetime import datetime, timezone
import uuid
import logging

from db_helper import get_db
from auth_utils import get_current_user
from sanitizer import sanitize_plain
from units import clean_currency, user_units, sum_by_currency, primary_currency

router = APIRouter(prefix="/vehicles", tags=["timeline"])
logger = logging.getLogger(__name__)


# ---------------- helpers ----------------

async def _owned_vehicle(db, vehicle_id: str, user_id: str) -> dict:
    v = await db.vehicles.find_one({"id": vehicle_id, "user_id": user_id})
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    return v


def _service_type_for_entry(e: dict) -> str:
    """Fine 24-subtype → falls back to legacy 7-type → 'other'."""
    st = e.get("service_type")
    if st:
        return st
    legacy = (e.get("type") or "").lower()
    # rough mapping — timeline UI recognises these keys as icons
    return {
        "oil": "oil_change",
        "inspection": "inspection",
        "mot": "inspection",
        "tires": "tires",
        "insurance": "insurance",
    }.get(legacy, "other")


# ---------------- timeline endpoint ----------------

@router.get("/{vehicle_id}/timeline")
async def get_timeline(
    vehicle_id: str,
    source: Optional[str] = None,  # None|service|fuel|mileage|project
    limit: int = 500,
    user=Depends(get_current_user),
):
    """Return a merged, sorted event list — service + completed projects only.

    Filter with `?source=service|project` — omit to include all.
    Iter 51: fuel and standalone mileage entries were REMOVED from the
    timeline. Fuel lives in the dedicated Fuel tab (its own P&L category);
    mileage is a computed field on the vehicle, not an event list.
    Each event has: {id, source, type, date, mileage, description, cost,
    status, ref_id} so the frontend can render icons + click-through.
    """
    db = get_db()
    veh = await _owned_vehicle(db, vehicle_id, user["id"])
    from routers.service import entry_editable_by

    events: list[dict] = []
    want = (source or "").lower()

    # 1. Service entries
    if want in ("", "service"):
        svc = await db.service_entries.find(
            {"vehicle_id": vehicle_id}, {"_id": 0}
        ).to_list(2000)
        for e in svc:
            events.append({
                "id": f"svc-{e['id']}",
                "source": "service",
                "type": _service_type_for_entry(e),
                "title": e.get("title"),
                "date": e.get("date"),
                "mileage": e.get("mileage"),
                "description": e.get("notes") or e.get("workshop") or "",
                "workshop": e.get("workshop"),
                "cost": e.get("cost"),
                "currency": clean_currency(e.get("currency")),
                "attachments": [a for a in (e.get("attachments") or []) if isinstance(a, str) and a.startswith("http")][:6],
                "status": None,
                "ref_id": e["id"],
                "notes": e.get("notes"),
                "editable": entry_editable_by(e, veh, user["id"]),
                "edited_at": e.get("edited_at"),
                "business_name": e.get("business_name"),
                "business_slug": e.get("business_slug"),
                "business_verified": bool(e.get("business_id") and e.get("business_verified", True)),
            })

    # 2. Project items — only 'done' surface as historical events. Planned
    # ones live in the Project tab, not on the timeline (would clutter with
    # future dates).
    if want in ("", "project"):
        proj = await db.project_items.find(
            {"vehicle_id": vehicle_id, "status": {"$in": ["done", "installed"]}, "history_entry_id": {"$exists": False}, "history_skipped": {"$ne": True}}, {"_id": 0}
        ).to_list(2000)
        for p in proj:
            events.append({
                "id": f"proj-{p['id']}",
                "source": "project",
                "type": "planned",  # icon-mapped to 📐 in frontend
                "date": p.get("completed_date") or p.get("planned_date") or p.get("created_at"),
                "mileage": None,
                "description": f"{p.get('title','')} — {p.get('description') or ''}".strip(" —"),
                "cost": p.get("actual_cost") or p.get("budget"),
                "currency": clean_currency(p.get("currency")),
                "status": p.get("status"),
                "ref_id": p["id"],
            })

    # Sort desc by date (strings compare lexicographically for ISO dates).
    events.sort(key=lambda e: (e.get("date") or ""), reverse=True)
    from routers.vehicles import vehicle_milestones
    return {"events": events[:max(1, min(limit, 2000))], "total": len(events),
            "milestones": vehicle_milestones(veh, include_price=True)}


# ---------------- Project Mode ----------------

TASK_STATUSES = ("todo", "done", "to_buy", "bought", "installed")


class ProjectItemIn(BaseModel):
    type: Literal["modification", "repair", "part"] = "modification"
    title: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    status: Optional[Literal["todo", "done", "to_buy", "bought", "installed"]] = None


class ProjectItemPatch(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    type: Optional[Literal["modification", "repair", "part"]] = None
    status: Optional[Literal["todo", "done", "to_buy", "bought", "installed"]] = None
    history_entry_id: Optional[str] = None
    history_skipped: Optional[bool] = None


def task_is_done(it: dict) -> bool:
    return it.get("status") in ("done", "installed")


def _valid_status(kind: str, status: Optional[str]) -> str:
    if kind == "part":
        return status if status in ("to_buy", "bought", "installed") else ("installed" if status == "done" else "to_buy")
    return "done" if status in ("done", "installed") else "todo"


class ProjectBudgetIn(BaseModel):
    budget: Optional[float] = Field(default=None, ge=0)
    budget_currency: Optional[str] = None
    notes: Optional[str] = Field(default=None, max_length=4000)


def _sum_spent(items: list[dict], currency: str) -> float:
    """Legacy money on items (pre-Paczka 14) — actual_cost, else budget of done items; one currency only."""
    total = 0.0
    for it in items:
        if clean_currency(it.get("currency")) != currency:
            continue
        actual = it.get("actual_cost")
        if isinstance(actual, (int, float)) and actual > 0:
            total += float(actual)
        elif task_is_done(it) and isinstance(it.get("budget"), (int, float)):
            total += float(it["budget"])
    return round(total, 2)


@router.get("/{vehicle_id}/project")
async def get_project(vehicle_id: str, user=Depends(get_current_user)):
    """Project tab: one task list + legacy budget (shown only when it already exists)."""
    db = get_db()
    v = await _owned_vehicle(db, vehicle_id, user["id"])
    items = await db.project_items.find({"vehicle_id": vehicle_id}, {"_id": 0}).sort("created_at", -1).to_list(500)
    for it in items:
        it["type"] = it.get("type") if it.get("type") in ("modification", "repair", "part") else "modification"
        it["status"] = _valid_status(it["type"], it.get("status"))
    items.sort(key=lambda it: (task_is_done(it), "" if not task_is_done(it) else it.get("updated_at", "")), reverse=False)
    cur = clean_currency(v.get("project_budget_currency"), user_units(user)["currency"])
    total_budget = float(v.get("project_budget") or 0.0)
    spent = _sum_spent(items, cur)
    has_money = bool(total_budget or spent)
    return {
        "budget": {
            "total": total_budget, "spent": spent, "currency": cur,
            "remaining": max(0.0, round(total_budget - spent, 2)) if total_budget else 0.0,
            "notes": v.get("project_notes"), "visible": has_money,
        },
        "items": items,
        "progress": {"done": sum(1 for it in items if task_is_done(it)), "total": len(items)},
    }


@router.post("/{vehicle_id}/project/items")
async def add_project_item(vehicle_id: str, payload: ProjectItemIn, user=Depends(get_current_user)):
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    doc = payload.model_dump()
    doc["status"] = _valid_status(doc["type"], doc.get("status"))
    # Iter 50 (Phase C): sanitize free-text HTML before persistence.
    if doc.get("title"):
        doc["title"] = sanitize_plain(doc["title"])
    if doc.get("description"):
        doc["description"] = sanitize_plain(doc["description"])
    now_iso = datetime.now(timezone.utc).isoformat()
    doc.update({
        "id": str(uuid.uuid4()),
        "vehicle_id": vehicle_id,
        "user_id": user["id"],
        "created_at": now_iso,
        "updated_at": now_iso,
    })
    await db.project_items.insert_one(doc)
    doc.pop("_id", None)
    return doc


@router.put("/{vehicle_id}/project/items/{item_id}")
async def update_project_item(
    vehicle_id: str, item_id: str, payload: ProjectItemPatch, user=Depends(get_current_user),
):
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    update = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None}
    if not update:
        raise HTTPException(status_code=400, detail="Nothing to update")
    cur = await db.project_items.find_one({"id": item_id, "vehicle_id": vehicle_id, "user_id": user["id"]}, {"_id": 0})
    if not cur:
        raise HTTPException(status_code=404, detail="Item not found")
    if update.get("title"):
        update["title"] = sanitize_plain(update["title"])
    kind = update.get("type") or cur.get("type") or "modification"
    if "status" in update or "type" in update:
        update["status"] = _valid_status(kind, update.get("status") or cur.get("status"))
        update["completed_date"] = datetime.now(timezone.utc).isoformat() if task_is_done(update) else None
    update["updated_at"] = datetime.now(timezone.utc).isoformat()
    res = await db.project_items.update_one(
        {"id": item_id, "vehicle_id": vehicle_id, "user_id": user["id"]},
        {"$set": update},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Item not found")
    fresh = await db.project_items.find_one({"id": item_id}, {"_id": 0})
    return fresh


@router.delete("/{vehicle_id}/project/items/{item_id}")
async def delete_project_item(vehicle_id: str, item_id: str, user=Depends(get_current_user)):
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    res = await db.project_items.delete_one(
        {"id": item_id, "vehicle_id": vehicle_id, "user_id": user["id"]},
    )
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Item not found")
    return {"ok": True}


@router.patch("/{vehicle_id}/project/budget")
async def set_project_budget(vehicle_id: str, payload: ProjectBudgetIn, user=Depends(get_current_user)):
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    update: dict = {}
    if payload.budget is not None:
        update["project_budget"] = float(payload.budget)
    if payload.budget_currency is not None:
        update["project_budget_currency"] = clean_currency(payload.budget_currency)
    if payload.notes is not None:
        update["project_notes"] = sanitize_plain(payload.notes)
    if not update:
        raise HTTPException(status_code=400, detail="Nothing to update")
    await db.vehicles.update_one({"id": vehicle_id}, {"$set": update})
    return {"ok": True, **update}


# ---------------- fuel_logs (schema-only for Iter 49; UI in Iter 50) ----------------

class FuelLogIn(BaseModel):
    date: str
    liters: float = Field(gt=0)
    price_per_liter: float = Field(ge=0)
    total_cost: Optional[float] = None
    mileage: Optional[int] = Field(default=None, ge=0)
    currency: Optional[str] = None
    full_tank: bool = True
    notes: Optional[str] = Field(default=None, max_length=500)


@router.get("/{vehicle_id}/fuel")
async def list_fuel(vehicle_id: str, user=Depends(get_current_user)):
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    items = await db.fuel_logs.find(
        {"vehicle_id": vehicle_id}, {"_id": 0}
    ).sort("date", -1).to_list(500)
    return items


@router.get("/{vehicle_id}/fuel/stats")
async def fuel_stats(vehicle_id: str, user=Depends(get_current_user)):
    """Iter 50: aggregated fuel stats for FuelTab dashboard.

    - avg_consumption (l/100km) — only computed between consecutive FULL
      tanks (partial refuels distort the reading). None when < 2 full tanks.
    - cost_per_km — total_cost / max-min mileage across all logs.
    - total_cost / total_liters — lifetime.
    - monthly_series — last 12 months buckets for a bar chart.
    """
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    logs = await db.fuel_logs.find(
        {"vehicle_id": vehicle_id}, {"_id": 0}
    ).to_list(2000)

    totals_by_currency = sum_by_currency(logs, "total_cost")
    currency = primary_currency(totals_by_currency, user_units(user)["currency"])
    total_cost = totals_by_currency.get(currency, 0.0)
    total_liters = round(sum(float(f.get("liters") or 0) for f in logs), 2)

    # Consumption between full tanks only.
    full = sorted([f for f in logs if f.get("full_tank") and f.get("mileage")],
                  key=lambda f: int(f["mileage"]))
    avg_consumption = None
    if len(full) >= 2:
        samples = []
        for i in range(1, len(full)):
            km = int(full[i]["mileage"]) - int(full[i - 1]["mileage"])
            liters = float(full[i].get("liters") or 0)
            if km > 0 and liters > 0:
                samples.append(liters / km * 100)
        if samples:
            avg_consumption = round(sum(samples) / len(samples), 2)

    # Cost/km lifetime.
    mileages = [int(f.get("mileage") or 0) for f in logs if f.get("mileage")]
    cost_per_km = None
    if len(mileages) >= 2:
        km_range = max(mileages) - min(mileages)
        if km_range > 0:
            cost_per_km = round(total_cost / km_range, 2)

    # Monthly histogram.
    from datetime import date as _date
    monthly = {}
    for f in logs:
        try:
            d = _date.fromisoformat(str(f.get("date"))[:10])
        except Exception:
            continue
        key = f"{d.year:04d}-{d.month:02d}"
        if clean_currency(f.get("currency")) == currency:
            monthly[key] = round(monthly.get(key, 0.0) + float(f.get("total_cost") or 0), 2)
    monthly_series = [{"month": k, "amount": monthly[k]} for k in sorted(monthly.keys())[-12:]]

    return {
        "total_cost": total_cost,
        "currency": currency,
        "totals_by_currency": totals_by_currency,
        "total_liters": total_liters,
        "avg_consumption": avg_consumption,
        "cost_per_km": cost_per_km,
        "entries": len(logs),
        "monthly_series": monthly_series,
    }


@router.post("/{vehicle_id}/fuel")
async def add_fuel(vehicle_id: str, payload: FuelLogIn, user=Depends(get_current_user)):
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    doc = payload.model_dump()
    if doc.get("notes"):
        doc["notes"] = sanitize_plain(doc["notes"])
    doc["total_cost"] = doc.get("total_cost") or round(doc["liters"] * doc["price_per_liter"], 2)
    doc["currency"] = clean_currency(doc.get("currency"), user_units(user)["currency"])
    doc.update({
        "id": str(uuid.uuid4()),
        "vehicle_id": vehicle_id,
        "user_id": user["id"],
        "created_at": datetime.now(timezone.utc).isoformat(),
    })
    await db.fuel_logs.insert_one(doc)
    doc.pop("_id", None)
    return doc


@router.delete("/{vehicle_id}/fuel/{log_id}")
async def delete_fuel(vehicle_id: str, log_id: str, user=Depends(get_current_user)):
    db = get_db()
    await _owned_vehicle(db, vehicle_id, user["id"])
    res = await db.fuel_logs.delete_one(
        {"id": log_id, "vehicle_id": vehicle_id, "user_id": user["id"]},
    )
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Fuel log not found")
    return {"ok": True}



# ---------------- Fuel QR quick-add lookup (Iter 50) ----------------
# QuickFuelPage lives at /fuel/{short_id} (fuel-cap sticker workflow).
# This endpoint resolves the short_id → full vehicle for the OWNER only,
# so the QuickFuelPage can prefill last mileage / last price.

@router.get("/short/{short_id}/fuel-context")
async def fuel_quick_context(short_id: str, user=Depends(get_current_user)):
    """Return minimal vehicle context + last fuel entry for QuickFuelPage.

    Owner-only lookup by 8-char UUID prefix. Non-owners get 404 (do not
    reveal existence).
    """
    db = get_db()
    safe = "".join(c for c in (short_id or "") if c.isalnum() or c == "-")[:8]
    if not safe or len(safe) < 6:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    v = await db.vehicles.find_one(
        {"id": {"$regex": f"^{safe}"}, "user_id": user["id"]},
        {"_id": 0, "id": 1, "make": 1, "model": 1, "year": 1, "mileage_current": 1, "slug": 1, "status": 1, "odometer_unit": 1},
    )
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    if v.get("status") in ("archived", "sold"):
        raise HTTPException(status_code=403, detail="vehicle_private")  # Paczka 22
    last = await db.fuel_logs.find_one(
        {"vehicle_id": v["id"]}, {"_id": 0, "price_per_liter": 1, "mileage": 1, "date": 1, "currency": 1},
        sort=[("date", -1)],
    )
    return {
        "vehicle": v,
        "last_log": last,
    }
