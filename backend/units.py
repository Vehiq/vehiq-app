"""Units & currencies (Paczka 13/14): mileage stored in km, money stored as amount + currency (no FX)."""
from typing import Iterable, Optional

KM_PER_MILE = 1.609344
CURRENCIES = ("PLN", "GBP", "EUR")
DEFAULT_CURRENCY = "PLN"


def default_units(language: Optional[str]) -> dict:
    return {"distance": "mile", "currency": "GBP"} if (language or "pl") == "en" else {"distance": "km", "currency": "PLN"}


def normalize_units(units: Optional[dict], language: Optional[str] = None) -> dict:
    base = default_units(language)
    u = units or {}
    dist = u.get("distance")
    if dist in ("mi", "mile"):
        base["distance"] = "mile"
    elif dist == "km":
        base["distance"] = "km"
    if u.get("currency") in CURRENCIES:
        base["currency"] = u["currency"]
    return base


def user_units(user: Optional[dict]) -> dict:
    user = user or {}
    return normalize_units(user.get("units"), user.get("language"))


def vehicle_units(vehicle: Optional[dict], base: dict) -> dict:
    """Paczka 15A #7: per-vehicle odometer unit overrides the profile distance (storage stays km)."""
    unit = (vehicle or {}).get("odometer_unit")
    return {**base, "distance": "mile" if unit in ("mile", "mi") else "km"} if unit else dict(base)


def clean_currency(value: Optional[str], fallback: str = DEFAULT_CURRENCY) -> str:
    v = (value or "").upper()
    return v if v in CURRENCIES else fallback


def fmt_distance(km, units: dict, lang: str = "pl") -> str:
    if km in (None, ""):
        return "?"
    km = float(km)
    if units.get("distance") == "mile":
        return f"{round(km / KM_PER_MILE):,} mi"
    return f"{round(km):,}".replace(",", " ") + " km"


def fmt_money(amount, currency: Optional[str], lang: str = "pl") -> str:
    cur = clean_currency(currency)
    n = round(float(amount or 0))
    if lang == "en":
        sym = {"GBP": "£", "EUR": "€"}.get(cur)
        return f"{sym}{n:,}" if sym else f"{n:,} {cur}"
    s = f"{n:,}".replace(",", " ")
    return {"PLN": f"{s} zł", "EUR": f"{s} €", "GBP": f"{s} £"}[cur]


def sum_by_currency(items: Iterable[dict], amount_key: str, currency_key: str = "currency") -> dict:
    out: dict = {}
    for it in items:
        val = it.get(amount_key)
        if not isinstance(val, (int, float)) or not val:
            continue
        cur = clean_currency(it.get(currency_key))
        out[cur] = round(out.get(cur, 0.0) + float(val), 2)
    return out


def merge_totals(*dicts: dict) -> dict:
    out: dict = {}
    for d in dicts:
        for k, v in (d or {}).items():
            out[k] = round(out.get(k, 0.0) + v, 2)
    return out


def primary_currency(totals: dict, preferred: str) -> str:
    if not totals or preferred in totals:
        return preferred
    return max(totals.items(), key=lambda kv: kv[1])[0]
