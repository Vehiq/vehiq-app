"""Paczka 13+14 migration — idempotent, dry-run by default.

Usage:  python scripts/migrate_paczka13_14.py            # count only
        python scripts/migrate_paczka13_14.py --apply    # write
Steps: currency="PLN" where missing; listings country="PL" + canonical type + part category/fits + geo point;
legacy service/fuel keys → canonical; project items → task list (type/status). Nothing is deleted.
"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

APPLY = "--apply" in sys.argv
NO_GEO = "--no-geocode" in sys.argv
MISSING = {"$in": [None, ""]}
SERVICE_ALIASES = {"brakes": "brake_pads", "hamulce": "brake_pads", "maintenance": "other", "Oil change": "oil_change", "oil": "oil_change"}
PART_STATUS = {"planned": "to_buy", "ordered": "to_buy", "in_progress": "bought", "done": "installed", "cancelled": "to_buy"}
TASK_STATUS = {"planned": "todo", "ordered": "todo", "in_progress": "todo", "done": "done", "cancelled": "todo"}


async def step(name, coll, flt, update):
    n = await coll.count_documents(flt)
    print(f"{name:<55} {n}")
    if APPLY and n:
        await coll.update_many(flt, update)


async def main():
    db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    print("MODE:", "APPLY" if APPLY else "DRY-RUN")
    for c in ("service_entries", "fuel_logs", "project_items", "events", "listings"):
        await step(f"{c}: currency := PLN", db[c], {"currency": MISSING}, {"$set": {"currency": "PLN"}})
    for k in ("purchase_price_currency", "sale_price_currency", "current_value_currency", "project_budget_currency"):
        await step(f"vehicles: {k} := PLN", db.vehicles, {k: MISSING}, {"$set": {k: "PLN"}})
    await step("listings: country := PL", db.listings, {"country": MISSING}, {"$set": {"country": "PL"}})
    for old, new in (("car", "vehicle"), ("parts", "part"), ("full_parts", "for_parts")):
        await step(f"listings: type {old} -> {new}", db.listings, {"type": old}, {"$set": {"type": new, "legacy_type": old}})
    for field in ("type", "service_type"):
        for old, new in SERVICE_ALIASES.items():
            await step(f"service_entries: {field} {old!r} -> {new}", db.service_entries, {field: old}, {"$set": {field: new}})
    await step("vehicles: fuel petrol -> petrol_95", db.vehicles, {"fuel": "petrol"}, {"$set": {"fuel": "petrol_95"}})
    await step("project_items: type note -> modification", db.project_items, {"type": {"$nin": ["modification", "repair", "part"]}}, {"$set": {"type": "modification"}})
    for old, new in PART_STATUS.items():
        await step(f"project_items(part): status {old} -> {new}", db.project_items, {"type": "part", "status": old}, {"$set": {"status": new}})
    for old, new in TASK_STATUS.items():
        await step(f"project_items(task): status {old} -> {new}", db.project_items, {"type": {"$ne": "part"}, "status": old}, {"$set": {"status": new}})

    # Part listings: category "other" + fits[] from the listing's own make/model/year.
    parts = await db.listings.find({"type": {"$in": ["part", "parts"]}, "$or": [{"part.part_category": MISSING}, {"part.fits": {"$exists": False}}]},
                                   {"_id": 0, "id": 1, "make": 1, "model": 1, "year": 1, "part": 1}).to_list(10000)
    print(f"{'listings(part): category/fits backfill':<55} {len(parts)}")
    for d in parts:
        part = dict(d.get("part") or {})
        part.setdefault("part_category", None)
        if not part.get("part_category"):
            part["part_category"] = "other"
        mk, md = part.get("part_make") or d.get("make"), part.get("part_model") or d.get("model")
        if not part.get("fits") and mk:
            part["fits"] = [{"make": mk, "model": md or "other", "year_from": part.get("part_year_from") or d.get("year"),
                             "year_to": part.get("part_year_to") or d.get("year"), "other_model": not md}]
        if APPLY:
            await db.listings.update_one({"id": d["id"]}, {"$set": {"part": part}})

    # Geo point from the listing city (Nominatim, 1 req/s, cached 90 days).
    flt = {"geo": {"$exists": False}, "location": {"$nin": [None, ""]}, "type": {"$in": ["vehicle", "part", "for_parts", "project", "car", "parts", "full_parts"]}}
    todo = await db.listings.find(flt, {"_id": 0, "id": 1, "location": 1, "country": 1}).to_list(10000)
    print(f"{'listings: geocode city -> geo':<55} {len(todo)}{' (skipped: --no-geocode)' if NO_GEO else ''}")
    if APPLY and not NO_GEO and todo:
        import db_helper
        db_helper.get_db = lambda: db
        from geocode import geocode
        ok = 0
        for d in todo:
            hit = await geocode(d["location"], d.get("country") or "PL")
            if hit:
                ok += 1
                await db.listings.update_one({"id": d["id"]}, {"$set": {"geo": {"type": "Point", "coordinates": [hit["lng"], hit["lat"]]}}})
        print(f"  geocoded: {ok}/{len(todo)}")
    print("done")


if __name__ == "__main__":
    asyncio.run(main())
