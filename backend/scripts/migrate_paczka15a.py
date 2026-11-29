"""Paczka 15A — idempotent repair/migration. Dry-run by default; writes only with --apply.

  python scripts/migrate_paczka15a.py            # report only
  python scripts/migrate_paczka15a.py --apply    # make the changes

What it does:
 1. vehicles.odometer_unit (missing) := the owner's profile distance unit ("km" / "mile"; default by profile language).
 2. Orphans of DELETED vehicles (vehicle_id no longer in vehicles): reminders (+ reminder_sends), listings,
    project items, service/fuel/mileage logs, AI chats, shares, access codes, views, workshop access, notifications → deleted.
 3. ARCHIVED / SOLD vehicles: active reminders → paused (paused_reason=vehicle_inactive);
    active listings / swap listings → status "ended" (ended_reason=vehicle_inactive).
Running it twice changes nothing the second time.
"""
import argparse
import asyncio
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

from units import user_units  # noqa: E402
from vehicle_lifecycle import VEHICLE_OWNED, INACTIVE_STATUSES  # noqa: E402


async def main(apply: bool):
    db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    now = datetime.now(timezone.utc).isoformat()
    mode = "APPLY" if apply else "DRY-RUN"
    print(f"== Paczka 15A migration ({mode})")

    # 1. odometer_unit
    owners = {}
    n_unit = {"km": 0, "mile": 0}
    async for v in db.vehicles.find({"odometer_unit": {"$exists": False}}, {"_id": 0, "id": 1, "user_id": 1}):
        uid = v.get("user_id")
        if uid not in owners:
            owners[uid] = user_units(await db.profiles.find_one({"id": uid}, {"_id": 0, "units": 1, "language": 1}))["distance"]
        unit = owners[uid]
        n_unit[unit] += 1
        if apply:
            await db.vehicles.update_one({"id": v["id"], "odometer_unit": {"$exists": False}}, {"$set": {"odometer_unit": unit}})
    print(f"1. vehicles.odometer_unit := owner unit → km: {n_unit['km']}, mile: {n_unit['mile']}")

    # 2. orphans of deleted vehicles
    live = set([v["id"] async for v in db.vehicles.find({}, {"_id": 0, "id": 1}) if v.get("id")])
    print("2. orphans of deleted vehicles:")
    orphan_q = {"$and": [{"vehicle_id": {"$exists": True}}, {"vehicle_id": {"$nin": [None, ""]}}, {"vehicle_id": {"$nin": list(live)}}]}
    orphan_rem = [r["id"] async for r in db.reminders.find(orphan_q, {"_id": 0, "id": 1}) if r.get("id")]
    for coll in ("reminder_sends",) + VEHICLE_OWNED + ("notifications",):
        if coll == "reminder_sends":
            q = {"reminder_id": {"$in": orphan_rem}}
        else:
            q = orphan_q
        n = await db[coll].count_documents(q)
        if n:
            print(f"   {coll}: {n}")
            if apply:
                await db[coll].delete_many(q)

    # 3. archived / sold
    inactive = [v["id"] async for v in db.vehicles.find({"status": {"$in": list(INACTIVE_STATUSES)}}, {"_id": 0, "id": 1})]
    q_rem = {"vehicle_id": {"$in": inactive}, "paused": {"$ne": True}}
    q_lst = {"vehicle_id": {"$in": inactive}, "status": "active"}
    n_rem = await db.reminders.count_documents(q_rem)
    n_lst = await db.listings.count_documents(q_lst)
    n_swp = await db.swap_listings.count_documents(q_lst)
    print(f"3. archived/sold vehicles: {len(inactive)} → reminders to pause: {n_rem}, listings to end: {n_lst}, swap listings to end: {n_swp}")
    if apply:
        await db.reminders.update_many(q_rem, {"$set": {"paused": True, "paused_reason": "vehicle_inactive", "paused_at": now}})
        await db.listings.update_many(q_lst, {"$set": {"status": "ended", "ended_reason": "vehicle_inactive", "ended_at": now}})
        await db.swap_listings.update_many(q_lst, {"$set": {"status": "ended", "ended_at": now}})
    print("done" if apply else "dry-run only — re-run with --apply to write")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    asyncio.run(main(ap.parse_args().apply))
