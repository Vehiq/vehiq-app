"""Paczka 21B — build the demo template (db.demo_template) from real cars. Dry-run by default; writes only with --apply.

  cd backend && python scripts/build_demo_template.py --vehicle-ids <ID_RS4>,<ID_AUSTIN7>                # report
  cd backend && python scripts/build_demo_template.py --vehicle-ids <ID_RS4>,<ID_AUSTIN7> --apply        # write
  add --with-costs to also copy amounts and the purchase price (default: all amounts empty)
  add --sample-dues to give every demo car sample due dates (PL demo: OC +25 d, Przegląd +91 d; EN demo: Insurance +25 d,
      MOT +91 d) — written ONLY into db.demo_template, never to the source cars

Copies: car data (make, model, generation, year, engine, odometer unit, mileage), photos (server-side copies under
R2 `demo-template/` — the source photos are never referenced, changed or deleted), history entries with descriptions
and workshop stamps, due dates (insurance ≈ 25 days, MOT ≈ 3 months after each demo start).
Never copies: VIN, plate, private notes, owner data, listings, messages, workshop access codes, public links, QR.
Re-running with --apply replaces the template (idempotent). Source cars are only read.
"""
import argparse
import asyncio
import os
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

from demo_template import (ENTRY_COST_FIELDS, ENTRY_FIELDS, SKIPPED_FIELDS, TEMPLATE_ID, TEMPLATE_PREFIX,  # noqa: E402
                           VEHICLE_COST_FIELDS, VEHICLE_FIELDS, reminder_offset)


def _r2_key(storage, value):
    if not isinstance(value, str) or not value:
        return None
    if storage and value.startswith(storage.public_url + "/"):
        return value[len(storage.public_url) + 1:]
    if not value.startswith(("http://", "https://", "data:")):
        return value  # a bare key
    return None


def copy_photo(storage, photo, tpl_vid: str, apply: bool):
    """Return the template photo (copied objects under demo-template/). Base64 / external URLs are copied as values."""
    if isinstance(photo, str):
        key = _r2_key(storage, photo)
        if not key:
            return photo
        photo = {"url": photo, "full_key": key}
    pid = photo.get("id") or uuid.uuid4().hex
    out = {"id": pid}
    for src_k, url_k, suffix in (("full_key", "url", "full"), ("thumb_key", "thumb_url", "thumb")):
        key = photo.get(src_k) or _r2_key(storage, photo.get(url_k))
        if not key:
            if photo.get(url_k):
                out[url_k] = photo[url_k]
            continue
        dst = f"{TEMPLATE_PREFIX}{tpl_vid}/{pid}_{suffix}.{key.rsplit('.', 1)[-1] if '.' in key else 'webp'}"
        if apply:
            if not storage:
                raise SystemExit("R2 is not configured — cannot copy photos (nothing written).")
            out[url_k] = storage.copy(key, dst)
        else:
            out[url_k] = f"(copy) {dst}"
        out[src_k] = dst
    return out


async def build(db, vehicle_ids: list, apply: bool, with_costs: bool, storage=None, log=print, sample_dues: bool = False) -> dict:
    now = datetime.now(timezone.utc)
    vehicles, missing = [], []
    for vid in vehicle_ids:
        v = await db.vehicles.find_one({"id": vid, "deleted_at": None}, {"_id": 0})
        if not v:
            missing.append(vid)
            continue
        tpl_vid = uuid.uuid4().hex[:12]
        car = {k: v[k] for k in VEHICLE_FIELDS if v.get(k) is not None}
        if with_costs:
            car.update({k: v[k] for k in VEHICLE_COST_FIELDS if v.get(k) is not None})
        photos = [copy_photo(storage, p, tpl_vid, apply) for p in v.get("photos") or []]
        entries = []
        async for e in db.service_entries.find({"vehicle_id": vid, "deleted_at": None}, {"_id": 0}).sort("date", 1):
            ce = {k: e[k] for k in ENTRY_FIELDS if e.get(k) is not None}
            if with_costs:
                ce.update({k: e[k] for k in ENTRY_COST_FIELDS if e.get(k) is not None})
            entries.append(ce)
        reminders = []
        async for r in db.reminders.find({"vehicle_id": vid, "paused": {"$ne": True}, "done": {"$ne": True}}, {"_id": 0}):
            reminders.append({"type": r.get("type"), "due_in_days": reminder_offset(r.get("type"), r.get("due_date"), now)})
        vehicles.append({**car, "photos": photos, "cover_photo_index": v.get("cover_photo_index") or 0,
                         "entries": entries, "reminders": reminders})
        dues = ", ".join(f"{r['type']} +{r['due_in_days']}d" for r in reminders)
        log(f"  car: {car.get('make')} {car.get('model')} {car.get('year') or ''} — entries: {len(entries)}, "
            f"photos: {len(photos)}, due dates: {len(reminders)} ({dues})")
    log(f"Skipped fields (never copied): {', '.join(SKIPPED_FIELDS)}; also listings, messages, workshop access codes, QR")
    log(f"Amounts and purchase price: {'COPIED (--with-costs)' if with_costs else 'NOT copied (empty)'}")
    if sample_dues:
        log("Sample due dates (--sample-dues, template only): PL demo OC +25d, przeglad +91d; EN demo insurance +25d, mot +91d")
    log("Per language: Road tax/VED/MOT never in the PL demo; OC/AC/przeglad never in the EN demo; others in both")
    if missing:
        log(f"Not found (skipped): {', '.join(missing)}")
    owners = sorted({v["user_id"] for v in await db.vehicles.find({"id": {"$in": vehicle_ids}}, {"_id": 0, "user_id": 1}).to_list(100)})
    doc = {"id": TEMPLATE_ID, "vehicles": vehicles, "with_costs": with_costs, "sample_dues": sample_dues, "built_at": now.isoformat()}
    if apply:
        await db.demo_template.replace_one({"id": TEMPLATE_ID}, doc, upsert=True)
        # Paczka 26: remember the source account (kept outside the sanitised template) so the admin can't delete it
        await db.app_settings.update_one({"key": "demo_source_user_ids"}, {"$set": {"value": owners}}, upsert=True)
        log("Template written (replaces the previous one). New demo accounts get this garage.")
    else:
        log("DRY-RUN — nothing written. Add --apply to write.")
    return doc


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vehicle-ids", required=True)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--with-costs", action="store_true")
    ap.add_argument("--sample-dues", action="store_true")
    a = ap.parse_args()
    db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    import db_helper
    db_helper.set_db(db)  # get_storage reads the R2 settings through the app's db helper
    from storage import get_storage
    storage = await get_storage()
    print(f"== Demo template build ({'APPLY' if a.apply else 'DRY-RUN'}) — R2: {'configured' if storage else 'not configured'}")
    await build(db, [x.strip() for x in a.vehicle_ids.split(",") if x.strip()], a.apply, a.with_costs, storage,
                sample_dues=a.sample_dues)


if __name__ == "__main__":
    asyncio.run(main())
