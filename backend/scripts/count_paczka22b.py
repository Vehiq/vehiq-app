"""Paczka 22-2 — READ ONLY. Counts old mismatches between marketplace and garage; changes nothing.
  a) listing "sold" (Vehicle / For parts / Project) while its garage car is still active,
  b) active/paused listing whose car is already sold/archived.
Usage: python scripts/count_paczka22b.py"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from dotenv import load_dotenv  # noqa: E402
from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"))
PART_TYPES = ["part", "parts"]


async def main():
    db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    a = b = 0
    async for l in db.listings.find({"vehicle_id": {"$nin": [None, ""]}, "type": {"$nin": PART_TYPES}},
                                    {"_id": 0, "vehicle_id": 1, "status": 1}):
        v = await db.vehicles.find_one({"id": l["vehicle_id"]}, {"_id": 0, "status": 1})
        if not v:
            continue
        inactive = v.get("status") in ("sold", "archived")
        a += l.get("status") == "sold" and not inactive
        b += l.get("status") in ("active", "paused") and inactive
    print(f"a) sold listing + active car: {a}")
    print(f"b) active/paused listing + sold/archived car: {b}")


if __name__ == "__main__":
    asyncio.run(main())
