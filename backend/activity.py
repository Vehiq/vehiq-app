"""Activity logging helper + dashboard aggregator."""
from datetime import datetime, timezone, timedelta
import uuid
from db_helper import get_db


async def log_activity(user_id: str, action: str, target_type: str = None, target_id: str = None, label: str = None):
    """Append an activity entry to db.activity_log."""
    db = get_db()
    if db is None:
        return
    await db.activity_log.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "action": action,            # vehicle.create, service.add, listing.create, thread.create, comment.add, mileage.add
        "target_type": target_type,  # vehicle | listing | thread | service | mileage
        "target_id": target_id,
        "label": label,
        "ts": datetime.now(timezone.utc).isoformat(),
    })


async def upcoming_reminders(user_id: str, days: int = 60, limit: int = 5):
    db = get_db()
    today = datetime.now(timezone.utc).date()
    horizon = (today + timedelta(days=days)).isoformat()
    items = await db.reminders.find({
        "user_id": user_id,
        "paused": {"$ne": True},
        "due_date": {"$gte": today.isoformat(), "$lte": horizon},
    }, {"_id": 0}).sort("due_date", 1).limit(limit).to_list(limit)
    # attach vehicle label
    if items:
        v_ids = list({r["vehicle_id"] for r in items})
        vehicles = {}
        async for v in db.vehicles.find({"id": {"$in": v_ids}}, {"_id": 0, "id": 1, "make": 1, "model": 1, "year": 1,
                                                                 "service_reminders_off": 1, "reminder_overrides": 1}):
            vehicles[v["id"]] = v
        from routers.service import service_reminder_hidden
        items = [r for r in items if not service_reminder_hidden(vehicles.get(r["vehicle_id"]) or {}, r.get("type"))]
        for r in items:
            v = vehicles.get(r["vehicle_id"])
            r["vehicle_label"] = f"{v['make']} {v['model']} {v.get('year') or ''}".strip() if v else ""
            try:
                d = datetime.fromisoformat(r["due_date"]).date()
                r["days_until"] = (d - today).days
            except Exception:
                r["days_until"] = None
    return items


async def recent_activity(user_id: str, limit: int = 5):
    db = get_db()
    items = await db.activity_log.find({"user_id": user_id}, {"_id": 0}).sort("ts", -1).limit(limit).to_list(limit)
    return items


async def featured_listings(limit: int = 3, user: dict = None):
    """Paczka 21 A3: up to 3 newest active listings from the user's country (public fields only).
    Old filter `featured: True | missing` skipped every new listing (they store featured: False) → 'No offers'."""
    from routers.marketplace import TYPE_ALIASES, public_listing, user_country
    from sections import hidden_listing_types
    db = get_db()
    types = [x for v in TYPE_ALIASES.values() for x in v]
    f = {"status": "active", "is_demo": {"$ne": True}, "type": {"$in": types, "$nin": await hidden_listing_types(db)},
         "country": user_country(user)}
    if user:
        f["user_id"] = {"$ne": user["id"]}
    items = await db.listings.find(f, {"_id": 0, "id": 1, "title": 1, "price": 1, "currency": 1, "type": 1, "photos": 1,
                                       "location": 1, "city": 1, "make": 1, "model": 1, "year": 1, "created_at": 1}
                                   ).sort("created_at", -1).limit(limit).to_list(limit)
    for i in items:
        i["has_photo"] = bool(i.pop("photos", None))
    return [public_listing(i) for i in items]
