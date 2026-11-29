"""Paczka 16 A2 — finish interrupted vehicle deletions. Dry-run by default; writes only with --apply.

  python scripts/migrate_paczka16.py                         # report
  python scripts/migrate_paczka16.py --apply                 # finish what it found
  python scripts/migrate_paczka16.py --apply --finish-ids a,b  # also fully delete these vehicle ids (owner-reported)

What it does (idempotent — a second run finds nothing):
 1. vehicles_deleted tombstones with purge_status pending/failed → run the background purge again
    (related data + R2 photos), mark done.
 2. Vehicles whose owner profile no longer exists → delete (tombstone + purge).
 3. Orphans of vehicles that are gone (reminders, listings, projects, logs, shares, …) → delete
    (same rule as scripts/migrate_paczka15a.py step 2).
 4. --finish-ids: vehicles the owner tried to delete under 15A (request timed out half-way, record stayed) →
    finish the deletion. Without ids, possible half-deleted cars are only LISTED (never deleted on a guess):
    cars with no history, no reminders, no fuel, no project items and no listing, created > 1 day ago.
"""
import argparse
import asyncio
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

import vehicle_lifecycle as lc  # noqa: E402


async def _tombstone_and_purge(db, vid: str, by: str):
    await lc.delete_vehicle(db, vid, by=by)
    await lc.purge_related(db, vid)  # run inline (the script has no long-lived event loop for the bg task)


async def main(apply: bool, finish_ids: list):
    db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    print(f"== Paczka 16 migration ({'APPLY' if apply else 'DRY-RUN'})")

    pending = [t["id"] async for t in db.vehicles_deleted.find({"purge_status": {"$in": ["pending", "failed"]}}, {"_id": 0, "id": 1})]
    print(f"1. unfinished background purges: {len(pending)}")
    if apply:
        for vid in pending:
            await lc.purge_related(db, vid)

    profiles = set([p["id"] async for p in db.profiles.find({}, {"_id": 0, "id": 1}) if p.get("id")])
    ownerless = [v["id"] async for v in db.vehicles.find({}, {"_id": 0, "id": 1, "user_id": 1}) if v.get("user_id") not in profiles]
    print(f"2. vehicles without an owner profile: {len(ownerless)}")
    if apply:
        for vid in ownerless:
            await _tombstone_and_purge(db, vid, "repair")

    live = set([v["id"] async for v in db.vehicles.find({}, {"_id": 0, "id": 1}) if v.get("id")])
    q = {"$and": [{"vehicle_id": {"$exists": True}}, {"vehicle_id": {"$nin": [None, ""]}}, {"vehicle_id": {"$nin": list(live)}}]}
    print("3. orphans of deleted vehicles:")
    for coll in lc.VEHICLE_OWNED + ("notifications",):
        n = await db[coll].count_documents(q)
        if n:
            print(f"   {coll}: {n}")
            if apply:
                await db[coll].delete_many(q)

    print(f"4. --finish-ids given: {len(finish_ids)}")
    for vid in finish_ids:
        exists = await db.vehicles.find_one({"id": vid}, {"_id": 1})
        print(f"   {vid}: {'found → delete' if exists else 'already gone → purge leftovers'}")
        if apply:
            if exists:
                await _tombstone_and_purge(db, vid, "repair")
            else:
                await lc.purge_related(db, vid)
    cutoff = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    candidates = []
    async for v in db.vehicles.find({"created_at": {"$lt": cutoff}, "status": {"$nin": ["archived", "sold"]}},
                                    {"_id": 0, "id": 1, "make": 1, "model": 1, "user_id": 1}):
        vid = v["id"]
        if any([await db[c].count_documents({"vehicle_id": vid}, limit=1) for c in ("service_entries", "reminders", "fuel_logs", "project_items", "listings", "mileage_logs")]):
            continue
        candidates.append(v)
    print(f"   possible half-deleted cars (listed only, pass --finish-ids to delete): {len(candidates)}")
    for v in candidates[:50]:
        print(f"     {v['id']}  {v.get('make')} {v.get('model')}  owner={v.get('user_id')}")
    print("done" if apply else "dry-run only — re-run with --apply to write")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--finish-ids", default="")
    a = ap.parse_args()
    asyncio.run(main(a.apply, [x.strip() for x in a.finish_ids.split(",") if x.strip()]))
