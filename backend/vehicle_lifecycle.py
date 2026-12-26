"""Paczka 15A #3/#4 — one place that takes a vehicle out of every secondary surface.
Called by every path: owner delete, admin delete, archive (status), mark-sold, restore.
Search, sitemap, driver profile and the parts catalogue query vehicles/listings live (no cache),
so removing/hiding the source documents is enough for them."""
import asyncio
import logging
from datetime import datetime, timezone

log = logging.getLogger("vehicle_lifecycle")

INACTIVE_STATUSES = ("archived", "sold")
# Collections keyed by vehicle_id that belong only to that vehicle and go away with it.
VEHICLE_OWNED = (
    "service_entries", "service_records", "service_history", "mileage_logs",
    "fuel_logs", "reminders", "ai_chats", "ai_descriptions", "project_items", "listings", "swap_listings",
    "vehicle_views", "vehicle_shares", "vehicle_access_codes", "workshop_vehicle_access",
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


_BG_TASKS: set = set()  # strong refs so background purges are not garbage-collected mid-run


async def delete_vehicle(db, vehicle_id: str, by: str) -> dict:
    """Paczka 16 A2 — step 1 (in the request, a handful of indexed writes, well under 2 s):
    tombstone in vehicles_deleted (deleted_at), remove the vehicle document — from now on it is gone from the
    garage, search, driver profile, sitemap, /v/, QR and every list — and drop its reminders + listings.
    Step 2 (purge_related) runs in the background; it is idempotent and retried by scripts/migrate_paczka16.py."""
    v = await db.vehicles.find_one({"id": vehicle_id}, {"_id": 0})
    if not v:
        return {"vehicles": 0}
    now = _now()
    await db.vehicles_deleted.update_one({"id": vehicle_id}, {"$set": {
        "id": vehicle_id, "user_id": v.get("user_id"), "slug": v.get("slug"), "photos": v.get("photos") or [],
        "deleted_at": now, "deleted_by": by, "purge_status": "pending"}}, upsert=True)
    counts = {"vehicles": (await db.vehicles.delete_one({"id": vehicle_id})).deleted_count}
    counts.update(await _drop_reminders_and_listings(db, vehicle_id))
    task = asyncio.create_task(purge_related(db, vehicle_id))
    _BG_TASKS.add(task)
    task.add_done_callback(_BG_TASKS.discard)
    return counts


async def _drop_reminders_and_listings(db, vehicle_id: str) -> dict:
    counts = {}
    rem_ids = [r["id"] async for r in db.reminders.find({"vehicle_id": vehicle_id}, {"_id": 0, "id": 1}) if r.get("id")]
    if rem_ids:
        counts["reminder_sends"] = (await db.reminder_sends.delete_many({"reminder_id": {"$in": rem_ids}})).deleted_count
    counts["reminders"] = (await db.reminders.delete_many({"vehicle_id": vehicle_id})).deleted_count
    counts["listings"] = (await db.listings.delete_many({"vehicle_id": vehicle_id})).deleted_count
    return counts


async def purge_related(db, vehicle_id: str) -> dict:
    """Step 2 — everything else owned by the vehicle + its R2 photos. Safe to run any number of times."""
    counts = {}
    try:
        counts.update(await _drop_reminders_and_listings(db, vehicle_id))
        for coll in VEHICLE_OWNED:
            n = (await db[coll].delete_many({"vehicle_id": vehicle_id})).deleted_count
            if n:
                counts[coll] = n
        counts["notifications"] = (await db.notifications.delete_many({"vehicle_id": vehicle_id})).deleted_count
        tomb = await db.vehicles_deleted.find_one({"id": vehicle_id}, {"_id": 0, "photos": 1, "slug": 1})
        if tomb and tomb.get("slug"):
            await db.vehicle_views.delete_many({"vehicle_slug": tomb["slug"]})
        counts["r2_photos"] = await _delete_photos((tomb or {}).get("photos") or [])
        await db.vehicles_deleted.update_one({"id": vehicle_id}, {"$set": {"purge_status": "done", "purged_at": _now()},
                                                                   "$unset": {"purge_error": ""}}, upsert=True)
    except Exception as e:  # noqa: BLE001 — recorded, retried by the repair script
        log.exception("vehicle purge failed %s", vehicle_id)
        await db.vehicles_deleted.update_one({"id": vehicle_id}, {"$set": {"purge_status": "failed", "purge_error": str(e)[:300]}})
    return counts


async def _delete_photos(photos: list) -> int:
    from storage import get_storage
    storage = await get_storage()
    if not storage:
        return 0
    n = 0
    for p in photos:
        if not isinstance(p, dict):
            continue
        for k in (p.get("full_key") or p.get("url"), p.get("thumb_key") or p.get("thumb_url")):
            if k:
                await asyncio.to_thread(storage.delete, k)  # boto is blocking — keep the event loop free
                n += 1
    return n


async def deactivate_vehicle(db, vehicle_id: str, sold: bool = False) -> dict:
    """Archive / sold: data stays for the owner's Archive; reminders paused (no e-mails, hidden from
    the Terms card), active listings closed. Public /v/, service-book link and QR answer 410."""
    now = _now()
    paused = (await db.reminders.update_many(
        {"vehicle_id": vehicle_id, "paused": {"$ne": True}},
        {"$set": {"paused": True, "paused_reason": "vehicle_inactive", "paused_at": now}},
    )).modified_count
    if sold:  # Paczka 22-2 3b: car sold in the garage → its active/paused listings are "sold"
        closed = (await db.listings.update_many(
            {"vehicle_id": vehicle_id, "status": {"$in": ["active", "paused"]}},
            {"$set": {"status": "sold", "ended_reason": "vehicle_sold", "ended_at": now}},
        )).modified_count
    else:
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
        return await deactivate_vehicle(db, vehicle_id, sold=new_status == "sold")
    if was_inactive and new_status is not None and not is_inactive:
        return await reactivate_vehicle(db, vehicle_id)
    return {}
