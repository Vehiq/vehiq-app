"""Paczka 17A B4: generation dictionary lookups (static list + admin overrides in db.generation_overrides)."""
from datetime import datetime, timezone
from typing import Optional

from data.generations import GENERATIONS, MAKE_ALIASES, MODEL_ALIASES

_MAKES = {m.lower(): m for m in GENERATIONS}


def canon_make(make: Optional[str]) -> Optional[str]:
    k = (make or "").strip().lower()
    return _MAKES.get(MAKE_ALIASES.get(k, k))


def canon_model(make_key: str, model: Optional[str]) -> Optional[str]:
    k = " ".join((model or "").strip().lower().split())
    models = {m.lower(): m for m in GENERATIONS.get(make_key, {})}
    return models.get(k) or models.get(MODEL_ALIASES.get(k, ""))


def label(g: dict) -> str:
    return f"{g['code']} ({g['year_from']}–{g['year_to'] or ''})"


async def overrides(db) -> list:
    return await db.generation_overrides.find({}, {"_id": 0}).to_list(2000)


def merged(make: Optional[str], model: Optional[str], ov: list) -> list:
    """Generations of one model, admin overrides applied (same code → replaced, disabled → hidden). [] = not in dictionary."""
    mk = canon_make(make) or (make or "").strip()
    md = canon_model(mk, model) if canon_make(make) else None
    md = md or " ".join((model or "").strip().split())
    gens = {g["code"]: dict(g) for g in GENERATIONS.get(mk, {}).get(md, [])}
    for o in ov:
        if o.get("make", "").lower() == mk.lower() and o.get("model", "").lower() == md.lower():
            if o.get("disabled"):
                gens.pop(o["code"], None)
            else:
                gens[o["code"]] = {"code": o["code"], "year_from": o["year_from"], "year_to": o.get("year_to")}
    out = sorted(gens.values(), key=lambda g: (g["year_from"], g["code"]))
    return [{**g, "label": label(g)} for g in out]


def _hi(g):
    return g["year_to"] or datetime.now(timezone.utc).year


def covering(gens: list, year_from: Optional[int], year_to: Optional[int]) -> list:
    """Generations whose range fully contains the given years."""
    a, b = year_from or year_to, year_to or year_from
    if not a:
        return []
    return [g for g in gens if g["year_from"] <= a and b <= _hi(g)]


def overlapping(gens: list, year_from: Optional[int], year_to: Optional[int]) -> list:
    a, b = year_from or year_to, year_to or year_from
    if not a:
        return []
    return [g for g in gens if g["year_from"] <= b and a <= _hi(g)]


def apply_to_fit(fit: dict, gens: list) -> dict:
    """Keep only known codes; years default to the generations' span and may only narrow inside it."""
    codes = [c for c in (fit.get("generations") or []) if c in {g["code"] for g in gens}]
    fit = {**fit, "generations": codes}
    if not codes:
        return fit
    chosen = [g for g in gens if g["code"] in codes]
    lo, hi = min(g["year_from"] for g in chosen), max(_hi(g) for g in chosen)
    a = fit.get("year_from") if fit.get("year_from") and lo <= fit["year_from"] <= hi else lo
    b = fit.get("year_to") if fit.get("year_to") and lo <= fit["year_to"] <= hi else hi
    if a > b:
        a, b = lo, hi
    return {**fit, "year_from": a, "year_to": b}


def branch_codes(fit: dict, gens: list) -> list:
    """Catalogue branches of one fit: its generations; legacy fits by years; models without generations → 'all'."""
    if not gens:
        return ["all"]
    if fit.get("generations"):
        return fit["generations"]
    return [g["code"] for g in overlapping(gens, fit.get("year_from"), fit.get("year_to"))] or ["all"]
