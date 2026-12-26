"""Paczka 24A 3a — align privacy.profile_visible with the one visibility rule the server uses (visibility.py).
Old cars (e.g. demo copies) had visibility "private" but no / a stale privacy.profile_visible, so the switch said ON
while the server (and the garage badge) said PRIVATE. Only that one key is written; visibility itself is never changed.

  cd backend && python scripts/fix_visibility_paczka24a.py           # preview (default): counts + sample ids
  cd backend && python scripts/fix_visibility_paczka24a.py --apply   # write
Idempotent: a second --apply finds 0 cars.
"""
import argparse
import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

from visibility import vehicle_visibility  # noqa: E402


async def run(db, apply: bool, log=print) -> int:
    n, sample = 0, []
    async for v in db.vehicles.find({}, {"_id": 0, "id": 1, "visibility": 1, "public": 1, "privacy": 1}):
        want = vehicle_visibility(v) == "public"
        if (v.get("privacy") or {}).get("profile_visible") is want:
            continue
        n += 1
        if len(sample) < 10:
            sample.append(v["id"])
        if apply:
            priv = v.get("privacy") if isinstance(v.get("privacy"), dict) else {}
            await db.vehicles.update_one({"id": v["id"]}, {"$set": {"privacy": {**priv, "profile_visible": want}}})
    log(f"cars to align: {n} {'(written)' if apply else '(preview — add --apply to write)'}; sample: {', '.join(sample) or '-'}")
    return n


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    asyncio.run(run(AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]], a.apply))
