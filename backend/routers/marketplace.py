from rate_guard import rate_limit, guest_rate_limit
"""Marketplace router — listings + messaging."""
from fastapi import APIRouter, HTTPException, Depends, Query, Header
from pydantic import BaseModel, Field, field_validator, model_validator
from typing import Optional, List, Literal
from datetime import datetime, timezone
import uuid
import asyncio

from db_helper import get_db
from auth_utils import get_current_user, get_optional_user
from email_service import send_email, fire_and_forget, send_notification, tpl_new_message
from activity import log_activity
from sanitizer import sanitize_plain
from sections import hidden_listing_types
from generations_service import merged, apply_to_fit, branch_codes, covering, overrides as gen_overrides

router = APIRouter(prefix="/marketplace", tags=["marketplace"])

# ---- Paczka 14 B7/B8: 4 listing types, country, catalogue ----
GUEST_LIMIT = Depends(guest_rate_limit("mp_guest", 240, 60))  # Paczka 18: per-IP limit for anonymous browsing
LISTING_TYPES = ("vehicle", "part", "for_parts", "project")
TYPE_ALIASES = {"vehicle": ["vehicle", "car"], "part": ["part", "parts"], "for_parts": ["for_parts", "full_parts"], "project": ["project"]}
LEGACY_TYPE = {"car": "vehicle", "parts": "part", "full_parts": "for_parts"}
PART_CATEGORIES = ("engine", "timing", "fuel_system", "ignition", "cooling", "exhaust", "clutch_gearbox", "driveline",
                   "suspension", "steering", "brakes", "wheels", "body", "lighting", "interior", "electrics",
                   "air_con", "filters", "other")
WORKING_PARTS = ("engine", "gearbox", "electrics", "suspension", "body", "interior")
SORTS = {"newest": [("featured", -1), ("created_at", -1)], "price_asc": [("price", 1)], "price_desc": [("price", -1)],
         "mileage_asc": [("mileage", 1)]}


def user_country(user: Optional[dict]) -> str:
    return "GB" if (user or {}).get("language") == "en" else "PL"


async def normalize_listing(doc: dict, user: dict) -> dict:
    """Canonical type, country, currency, geo point from the city, validated type-specific fields."""
    from units import clean_currency, user_units
    out: dict = {}
    t = LEGACY_TYPE.get(doc.get("type"), doc.get("type"))
    out["type"] = t
    out["country"] = (doc.get("country") or user_country(user)).upper()[:2]
    out["currency"] = clean_currency(doc.get("currency"), user_units(user)["currency"])
    if t == "part":
        part = dict(doc.get("part") or {})
        if part.get("part_category") not in PART_CATEGORIES:
            part["part_category"] = "other"
        mk, md = part.get("part_make") or doc.get("make"), part.get("part_model") or doc.get("model")
        if not part.get("fits") and mk:  # legacy API clients: derive the fit from make/model
            part["fits"] = [{"make": mk, "model": md or "other", "year_from": part.get("part_year_from") or doc.get("year"),
                             "year_to": part.get("part_year_to") or doc.get("year"), "other_model": not md}]
        part["fits"] = [{**f, "model": f["model"] if not f.get("other_model") else "other"} for f in (part.get("fits") or [])][:10]
        ov = await gen_overrides(get_db())
        part["fits"] = [apply_to_fit(f, merged(f.get("make"), f.get("model"), ov)) for f in part["fits"]]
        out["part"] = part
    if t == "for_parts":
        gens = merged(doc.get("make"), doc.get("model"), await gen_overrides(get_db()))
        out["generations"] = [c for c in (doc.get("generations") or []) if c in {g["code"] for g in gens}]
    if doc.get("working") is not None:
        out["working"] = [w for w in doc["working"] if w in WORKING_PARTS]
    if doc.get("stage") is not None:
        out["stage"] = max(0, min(100, int(doc["stage"])))
    if doc.get("documents") and doc["documents"] not in ("registered", "unregistered", "unclear"):
        raise HTTPException(status_code=422, detail="invalid_documents")
    for k in ("done_text", "todo_text"):
        if doc.get(k):
            out[k] = sanitize_plain(doc[k])[:2000]
    city = (doc.get("location") or "").strip()
    if city and t in LISTING_TYPES:
        from geocode import geocode
        hit = await geocode(city, out["country"])
        if hit:
            out["geo"] = {"type": "Point", "coordinates": [hit["lng"], hit["lat"]]}
    return out


@router.get("/generations", dependencies=[GUEST_LIMIT])
async def list_generations(make: str, model: str, year: Optional[int] = None):
    """Paczka 17A B4: generations of a model ([] = not in the dictionary); ?year= → only those covering that year."""
    gens = merged(make, model, await gen_overrides(get_db()))
    return {"items": covering(gens, year, year) if year else gens}


@router.get("/parts/tree", dependencies=[GUEST_LIMIT])
async def parts_tree(make: Optional[str] = None, model: Optional[str] = None, generation: Optional[str] = None,
                     category: Optional[str] = None, country: Optional[str] = None, international: bool = False,
                     user=Depends(get_optional_user)):
    """Catalogue: Make → Model → Generation → Category → listings. Only branches that have listings; one listing
    fitting 2 generations shows in both. Models without generations in the dictionary → single 'all' branch."""
    db = get_db()
    f = {"status": "active", "type": {"$in": TYPE_ALIASES["part"]}, "is_demo": {"$ne": True}, "part.fits": {"$exists": True, "$ne": []}}
    if not international:
        f["country"] = (country or user_country(user)).upper()
    docs = await db.listings.find(f, {"_id": 0, "id": 1, "part": 1}).to_list(5000)
    ov = await gen_overrides(db)
    gen_cache: dict = {}
    path = [("make", make), ("model", model), ("generation", generation), ("category", category)]
    level = next((i for i, (_, v) in enumerate(path) if not v), 4)
    counts: dict = {}
    labels: dict = {}
    matched: list = []
    for d in docs:
        cat = (d.get("part") or {}).get("part_category") or "other"
        hit = False
        for fit in (d.get("part") or {}).get("fits") or []:
            key = (fit.get("make"), fit.get("model"))
            if key not in gen_cache:
                gen_cache[key] = merged(*key, ov)
            gens = gen_cache[key]
            for code in (branch_codes(fit, gens) if level >= 2 else [None]):
                vals = {"make": fit.get("make"), "model": fit.get("model"), "generation": code, "category": cat}
                if any(vals[k] != v for k, v in path[:level]):
                    continue
                hit = True
                if level < 4:
                    counts.setdefault(vals[path[level][0]], set()).add(d["id"])
                    if level == 2:
                        labels[code] = next(({"label": g["label"], "year_from": g["year_from"], "year_to": g["year_to"]}
                                             for g in gens if g["code"] == code), {})
        if hit and level == 4:
            matched.append(d["id"])
    opts = [{"key": k, "count": len(v), **(labels.get(k, {}) if level == 2 else {})} for k, v in counts.items()]
    if level == 2:  # generations in chronological order, 'all' last
        order = {g["code"]: i for i, g in enumerate(merged(make, model, ov))}
        opts.sort(key=lambda o: order.get(o["key"], 10_000))
    else:
        opts.sort(key=lambda o: (-o["count"], o["key"]))
    return {"level": ["make", "model", "generation", "category", "listings"][level], "options": opts, "listing_ids": matched}


def _empty_to_none(v):
    """Coerce '' → None on ingest so Optional[str] fields accept empty form inputs.

    FastAPI/Pydantic v2 rejects `null` for non-Optional str, and treats empty
    strings inconsistently across nested models. Frontend forms often submit
    `""` for cleared inputs — this validator normalises them to `None` so the
    downstream logic (which uses `if payload.field:` truthiness) stays sane.
    """
    if isinstance(v, str) and v.strip() == "":
        return None
    return v


class DesiredSwap(BaseModel):
    make: Optional[str] = None
    model: Optional[str] = None
    year_from: Optional[int] = None
    year_to: Optional[int] = None
    condition: Optional[str] = None  # any | running | clean

    @field_validator("make", "model", "condition", mode="before")
    @classmethod
    def _empty_str(cls, v):
        return _empty_to_none(v)


class RentalDetails(BaseModel):
    """Rental-specific fields (only relevant when category is rental_car / rental_garage)."""
    price_per_day: Optional[float] = None
    price_per_week: Optional[float] = None
    price_per_month: Optional[float] = None
    currency: Optional[str] = "PLN"
    availability_text: Optional[str] = None
    pickup_location: Optional[str] = None  # rental_car
    garage_address: Optional[str] = None   # rental_garage
    requirements: Optional[str] = None
    owner_type: Optional[str] = None       # private | business
    business_name: Optional[str] = None
    # Change 27 (Iter 52a) — car-only extras
    deposit: Optional[float] = None
    min_days: Optional[int] = None
    max_days: Optional[int] = None
    delivery: Optional[bool] = None
    delivery_radius_km: Optional[int] = None
    min_driver_age: Optional[int] = None
    min_license_years: Optional[int] = None
    # Change 27 (Iter 52a) — garage-only extras
    garage_type: Optional[str] = None       # closed | parking | canopy | workshop
    area_m2: Optional[float] = None
    height_m: Optional[float] = None
    monitoring: Optional[bool] = None
    access_24h: Optional[bool] = None
    electricity: Optional[bool] = None
    heating: Optional[bool] = None

    @field_validator(
        "currency", "availability_text", "pickup_location", "garage_address",
        "requirements", "owner_type", "business_name", "garage_type",
        mode="before",
    )
    @classmethod
    def _empty_str(cls, v):
        return _empty_to_none(v)


class ServiceDetails(BaseModel):
    """Service-listing fields (category='service'). All optional except pricing_type."""
    pricing_type: Optional[str] = None  # hourly | fixed | negotiable
    price_from: Optional[float] = None
    coverage_area: Optional[str] = None  # miasto lub "cała Polska"
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    # Iter 54b — extended
    service_category: Optional[str] = None  # mechanic | body | detailing | tires | electric | tuning | other
    price_type: Optional[str] = None        # hourly | fixed | quote

    @field_validator("pricing_type", "coverage_area", "contact_phone", "contact_email",
                      "service_category", "price_type", mode="before")
    @classmethod
    def _empty_str(cls, v):
        return _empty_to_none(v)


class PartFit(BaseModel):
    make: str = Field(min_length=1, max_length=40)
    model: str = Field(min_length=1, max_length=60)
    year_from: Optional[int] = Field(default=None, ge=1900, le=2100)
    year_to: Optional[int] = Field(default=None, ge=1900, le=2100)
    engine: Optional[str] = Field(default=None, max_length=30)  # Paczka 16 B7, e.g. 2.0 TFSI / OM602
    other_model: bool = False
    generations: Optional[List[str]] = Field(default=None, max_length=10)  # Paczka 17A B4: codes from the dictionary


class PartDetails(BaseModel):
    """Iter 54b — part-listing fields (type='parts'). Paczka 14: fits[] builds the catalogue tree."""
    fits: Optional[List[PartFit]] = None
    name: Optional[str] = Field(default=None, max_length=80)  # Paczka 16 B7: what the part is
    part_category: Optional[str] = None      # engine | transmission | ...
    part_subcategory: Optional[str] = None
    part_condition: Optional[str] = None     # new | used | refurbished
    part_make: Optional[str] = None
    part_model: Optional[str] = None
    part_year_from: Optional[int] = None
    part_year_to: Optional[int] = None
    part_oem: Optional[str] = None
    shipping: Optional[bool] = None
    price_type: Optional[str] = None         # fixed | negotiable

    @field_validator("part_category", "part_subcategory", "part_condition",
                      "part_make", "part_model", "part_oem", "price_type",
                      mode="before")
    @classmethod
    def _empty_str(cls, v):
        return _empty_to_none(v)


RENTAL_CATEGORIES = {"rental_car", "rental_garage"}
SERVICE_CATEGORIES = {"service"}
ALL_CATEGORIES = RENTAL_CATEGORIES | SERVICE_CATEGORIES


class ListingIn(BaseModel):
    type: Optional[str] = "car"  # car | parts | swap | full_parts | project | rental | service
    # New field parallel to `type` — initially used for rental classification
    # (rental_car / rental_garage) and now `service`. Leave None for classic
    # listings — `type` stays the source of truth there. See docs/listings.md.
    category: Optional[str] = None
    title: Optional[str] = ""
    description: Optional[str] = ""
    price: Optional[float] = 0
    location: Optional[str] = None
    photos: Optional[List[str]] = []
    vehicle_id: Optional[str] = None
    make: Optional[str] = None
    model: Optional[str] = None
    # Sell-vehicle / project / rental
    condition: Optional[str] = None  # running | damaged_runs | damaged_dead | restoration
    mileage: Optional[int] = None  # always km
    mileage_unit: Optional[Literal["km", "mile"]] = None  # Paczka 15A #6: unit the seller entered (original odometer unit)
    steering: Optional[str] = None  # left | right
    year: Optional[int] = None
    # Parts
    parts_category: Optional[str] = None  # main category id
    parts_subcategory: Optional[str] = None  # subcategory id
    # Swap
    desired_swaps: Optional[List[DesiredSwap]] = None  # max 5
    # Rental-only nested object
    rental: Optional[RentalDetails] = None
    # Service-only nested object (category == 'service')
    service: Optional[ServiceDetails] = None
    # Iter 54b — parts-only nested object (type == 'parts')
    part: Optional[PartDetails] = None
    # Paczka 10 A5: consent to promote the listing on Sharago social media (default off).
    promo_consent: Optional[bool] = None
    # Paczka 14 B7: country + currency + type-specific fields.
    country: Optional[str] = None
    currency: Optional[str] = None
    fuel: Optional[str] = None
    transmission: Optional[str] = None
    body_type: Optional[str] = None
    power_hp: Optional[int] = None
    engine: Optional[str] = None
    working: Optional[List[str]] = None
    parts_separately: Optional[bool] = None
    stage: Optional[int] = None
    done_text: Optional[str] = None
    todo_text: Optional[str] = None
    documents: Optional[str] = None
    generations: Optional[List[str]] = Field(default=None, max_length=10)  # Paczka 17A B4: "for parts" car generation(s)

    @field_validator(
        "type", "category", "title", "description", "location", "vehicle_id",
        "make", "model", "condition", "steering",
        "parts_category", "parts_subcategory",
        mode="before",
    )
    @classmethod
    def _empty_str(cls, v):
        return _empty_to_none(v)

    @model_validator(mode="after")
    def _apply_defaults(self):
        # Restore defaults after empty-string coercion so downstream code that
        # relies on non-null `type` / `title` keeps working.
        if self.type is None:
            self.type = "car"
        if self.title is None:
            self.title = ""
        if self.description is None:
            self.description = ""
        if self.price is None:
            self.price = 0
        return self


class MessageIn(BaseModel):
    listing_id: str
    receiver_id: str
    content: str


def _strip_owner(l: dict) -> dict:
    return l


# Paczka 18: fields that never leave the backend for anyone but the listing owner.
PRIVATE_LISTING_FIELDS = (
    "contact_email", "contact_phone", "promo_consent", "promo_consent_at", "promo_consent_withdrawn_at",
    "geo", "report_count", "vin", "plate", "registration", "registration_number", "is_demo", "legacy_type",
    "vehicle_id", "ended_reason", "ended_at", "moderation", "admin_note",
)


SELLER_FIELDS = {"_id": 0, "id": 1, "name": 1, "avatar": 1, "location": 1, "created_at": 1, "slug": 1, "auth_provider": 1, "name_source": 1}


def seller_card(p: Optional[dict]) -> Optional[dict]:
    """Paczka 17A A2: a Google full name is never shown unless the user set it as their name; else the @username (slug)."""
    if not p:
        return None
    src = p.get("name_source") or ("google" if p.get("auth_provider") == "google" else "user")
    name = p.get("name") if src == "user" else (p.get("slug") or "")
    return {"id": p["id"], "name": name or p.get("slug") or "", "avatar": p.get("avatar"),
            "location": p.get("location"), "created_at": p.get("created_at")}


async def viewer_is_admin(authorization: Optional[str], user: Optional[dict]) -> bool:
    if (user or {}).get("role") == "admin":
        return True
    if not authorization:
        return False
    try:
        from auth_utils import get_admin
        await get_admin(authorization)
        return True
    except Exception:
        return False


def public_listing(l: dict) -> dict:
    out = {k: v for k, v in l.items() if k not in PRIVATE_LISTING_FIELDS}
    if isinstance(out.get("rental"), dict):
        out["rental"] = {k: v for k, v in out["rental"].items() if k not in ("garage_address", "contact_phone", "contact_email")}
    return out


@router.get("/listings", dependencies=[GUEST_LIMIT])
async def list_listings(
    type: Optional[str] = None,
    category: Optional[str] = None,
    q: Optional[str] = None,
    make: Optional[str] = None,
    model: Optional[str] = None,
    min_price: Optional[float] = None,
    max_price: Optional[float] = None,
    location: Optional[str] = None,
    condition: Optional[str] = None,
    steering: Optional[str] = None,
    parts_category: Optional[str] = None,
    parts_subcategory: Optional[str] = None,
    min_mileage: Optional[int] = None,
    max_mileage: Optional[int] = None,
    country: Optional[str] = None,
    international: bool = False,
    year_from: Optional[int] = None,
    year_to: Optional[int] = None,
    fuel: Optional[str] = None,
    transmission: Optional[str] = None,
    body_type: Optional[str] = None,
    part_condition: Optional[str] = None,
    part_category: Optional[str] = None,
    shipping: Optional[bool] = None,
    parts_separately: Optional[bool] = None,
    documents: Optional[str] = None,
    min_stage: Optional[int] = None,
    generation: Optional[str] = None,
    fit_year: Optional[int] = None,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    radius: int = 25,
    sort: str = "newest",
    ids: Optional[str] = None,
    status: str = "active",
    page: int = 1,
    limit: int = 10,
    user=Depends(get_optional_user),
    authorization: Optional[str] = Header(None),
):
    db = get_db()
    f = {"status": "active"}  # Paczka 18: public list = active listings only (status param ignored)
    # Hide demo seed data from public marketplace browsing (Iter 30).
    # Demo users see public listings + their own demo seeds (not other demos').
    if not user:
        f["is_demo"] = {"$ne": True}
    elif user.get("is_demo"):
        f["$or"] = [{"is_demo": {"$ne": True}}, {"user_id": user["id"]}]
    else:
        f["is_demo"] = {"$ne": True}
    if ids:
        f["id"] = {"$in": [i for i in ids.split(",") if i][:100]}
    hidden = await hidden_listing_types(db)  # Paczka 21 A4: listings of switched-off sections stay in the DB, not shown
    if hidden:
        f.setdefault("$and", []).append({"type": {"$nin": hidden}})
    if type:
        types = [t.strip() for t in type.split(",") if t.strip()]
        expanded = sorted({x for t in types for x in TYPE_ALIASES.get(t, [t])})
        f["type"] = {"$in": expanded}
    if not international and country and not category and not (type and set(type.split(",")) & {"rental", "swap", "service"}):
        f["country"] = country.upper()
    if category:
        # `rental` shorthand → matches both rental_car + rental_garage
        if category == "rental":
            f["category"] = {"$in": ["rental_car", "rental_garage"]}
        elif category == "service":
            f["category"] = "service"
        else:
            cats = [c.strip() for c in category.split(",") if c.strip()]
            f["category"] = {"$in": cats} if len(cats) > 1 else cats[0]
    import re as _re
    if make:
        f["make"] = {"$regex": f"^{_re.escape(make[:40])}$", "$options": "i"}
    if model:
        f["model"] = {"$regex": _re.escape(model[:40]), "$options": "i"}
    if location and lat is None:
        f["location"] = {"$regex": _re.escape(location[:60]), "$options": "i"}
    if lat is not None and lng is not None:
        if radius not in (5, 10, 25, 50, 100):
            raise HTTPException(status_code=422, detail="radius must be one of 5, 10, 25, 50, 100")
        f["geo"] = {"$geoWithin": {"$centerSphere": [[lng, lat], radius / 6378.1]}}
    for key, val in (("condition", condition), ("steering", steering), ("parts_category", parts_category),
                     ("parts_subcategory", parts_subcategory), ("fuel", fuel), ("transmission", transmission),
                     ("body_type", body_type), ("documents", documents), ("part.part_condition", part_condition),
                     ("part.part_category", part_category)):
        if val:
            f[key] = val
    if shipping is not None:
        f["part.shipping"] = shipping
    if parts_separately is not None:
        f["parts_separately"] = parts_separately
    if min_stage is not None:
        f["stage"] = {"$gte": min_stage}
    # Paczka 17A B4: generation filter; a typed year matches parts whose fit (years filled from the generation) covers it.
    if generation:
        f.setdefault("$and", []).append({"$or": [{"part.fits.generations": generation[:20]}, {"generations": generation[:20]}]})
    if fit_year is not None:
        f.setdefault("$and", []).append({"$or": [
            {"part.fits": {"$elemMatch": {"year_from": {"$lte": fit_year}, "year_to": {"$gte": fit_year}}}},
            {"type": {"$nin": TYPE_ALIASES["part"]}, "year": fit_year}]})
    if year_from is not None or year_to is not None:
        f["year"] = {k: v for k, v in (("$gte", year_from), ("$lte", year_to)) if v is not None}
    if q:
        rq = _re.escape(q[:60])
        f["$and"] = f.get("$and", []) + [{"$or": [
            {"title": {"$regex": rq, "$options": "i"}}, {"description": {"$regex": rq, "$options": "i"}},
            {"make": {"$regex": rq, "$options": "i"}}, {"model": {"$regex": rq, "$options": "i"}},
            {"part.part_oem": {"$regex": rq, "$options": "i"}},
        ]}]
    if min_price is not None:
        f.setdefault("price", {})["$gte"] = min_price
    if max_price is not None:
        f.setdefault("price", {})["$lte"] = max_price
    if min_mileage is not None:
        f.setdefault("mileage", {})["$gte"] = min_mileage
    if max_mileage is not None:
        f.setdefault("mileage", {})["$lte"] = max_mileage

    total = await db.listings.count_documents(f)
    # Cap limit to prevent huge payloads — default 10, max 20 per page.
    limit = max(1, min(int(limit), 20))
    skip = max(0, (page - 1) * limit)
    # Projection: only fields needed by Marketplace card. Skips heavy `description`,
    # full photo arrays (only first photo used in grid), service_history, etc.
    # `user_id` MUST be included — used below to attach seller info.
    projection = {
        "_id": 0,
        "id": 1, "title": 1, "price": 1,
        "make": 1, "model": 1, "year": 1, "mileage": 1,
        "type": 1, "category": 1, "status": 1, "condition": 1,
        "rental": 1,
        "photos": {"$slice": 1},  # only first photo for card thumbnail
        "location": 1, "city": 1, "country": 1, "currency": 1, "part": 1, "engine": 1, "stage": 1,
        "created_at": 1, "featured": 1, "mileage_unit": 1,
        "user_id": 1,
    }
    # allow_disk_use: fallback to disk if sort exceeds 32MB RAM (e.g. when indexes
    # aren't yet built on a fresh Atlas cluster). Indexes on featured+created_at
    # make this path almost never hot, but the flag is a safety net.
    items = await (
        db.listings.find(f, projection)
        .sort(SORTS.get(sort, SORTS["newest"]))
        .allow_disk_use(True)
        .skip(skip)
        .limit(limit)
        .to_list(limit)
    )

    user_ids = list({i["user_id"] for i in items})
    sellers = {}
    if user_ids:
        async for u in db.profiles.find({"id": {"$in": user_ids}}, SELLER_FIELDS):
            u = seller_card(u)
            # Iter 43: sanitise seller avatar — never leak base64 in list payload.
            av = u.get("avatar")
            if isinstance(av, str) and not (av.startswith("http://") or av.startswith("https://")):
                u["avatar"] = None
            sellers[u["id"]] = u
    # Iter 43: strip base64 from listing photos — return URL-only cover_photo
    # (thumb_url / https://... only), never the 3MB inline data URL.
    # Iter 55 (Bug 35): fall back to streamed cover URL for legacy base64.
    try:
        from routers.vehicles import _safe_cover_url, _cover_or_stream_url
    except Exception:
        _safe_cover_url = None
        _cover_or_stream_url = None
    for i in items:
        i["seller"] = sellers.get(i["user_id"])
        photos = i.get("photos") or []
        if _cover_or_stream_url:
            i["cover_photo"] = _cover_or_stream_url(photos, 0, "marketplace/listings", i["id"])
        elif _safe_cover_url:
            i["cover_photo"] = _safe_cover_url(photos, 0)
        else:
            # Fallback inline strict check
            first = photos[0] if photos else None
            if isinstance(first, dict):
                u = first.get("thumb_url") or first.get("url")
                i["cover_photo"] = u if (u or "").startswith("http") else None
            elif isinstance(first, str) and first.startswith("http"):
                i["cover_photo"] = first
            else:
                i["cover_photo"] = None
        i.pop("photos", None)
    # Paczka 17A A1: logged-in non-owners get the same safe projection as guests; owner + admin unchanged.
    admin = await viewer_is_admin(authorization, user)
    uid = (user or {}).get("id")
    items = [i if admin or i.get("user_id") == uid else public_listing(i) for i in items]
    return {"items": items, "total": total, "page": page, "limit": limit}


@router.get("/listings/mine")
async def list_my_listings(user=Depends(get_current_user)):
    """Return current user's listings (all statuses: active/sold/archived)."""
    db = get_db()
    items = await (
        db.listings.find({"user_id": user["id"]}, {"_id": 0})
        .sort([("created_at", -1)])
        .allow_disk_use(True)
        .to_list(500)
    )
    return {"items": items, "total": len(items)}


@router.get("/listings/{listing_id}", dependencies=[GUEST_LIMIT])
async def get_listing(listing_id: str, authorization: Optional[str] = Header(None)):
    db = get_db()
    l = await db.listings.find_one({"id": listing_id}, {"_id": 0})
    if not l:
        raise HTTPException(status_code=404, detail="Listing not found")
    seller = await db.profiles.find_one({"id": l["user_id"]}, SELLER_FIELDS)
    l["seller"] = seller_card(seller)
    # Paczka 17A A1: owner + admin see everything; any other viewer (guest or logged-in) gets the public projection.
    user = await get_optional_user(authorization)
    if (user and user["id"] == l.get("user_id")) or await viewer_is_admin(authorization, user):
        return l
    if l.get("type") in await hidden_listing_types(db):
        raise HTTPException(status_code=404, detail="Listing not found")
    # Paczka 18: ended / sold / deleted listings → 410 for everyone but the owner ("no longer available" page).
    if l.get("status") != "active":
        raise HTTPException(status_code=410, detail="listing_inactive")
    return public_listing(l)


@router.post("/listings", dependencies=[Depends(rate_limit("listing", 10, 86400))])
async def create_listing(payload: ListingIn, user=Depends(get_current_user)):
    from auth_utils import require_verified
    require_verified(user)
    from plan_limits import plan_limit, is_admin_user, limit_error
    _maxp = await plan_limit(get_db(), "max_photos_per_vehicle")
    if not is_admin_user(user) and _maxp > 0 and len(payload.photos or []) > _maxp:
        limit_error("photo_limit_reached", _maxp, len(payload.photos or []))
    db = get_db()
    valid_types = {"car", "parts", "swap", "full_parts", "project", "rental", "service"} | set(LISTING_TYPES)
    if payload.type not in valid_types:
        raise HTTPException(status_code=400, detail=f"Invalid type. Allowed: {sorted(valid_types)}")
    if payload.category and payload.category not in ALL_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Invalid category. Allowed: {sorted(ALL_CATEGORIES)}")
    if payload.desired_swaps and len(payload.desired_swaps) > 5:
        raise HTTPException(status_code=400, detail="Max 5 desired swaps")

    # Free-tier limit for rental listings — 1 active rental_car + rental_garage combined.
    # Premium / B2B users skip this check.
    is_rental = payload.category in RENTAL_CATEGORIES
    is_service = payload.category in SERVICE_CATEGORIES or payload.type == "service"
    if is_rental:
        plan = (user.get("plan") or "free").lower()
        is_business = (
            (payload.rental and payload.rental.owner_type == "business")
            or plan in {"premium", "business", "b2b"}
        )
        if not is_business and plan == "free":
            active_rentals = await db.listings.count_documents({
                "user_id": user["id"],
                "status": "active",
                "category": {"$in": list(RENTAL_CATEGORIES)},
            })
            if active_rentals >= 1:
                raise HTTPException(
                    status_code=402,
                    detail={
                        "code": "rental_limit_free",
                        "message": "Free tier limited to 1 active rental listing. Upgrade to Premium for unlimited rentals.",
                    },
                )

    # Free-tier limit for service listings — 1 active service. Premium unlimited.
    if is_service:
        plan = (user.get("plan") or "free").lower()
        if plan == "free":
            active_services = await db.listings.count_documents({
                "user_id": user["id"],
                "status": "active",
                "category": "service",
            })
            if active_services >= 1:
                raise HTTPException(
                    status_code=402,
                    detail={
                        "code": "service_limit_free",
                        "message": "Free tier limited to 1 active service listing. Upgrade to Premium for unlimited services.",
                    },
                )

    settings = await db.app_settings.find_one({"key": "max_listings_per_user"})
    max_l = int(settings["value"]) if settings else 10
    count = await db.listings.count_documents({"user_id": user["id"], "status": "active"})
    if max_l > 0 and count >= max_l:
        raise HTTPException(status_code=400, detail={"code": "listing_limit", "max": max_l, "message": f"Max active listings reached ({max_l})"})

    doc = payload.model_dump()
    doc.update(await normalize_listing(doc, user))
    # Iter 50 (Phase C): sanitize free-text HTML on write. Strips <script>,
    # inline event handlers, javascript: URLs, etc. before persistence.
    for k in ("title", "description", "location"):
        if doc.get(k):
            doc[k] = sanitize_plain(doc[k])
    # Iter 42: guard against DocumentTooLarge from inline base64 photos —
    # same policy as vehicles: cap count/size and force large uploads through
    # the R2 photo endpoint. Reuses the vehicles module helper so limits stay
    # aligned across write paths.
    try:
        from routers.vehicles import _guard_inline_photos
        doc["photos"] = _guard_inline_photos(doc.get("photos") or [])
    except HTTPException:
        raise
    except Exception:
        pass  # if helper import fails, fall through — bound to size cap below
    doc.update({
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "status": "active",
        "featured": False,
        "report_count": 0,
        "is_demo": bool(user.get("is_demo")),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "promo_consent": bool(payload.promo_consent),
        "promo_consent_at": datetime.now(timezone.utc).isoformat() if payload.promo_consent else None,
        "promo_consent_withdrawn_at": None,
    })
    await db.listings.insert_one(doc)
    doc.pop("_id", None)
    await log_activity(user["id"], "listing.create", "listing", doc["id"], doc.get("title"))

    # Iter 54b — fire part alerts asynchronously on part-listings
    if doc.get("type") == "part":
        try:
            asyncio.create_task(_notify_part_alerts(doc))
        except Exception:
            pass
    return doc


@router.put("/listings/{listing_id}")
async def update_listing(listing_id: str, payload: ListingIn, user=Depends(get_current_user)):
    db = get_db()
    l = await db.listings.find_one({"id": listing_id, "user_id": user["id"]})
    if not l:
        raise HTTPException(status_code=404, detail="Listing not found")
    update = payload.model_dump(exclude_unset=True)
    update.update(await normalize_listing({**l, **update}, user))
    update.pop("_id", None)
    if "promo_consent" in update:
        now = datetime.now(timezone.utc).isoformat()
        new, old = bool(update["promo_consent"]), bool(l.get("promo_consent"))
        update["promo_consent"] = new
        if new and not old:
            update.update({"promo_consent_at": now, "promo_consent_withdrawn_at": None})
        elif old and not new:
            update["promo_consent_withdrawn_at"] = now
    await db.listings.update_one({"id": listing_id}, {"$set": update})
    fresh = await db.listings.find_one({"id": listing_id}, {"_id": 0})
    return fresh


@router.post("/listings/{listing_id}/status")
async def change_status(listing_id: str, status: str, move_vehicle: bool = False, user=Depends(get_current_user)):
    db = get_db()
    l = await db.listings.find_one({"id": listing_id, "user_id": user["id"]})
    if not l:
        raise HTTPException(status_code=404, detail="Listing not found")
    await db.listings.update_one({"id": listing_id}, {"$set": {"status": status}})
    vehicle_sold = False
    # Paczka 22-2 3a: owner answered "Yes" → the linked car goes to Sold (never for a Part listing).
    if status == "sold" and move_vehicle and l.get("vehicle_id") and l.get("type") not in TYPE_ALIASES["part"]:
        v = await db.vehicles.find_one({"id": l["vehicle_id"], "user_id": user["id"], "status": {"$nin": ["archived", "sold"]}})
        if v:
            from routers.vehicles import sell_vehicle
            await sell_vehicle(db, v, user, float(l.get("price") or 0), sale_price_currency=l.get("currency"))
            vehicle_sold = True
    return {"ok": True, "status": status, "vehicle_sold": vehicle_sold}


@router.delete("/listings/{listing_id}")
async def delete_listing(listing_id: str, user=Depends(get_current_user)):
    db = get_db()
    l = await db.listings.find_one({"id": listing_id, "user_id": user["id"]})
    if not l:
        raise HTTPException(status_code=404, detail="Listing not found")
    await db.listings.delete_one({"id": listing_id})
    await db.messages.delete_many({"listing_id": listing_id})
    return {"ok": True}


@router.post("/listings/{listing_id}/report", dependencies=[Depends(rate_limit("listing_report", 10, 3600))])
async def report_listing(listing_id: str, user=Depends(get_current_user)):
    db = get_db()
    await db.listings.update_one({"id": listing_id}, {"$inc": {"report_count": 1}})
    return {"ok": True}


# Messages
@router.get("/messages/threads")
async def my_threads(user=Depends(get_current_user)):
    db = get_db()
    pipeline = [
        {"$match": {"$or": [{"sender_id": user["id"]}, {"receiver_id": user["id"]}]}},
        {"$sort": {"created_at": -1}},
        {"$group": {
            "_id": {"listing_id": "$listing_id",
                    "other": {"$cond": [{"$eq": ["$sender_id", user["id"]]}, "$receiver_id", "$sender_id"]}},
            "last_message": {"$first": "$content"},
            "last_at": {"$first": "$created_at"},
            "unread": {"$sum": {"$cond": [{"$and": [{"$eq": ["$receiver_id", user["id"]]}, {"$eq": ["$read", False]}]}, 1, 0]}},
        }},
        {"$sort": {"last_at": -1}},
    ]
    result = []
    async for r in db.messages.aggregate(pipeline):
        result.append({
            "listing_id": r["_id"]["listing_id"],
            "other_user_id": r["_id"]["other"],
            "last_message": r.get("last_message"),
            "last_at": r.get("last_at"),
            "unread": r.get("unread", 0),
        })
    # attach listing + user info
    for t in result:
        t["listing"] = await db.listings.find_one({"id": t["listing_id"]}, {"_id": 0, "id": 1, "title": 1, "photos": 1, "price": 1})
        t["other_user"] = await db.profiles.find_one({"id": t["other_user_id"]}, {"_id": 0, "id": 1, "name": 1, "avatar": 1})
    return result


@router.get("/messages/{listing_id}/{other_id}")
async def get_messages(listing_id: str, other_id: str, user=Depends(get_current_user)):
    db = get_db()
    items = await db.messages.find({
        "listing_id": listing_id,
        "$or": [
            {"sender_id": user["id"], "receiver_id": other_id},
            {"sender_id": other_id, "receiver_id": user["id"]},
        ]
    }, {"_id": 0}).sort("created_at", 1).to_list(1000)
    # mark as read
    await db.messages.update_many(
        {"listing_id": listing_id, "sender_id": other_id, "receiver_id": user["id"], "read": False},
        {"$set": {"read": True}}
    )
    return items


@router.post("/messages", dependencies=[Depends(rate_limit("message", 30, 3600))])
async def send_message(payload: MessageIn, user=Depends(get_current_user)):
    from auth_utils import require_verified
    require_verified(user)
    db = get_db()
    if payload.receiver_id == user["id"]:
        raise HTTPException(status_code=400, detail="Cannot message yourself")
    listing = await db.listings.find_one({"id": payload.listing_id})
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")
    doc = {
        "id": str(uuid.uuid4()),
        "listing_id": payload.listing_id,
        "sender_id": user["id"],
        "receiver_id": payload.receiver_id,
        "content": sanitize_plain(payload.content),
        "read": False,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.messages.insert_one(doc)
    doc.pop("_id", None)
    # Notify recipient (best effort, throttled to 1/week per user).
    # Demo users never trigger outbound email to real users (Iter 30).
    receiver = await db.profiles.find_one({"id": payload.receiver_id}, {"_id": 0, "id": 1, "email": 1, "name": 1, "language": 1, "marketing_consent": 1, "is_demo": 1, "message_emails": 1})
    if receiver and receiver.get("email") and not user.get("is_demo") and not receiver.get("is_demo") and receiver.get("message_emails") is not False:
        from reminder_job import unsubscribe_url
        subject, html = tpl_new_message(user.get("name") or "Someone", listing.get("title") or "—", "", payload.listing_id, user["id"],
                                        "en" if receiver.get("language") == "en" else "pl", user_name=receiver.get("name") or "",
                                        unsubscribe_url=unsubscribe_url(receiver["id"], "unsub_messages"))
        fire_and_forget(send_notification(receiver["id"], "new_message", receiver["email"], subject, html))
    return doc



# ---------------- Iter 54b: Part alerts ----------------

class PartAlertIn(BaseModel):
    part_category: Optional[str] = None
    part_subcategory: Optional[str] = None
    make: Optional[str] = None
    model: Optional[str] = None
    year_from: Optional[int] = None
    year_to: Optional[int] = None
    max_price: Optional[float] = None
    keywords: Optional[str] = None

    @field_validator("part_category", "part_subcategory", "make", "model", "keywords",
                      mode="before")
    @classmethod
    def _empty_str(cls, v):
        return _empty_to_none(v)


@router.post("/part-alerts")
async def create_part_alert(payload: PartAlertIn, user=Depends(get_current_user)):
    """Subscribe the user to alerts for matching parts."""
    db = get_db()
    doc = payload.model_dump()
    doc.update({
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "active": True,
        "notified_count": 0,
        "created_at": datetime.now(timezone.utc).isoformat(),
    })
    await db.part_alerts.insert_one(doc)
    doc.pop("_id", None)
    return doc


@router.get("/part-alerts")
async def list_part_alerts(user=Depends(get_current_user)):
    db = get_db()
    items = await db.part_alerts.find({"user_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(100)
    return {"items": items}


@router.delete("/part-alerts/{alert_id}")
async def delete_part_alert(alert_id: str, user=Depends(get_current_user)):
    db = get_db()
    r = await db.part_alerts.delete_one({"id": alert_id, "user_id": user["id"]})
    if r.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Alert not found")
    return {"ok": True}


async def _notify_part_alerts(listing: dict):
    """Best-effort matcher: send an email to every user whose alert matches
    this new part listing. Called via asyncio.create_task in create_listing.
    """
    db = get_db()
    p = listing.get("part") or {}
    lmake = (listing.get("make") or p.get("part_make") or "").lower()
    lmodel = (listing.get("model") or p.get("part_model") or "").lower()
    lcat = listing.get("parts_category") or p.get("part_category")
    lsub = listing.get("parts_subcategory") or p.get("part_subcategory")
    lyear = listing.get("year")
    lprice = float(listing.get("price") or 0)
    ltitle = (listing.get("title") or "").lower()
    ldesc = (listing.get("description") or "").lower()

    async for alert in db.part_alerts.find({"active": True}, {"_id": 0}):
        try:
            if alert["user_id"] == listing.get("user_id"):
                continue
            if alert.get("part_category") and alert["part_category"] != lcat:
                continue
            if alert.get("part_subcategory") and alert["part_subcategory"] != lsub:
                continue
            if alert.get("make") and alert["make"].lower() != lmake:
                continue
            if alert.get("model") and alert["model"].lower() not in lmodel and lmodel not in alert["model"].lower():
                continue
            if alert.get("year_from") and lyear and lyear < alert["year_from"]:
                continue
            if alert.get("year_to") and lyear and lyear > alert["year_to"]:
                continue
            if alert.get("max_price") and lprice > alert["max_price"]:
                continue
            if alert.get("keywords"):
                kw = alert["keywords"].lower()
                if kw not in ltitle and kw not in ldesc:
                    continue
            user_doc = await db.profiles.find_one(
                {"id": alert["user_id"]},
                {"_id": 0, "email": 1, "name": 1, "language": 1},
            )
            if not user_doc or not user_doc.get("email"):
                continue
            from email_render import render, app_url as _au
            is_en = user_doc.get("language") == "en"
            _l = "en" if is_en else "pl"
            subj = (f"New part matching your alert: {listing.get('title','')}" if is_en
                    else f"Nowa część pasująca do Twojego alertu: {listing.get('title','')}")
            subj, html, _ = render("generic", _l, subject=subj, preheader=f"{listing.get('title','')} — {lprice:.0f} PLN",
                                   user_name=user_doc.get("name") or "",
                                   title="We found a matching part" if is_en else "Znaleźliśmy pasującą część",
                                   paragraphs=[f"{listing.get('title','')} — {lprice:.0f} PLN"],
                                   button_url=f"{_au(_l)}/marketplace/{listing['id']}",
                                   button_label="View listing" if is_en else "Zobacz ogłoszenie")
            fire_and_forget(send_email(user_doc["email"], subj, html))
            await db.part_alerts.update_one(
                {"id": alert["id"]},
                {"$inc": {"notified_count": 1}, "$set": {"last_notified_at": datetime.now(timezone.utc).isoformat()}},
            )
        except Exception:
            continue


# ---------------- Iter 55 (Bug 35): streamed cover endpoint ----------------
from fastapi import Response as _Response


@router.get("/listings/{listing_id}/cover")
async def listing_cover_stream(listing_id: str):
    """Public streamed cover image for a listing (fallback for legacy base64)."""
    db = get_db()
    l = await db.listings.find_one({"id": listing_id}, {"_id": 0, "photos": 1})
    if not l:
        raise HTTPException(status_code=404, detail="Not found")
    photos = l.get("photos") or []
    try:
        from routers.vehicles import _safe_cover_url, _pick_photo_dataurl, _base64_to_response
    except Exception:
        raise HTTPException(status_code=500, detail="Cover helper unavailable")
    url = _safe_cover_url(photos, 0)
    if url:
        return _Response(status_code=302, headers={"Location": url, "Cache-Control": "public, max-age=86400"})
    data = _pick_photo_dataurl(photos, 0)
    if not data:
        raise HTTPException(status_code=404, detail="No cover")
    return _base64_to_response(data)



# ---- Paczka 17A B4: admin can add / correct generations (overrides merged over the fixed list) ----
class GenerationIn(BaseModel):
    make: str = Field(min_length=1, max_length=40)
    model: str = Field(min_length=1, max_length=60)
    code: str = Field(min_length=1, max_length=20)
    year_from: int = Field(ge=1900, le=2100)
    year_to: Optional[int] = Field(default=None, ge=1900, le=2100)
    disabled: bool = False


@router.post("/admin/generations")
async def admin_upsert_generation(payload: GenerationIn, authorization: Optional[str] = Header(None)):
    from auth_utils import get_admin
    admin = await get_admin(authorization)
    if payload.year_to and payload.year_to < payload.year_from:
        raise HTTPException(status_code=422, detail="year_to_before_year_from")
    from generations_service import canon_make, canon_model
    mk = canon_make(payload.make) or payload.make.strip()
    md = (canon_model(mk, payload.model) if canon_make(payload.make) else None) or " ".join(payload.model.split())
    doc = {"make": mk, "model": md, "code": payload.code.strip(), "year_from": payload.year_from, "year_to": payload.year_to,
           "disabled": payload.disabled, "updated_by": admin["email"], "updated_at": datetime.now(timezone.utc).isoformat()}
    await get_db().generation_overrides.update_one({"make": mk, "model": md, "code": doc["code"]}, {"$set": doc}, upsert=True)
    return {"ok": True, "items": merged(mk, md, await gen_overrides(get_db()))}
