"""Paczka 15A #3/#4 — one place that takes a vehicle out of every secondary surface.
Called by every path: owner delete, admin delete, archive (status), mark-sold, restore.
Search, sitemap, driver profile and the parts catalogue query vehicles/listings live (no cache),
so removing/hiding the source documents is enough for them."""
from datetime import datetime, timezone

INACTIVE_STATUSES = ("archived", "sold")
# Collections keyed by vehicle_id that belong only to that vehicle and go away with it.
VEHICLE_OWNED = (
    "service_entries", "service_records", "service_history", "mileage_logs",
    "fuel_logs", "reminders", "ai_chats", "ai_descriptions", "project_items", "listings", "swap_listings",
    "vehicle_views", "vehicle_shares", "vehicle_access_codes", "workshop_vehicle_access",
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def purge_vehicle(db, vehicle_id: str) -> dict:
    """Hard removal (explicit delete by owner/admin). Reminders + their send log, listings,
    projects, share token, QR target — all gone. Returns per-collection counts."""
    counts = {}
    rem_ids = [r["id"] async for r in db.reminders.find({"vehicle_id": vehicle_id}, {"_id": 0, "id": 1}) if r.get("id")]
    if rem_ids:
        counts["reminder_sends"] = (await db.reminder_sends.delete_many({"reminder_id": {"$in": rem_ids}})).deleted_count
    for coll in VEHICLE_OWNED:
        n = (await db[coll].delete_many({"vehicle_id": vehicle_id})).deleted_count
        if n:
            counts[coll] = n
    counts["notifications"] = (await db.notifications.delete_many({"vehicle_id": vehicle_id})).deleted_count
    counts["vehicles"] = (await db.vehicles.delete_one({"id": vehicle_id})).deleted_count
    return counts


async def deactivate_vehicle(db, vehicle_id: str) -> dict:
    """Archive / sold: data stays for the owner's Archive; reminders paused (no e-mails, hidden from
    the Terms card), active listings closed. Public /v/, service-book link and QR answer 410."""
    now = _now()
    paused = (await db.reminders.update_many(
        {"vehicle_id": vehicle_id, "paused": {"$ne": True}},
        {"$set": {"paused": True, "paused_reason": "vehicle_inactive", "paused_at": now}},
    )).modified_count
    closed = (await db.listings.update_many(
        {"vehicle_id": vehicle_id, "status": "active"},
        {"$set": {"status": "ended", "ended_reason": "vehicle_inactive", "ended_at": now}},
    )).modified_count
    await db.swap_listings.update_many({"vehicle_id": vehicle_id, "status": "active"}, {"$set": {"status": "ended", "ended_at": now}})
    return {"reminders_paused": paused, "listings_closed": closed}


async def reactivate_vehicle(db, vehicle_id: str) -> dict:
    """Restore from archive: resume reminders only. Listings and the public link stay off — the owner re-enables them."""
    resumed = (await db.reminders.update_many(
        {"vehicle_id": vehicle_id, "paused": True, "paused_reason": "vehicle_inactive"},
        {"$set": {"paused": False}, "$unset": {"paused_reason": "", "paused_at": ""}},
    )).modified_count
    await db.vehicles.update_one({"id": vehicle_id}, {"$set": {"visibility": "private", "public": False, "searchable": False,
                                                            "share_enabled": False}})
    return {"reminders_resumed": resumed}


async def apply_status_change(db, vehicle_id: str, old_status, new_status) -> dict:
    was_inactive = old_status in INACTIVE_STATUSES
    is_inactive = new_status in INACTIVE_STATUSES
    if is_inactive and not was_inactive:
        return await deactivate_vehicle(db, vehicle_id)
    if was_inactive and new_status is not None and not is_inactive:
        return await reactivate_vehicle(db, vehicle_id)
    return {}
