"""Paczka 17A B4 — assign generations to existing part / "for parts" listings. Dry-run by default; writes only with --apply.

  python scripts/migrate_paczka17a.py           # report
  python scripts/migrate_paczka17a.py --apply   # write the automatic assignments

Rule (idempotent — fits / listings that already have generations are skipped):
 - part listings: each fit (make, model, year_from–year_to) whose years fit inside exactly ONE generation of the
   dictionary → that generation is assigned (years unchanged);
 - "for parts" cars: make, model, year inside exactly ONE generation → assigned;
 - several or no matching generations, or no years → only LISTED for a manual decision, nothing changes;
 - models not in the dictionary → nothing to do (the catalogue shows them under "All years").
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

from generations_service import merged, covering, overrides, canon_make  # noqa: E402
from data.generations import GENERATIONS  # noqa: E402


def code_in_model(make, model):
    """'A4 B7' / 'E90' typed as the model → suggest base model + generation (manual decision only)."""
    mk = canon_make(make)
    words = (model or "").split()
    for base, gens in GENERATIONS.get(mk, {}).items():
        for g in gens:
            if words and words[-1].lower() == g["code"].lower():
                return f"{base} {g['code']}"
    return None

PART = ["part", "parts"]
FOR_PARTS = ["for_parts", "full_parts"]


async def main(apply: bool):
    db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    print(f"== Paczka 17A migration ({'APPLY' if apply else 'DRY-RUN'})")
    ov = await overrides(db)
    auto, manual, no_dict = 0, [], 0
    async for l in db.listings.find({"type": {"$in": PART}, "part.fits": {"$exists": True, "$ne": []}}, {"_id": 0, "id": 1, "title": 1, "part.fits": 1}):
        fits, changed = list(l["part"]["fits"]), False
        for i, f in enumerate(fits):
            if f.get("generations"):
                continue
            gens = merged(f.get("make"), f.get("model"), ov)
            if not gens:
                hint = code_in_model(f.get("make"), f.get("model"))
                if hint:
                    manual.append(f"part {l['id']} fit#{i} {f.get('make')} '{f.get('model')}' looks like model+generation → {hint}? ({l.get('title')})")
                else:
                    no_dict += 1
                continue
            hit = covering(gens, f.get("year_from"), f.get("year_to"))
            if len(hit) == 1:
                fits[i] = {**f, "generations": [hit[0]["code"]]}
                changed, auto = True, auto + 1
                print(f"  auto  part {l['id']} fit#{i} {f.get('make')} {f.get('model')} {f.get('year_from')}–{f.get('year_to')} → {hit[0]['code']}")
            else:
                manual.append(f"part {l['id']} fit#{i} {f.get('make')} {f.get('model')} {f.get('year_from')}–{f.get('year_to')} "
                              f"→ {'/'.join(g['code'] for g in hit) or 'no match'} ({l.get('title')})")
        if changed and apply:
            await db.listings.update_one({"id": l["id"]}, {"$set": {"part.fits": fits}})
    async for l in db.listings.find({"type": {"$in": FOR_PARTS}, "generations": {"$in": [None, []]}}, {"_id": 0, "id": 1, "title": 1, "make": 1, "model": 1, "year": 1}):
        gens = merged(l.get("make"), l.get("model"), ov)
        if not gens:
            hint = code_in_model(l.get("make"), l.get("model"))
            if hint:
                manual.append(f"for_parts {l['id']} {l.get('make')} '{l.get('model')}' looks like model+generation → {hint}? ({l.get('title')})")
            else:
                no_dict += 1
            continue
        hit = covering(gens, l.get("year"), l.get("year"))
        if len(hit) == 1:
            auto += 1
            print(f"  auto  for_parts {l['id']} {l.get('make')} {l.get('model')} {l.get('year')} → {hit[0]['code']}")
            if apply:
                await db.listings.update_one({"id": l["id"]}, {"$set": {"generations": [hit[0]["code"]]}})
        else:
            manual.append(f"for_parts {l['id']} {l.get('make')} {l.get('model')} {l.get('year')} "
                          f"→ {'/'.join(g['code'] for g in hit) or 'no match'} ({l.get('title')})")
    print(f"Automatic assignments: {auto}{'' if apply else ' (not written — dry-run)'}")
    print(f"Model not in the dictionary (left as 'All years'): {no_dict}")
    print(f"For manual decision (unchanged): {len(manual)}")
    for m in manual:
        print(f"  manual {m}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    asyncio.run(main(ap.parse_args().apply))
