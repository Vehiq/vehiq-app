"""Demo Mode (Iter 30) — sandbox account creation, seed, cleanup.

Flow:
- Visitor hits POST /api/auth/demo (no auth required).
- Backend creates a temporary profile (`is_demo: True`, plan='premium' so the
  sandbox shows the full Sharago experience), seeds it with two vehicles + two
  rental listings + a forum thread, then returns a JWT.
- Demo accounts are TTL-collected: every demo-creation request first deletes
  all demo profiles older than 24h together with their owned data (vehicles,
  listings, service history, forum threads/comments, messages, email_log,
  notifications). This is lazy cleanup — no cron job required.

Hard limits:
- Max 20 demo accounts created per *rolling hour* across all IPs.
"""
from datetime import datetime, timezone, timedelta
from typing import Optional
import uuid
import re

from fastapi import APIRouter, HTTPException, Request

from urllib.parse import urlparse

from db_helper import get_db
from units import default_units
from auth_utils import user_token


router = APIRouter(prefix="/auth", tags=["auth"])

DEMO_EMAIL_SUFFIX = "@sharago.demo"
DEMO_TTL_HOURS = 24
DEMO_RATE_LIMIT_PER_HOUR = 20

# ─────────────────────────────────────────────────────────────────────────────
# Seed data — sample vehicles, listings, forum thread for every fresh demo.
# Photos: tiny inline data URLs (1x1 transparent PNG) act as placeholders so
# the UI keeps its image grid layout without bandwidth cost. Real stock photos
# can be swapped in later by the frontend if desired.
# ─────────────────────────────────────────────────────────────────────────────
_PLACEHOLDER_PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)


def _slugify(s: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")
    return s or "demo"


async def _unique_vehicle_slug(db, base: str) -> str:
    slug = base
    suffix = 1
    while await db.vehicles.find_one({"slug": slug}, {"_id": 0, "id": 1}):
        suffix += 1
        slug = f"{base}-{suffix}"
    return slug


SEED_VEHICLES = [
    {
        "make": "Audi",
        "model": "RS4 B7 Cabrio",
        "year": 2007,
        "engine": "4.2 FSI V8",
        "fuel": "petrol",
        "color": "Misano Red",
        "mileage_current": 145000,
        "purchase_price": None,
        "status": "for_sale",
        "condition": "running",
        "description": (
            "Klasyczny youngtimer, V8 4.2 FSI, stan bardzo dobry, pełna "
            "historia serwisowa. Auto w pełni sprawne, gotowe do sezonu."
        ),
        "is_project": False,
    },
    {
        "make": "Austin",
        "model": "7 Ruby",
        "year": 1935,
        "engine": "747 cc R4",
        "fuel": "petrol",
        "color": "Maroon",
        "mileage_current": 0,
        "purchase_price": None,
        "status": "for_sale",
        "condition": "renovation",
        "description": (
            "Brytyjski klasyk z 1935 r. — projekt renowacyjny. "
            "Oryginalne części, dokumentacja historyczna. "
            "Idealne dla pasjonata przedwojennej motoryzacji."
        ),
        "is_project": True,
    },
]

# Paczka 21 A3: one ready demo car (PL: km + PLN; EN: miles + GBP). No photo (never real users' photos).
DEMO_CAR = {"make": "Volkswagen", "model": "Golf VII", "year": 2016, "engine": "1.6 TDI", "fuel": "diesel",
            "mileage_current": 182000, "condition": "running", "status": "active"}
# (service_type, days ago, km at service, PLN, GBP, title PL, title EN, workshop stamp)
DEMO_HISTORY = [
    ("oil_change", 40, 181200, 650, 140, "Olej i filtry", "Oil and filters", False),
    ("inspection", 270, 175400, 149, 55, "Przegląd techniczny", "MOT test", False),
    ("brake_pads", 330, 172900, 1450, 320, "Klocki i tarcze przód", "Front pads and discs", True),
    ("tires", 420, 168300, 2400, 480, "Opony zimowe", "Winter tyres", False),
    ("timing_belt", 610, 161000, 2900, 650, "Rozrząd z pompą wody", "Timing belt with water pump", False),
]
DEMO_WORKSHOP = {"pl": "Warsztat Demo (przykładowy)", "en": "Demo Workshop (sample)"}


async def _seed_demo_car(db, user_id: str, lang: str, now) -> None:
    en = lang == "en"
    v_id = str(uuid.uuid4())
    now_iso = now.isoformat()
    await db.vehicles.insert_one({
        **DEMO_CAR, "id": v_id, "user_id": user_id,
        "slug": await _unique_vehicle_slug(db, _slugify(f"volkswagen-golf-vii-2016-{v_id[:6]}")),
        "odometer_unit": "mile" if en else "km",
        "purchase_price": 9800 if en else 46000, "purchase_price_currency": "GBP" if en else "PLN",
        "purchase_date": (now - timedelta(days=700)).date().isoformat(), "mileage_at_purchase": 158000,
        "photos": [], "cover_photo_index": 0, "visibility": "private", "public": False, "public_show_service": False,
        "searchable": False, "is_demo": True, "created_at": now_iso, "updated_at": now_iso,
    })
    for st, days, km, pln, gbp, t_pl, t_en, stamp in DEMO_HISTORY:
        await db.service_entries.insert_one({
            "id": str(uuid.uuid4()), "vehicle_id": v_id, "user_id": user_id, "service_type": st, "type": st,
            "date": (now - timedelta(days=days)).date().isoformat(), "mileage": km, "title": t_en if en else t_pl,
            "notes": None, "cost": float(gbp if en else pln), "currency": "GBP" if en else "PLN",
            "workshop": DEMO_WORKSHOP[lang] if stamp else None,
            **({"business_id": "demo-workshop", "business_name": DEMO_WORKSHOP[lang], "business_slug": None, "business_verified": True} if stamp else {}),
            "is_demo": True, "created_at": now_iso,
        })
    from activity import log_activity  # recent activity card is not empty in the demo
    await log_activity(user_id, "vehicle.create", "vehicle", v_id, "Volkswagen Golf VII")
    await log_activity(user_id, "service.add", "service", v_id, DEMO_HISTORY[0][6] if en else DEMO_HISTORY[0][5])
    for typ, days in (("insurance" if en else "OC", 25), ("mot" if en else "przeglad", 91)):
        await db.reminders.insert_one({
            "id": str(uuid.uuid4()), "user_id": user_id, "vehicle_id": v_id, "type": typ, "note": None,
            "due_date": (now + timedelta(days=days)).date().isoformat(), "notified": False, "is_demo": True, "created_at": now_iso,
        })


SEED_SERVICE_HISTORY = {
    "Audi RS4 B7 Cabrio": [
        {"title": "Wymiana oleju i filtrów", "cost": 850, "type": "maintenance"},
        {"title": "Serwis hamulców (klocki + tarcze)", "cost": 2300, "type": "repair"},
    ],
    "Austin 7 Ruby": [
        {"title": "Renowacja gaźnika Solex", "cost": 1200, "type": "renovation"},
    ],
}

SEED_LISTINGS = [
    {
        "type": "rental",
        "category": "rental_car",
        "title": "Wynajmę BMW M3 E92 na weekend — Warszawa",
        "description": (
            "Coupé M3 E92 z manualem dostępne na weekendy. Min. wiek 28 lat, "
            "doświadczenie w autach mocnych. Kaucja 5 000 PLN."
        ),
        "price": 1200,
        "make": "BMW",
        "model": "M3 E92",
        "year": 2010,
        "mileage": 92000,
        "location": "Warszawa",
        "city": "Warszawa",
        "rental": {
            "price_per_day": 1200,
            "price_per_week": 7000,
            "price_per_month": None,
            "currency": "PLN",
            "availability_text": "Piątek 16:00 — niedziela 20:00",
            "pickup_location": "Warszawa, Wilanów",
            "requirements": "Wiek 28+, ważne prawo jazdy 5+ lat, kaucja 5000 PLN",
            "owner_type": "private",
        },
    },
    {
        "type": "rental",
        "category": "rental_garage",
        "title": "Garaż w hali — Warszawa Mokotów (10 m²)",
        "description": (
            "Sucha hala ogrzewana zimą, monitoring 24/7, brama automatyczna, "
            "dostęp 24h. Idealny dla youngtimera lub motocykla na zimę."
        ),
        "price": 450,
        "location": "Warszawa",
        "city": "Warszawa",
        "rental": {
            "price_per_day": None,
            "price_per_week": None,
            "price_per_month": 450,
            "currency": "PLN",
            "availability_text": "Od zaraz, min. 3 miesiące",
            "garage_address": "Warszawa, Mokotów, ul. Wiśniowa 47",
            "requirements": "Umowa cywilnoprawna, kaucja 1 miesiąc",
            "owner_type": "private",
        },
    },
]

SEED_LISTINGS_EN = [
    {
        "type": "rental", "category": "rental_car",
        "title": "BMW M3 E92 for weekend hire — London",
        "description": "Manual M3 E92 coupé available at weekends. Minimum age 28, experience with powerful cars. Deposit £1,000.",
        "price": 250, "currency": "GBP", "country": "GB",
        "make": "BMW", "model": "M3 E92", "year": 2010, "mileage": 92000,
        "location": "London", "city": "London",
        "rental": {
            "price_per_day": 250, "price_per_week": 1400, "price_per_month": None, "currency": "GBP",
            "availability_text": "Friday 4 pm — Sunday 8 pm", "pickup_location": "London, Richmond",
            "requirements": "Age 28+, full UK licence for 5+ years, £1,000 deposit", "owner_type": "private",
        },
    },
    {
        "type": "rental", "category": "rental_garage",
        "title": "Lock-up garage — Manchester (10 m²)",
        "description": "Dry, heated in winter, 24/7 CCTV, automatic door, 24h access. Ideal for a classic car or a motorbike over winter.",
        "price": 95, "currency": "GBP", "country": "GB",
        "location": "Manchester", "city": "Manchester",
        "rental": {
            "price_per_day": None, "price_per_week": None, "price_per_month": 95, "currency": "GBP",
            "availability_text": "Available now, minimum 3 months", "garage_address": "Manchester, Didsbury, 47 Elm Road",
            "requirements": "Simple licence agreement, one month's deposit", "owner_type": "private",
        },
    },
]

SEED_THREAD_EN = {
    "title": "Welcome to the Sharago demo!",
    "content": (
        "This is a sample forum thread. In the full version you can start new topics, comment, "
        "like other threads and build your garage community. Start by adding your car!"
    ),
    "category": "general",
}

SEED_THREAD = {
    "title": "Witajcie w wersji demo Sharago!",
    "content": (
        "To jest przykładowy wątek na forum. W pełnej wersji możesz zakładać "
        "nowe tematy, komentować, dawać like'i innym wątkom i budować swoją "
        "garażową społeczność. Zacznij od dodania swojego auta!"
    ),
    "category": "general",
}


# ─────────────────────────────────────────────────────────────────────────────
# Cleanup
# ─────────────────────────────────────────────────────────────────────────────
async def _cleanup_expired_demos(db) -> int:
    """Delete demo profiles older than DEMO_TTL_HOURS and their owned data.

    Iter 35: delegates to `user_cleanup.cascade_delete_users` so the fan-out
    list stays in sync with admin user deletes. Returns the number of profiles
    deleted.
    """
    from user_cleanup import full_delete_user
    doc = await db.app_settings.find_one({"key": "demo_ttl_days"})
    try:
        days = max(1, int(doc["value"])) if doc else 7
    except (TypeError, ValueError):
        days = 7
    cutoff_iso = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    expired = await db.profiles.find({"is_demo": True, "created_at": {"$lt": cutoff_iso}}, {"_id": 0, "id": 1}).to_list(500)
    n = 0
    for u in expired:
        n += (await full_delete_user(db, u["id"])).get("profiles", 0)
    return n


async def demo_cleanup_loop():
    """Daily: delete demo accounts older than `demo_ttl_days` (admin setting, default 7)."""
    import asyncio
    import logging
    from db_helper import get_db
    log = logging.getLogger("demo_cleanup")
    while True:
        try:
            db = get_db()
            day = datetime.now(timezone.utc).date().isoformat()
            try:
                await db.job_locks.insert_one({"_id": f"demo_cleanup:{day}", "at": datetime.now(timezone.utc).isoformat()})
                log.info("demo cleanup: deleted %s demo account(s)", await _cleanup_expired_demos(db))
            except Exception as e:
                if "duplicate key" not in str(e).lower():
                    log.warning("demo cleanup failed: %s", e)
        except Exception as e:
            log.warning("demo cleanup loop error: %s", e)
        await asyncio.sleep(3600)


async def _rate_limit_check(db) -> None:
    """Allow at most DEMO_RATE_LIMIT_PER_HOUR demo creations per rolling hour."""
    cutoff_iso = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    recent = await db.profiles.count_documents({
        "is_demo": True,
        "created_at": {"$gte": cutoff_iso},
    })
    if recent >= DEMO_RATE_LIMIT_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail=f"Demo creation rate limit reached ({DEMO_RATE_LIMIT_PER_HOUR}/hour). Try again later.",
        )


# ─────────────────────────────────────────────────────────────────────────────
# Endpoint
# ─────────────────────────────────────────────────────────────────────────────
def _demo_lang(request: Request) -> str:
    """Paczka 15A #2: the domain decides (sharago.com → EN, sharago.pl → PL); Accept-Language only as a fallback."""
    host = urlparse(request.headers.get("origin") or request.headers.get("referer") or "").hostname or ""
    if host == "sharago.com" or host.endswith(".sharago.com"):
        return "en"
    if host == "sharago.pl" or host.endswith(".sharago.pl"):
        return "pl"
    lang = (request.headers.get("x-ui-lang") or request.headers.get("accept-language") or "pl").split(",")[0][:2].lower()
    return lang if lang in {"pl", "en"} else "pl"


@router.post("/demo")
async def create_demo_account(request: Request):
    """Spin up a throwaway demo account, seed sample data, return a JWT."""
    db = get_db()

    # 1. Lazy cleanup of stale demos (24h TTL).
    deleted = await _cleanup_expired_demos(db)

    # 2. Rate limit.
    await _rate_limit_check(db)

    # 3. Create profile.
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    user_id = str(uuid.uuid4())
    short = user_id.split("-")[0]
    email = f"demo_{short}{DEMO_EMAIL_SUFFIX}"
    lang = _demo_lang(request)
    seed_thread = SEED_THREAD_EN if lang == "en" else SEED_THREAD

    profile = {
        "id": user_id,
        "email": email,
        "name": "GolfMk7",  # Paczka 21 A3: nick, never "User"
        "slug": f"demo-{short}",
        "password_hash": None,  # cannot log in via password
        "avatar": None,
        "location": "London" if lang == "en" else "Warszawa",
        "bio": None,
        "language": lang,
        "units": default_units(lang),
        "role": "user",
        "suspended": False,
        "marketing_consent": False,
        "auth_provider": "demo",
        "onboarded": True,  # skip onboarding wizard for demo
        "tooltips_seen": False,
        "privacy_settings": {
            "profile_public": False, "show_total_km": True, "show_forum": True,
            "show_listings": True, "show_garage_card": True, "searchable": False,
        },
        "plan": "premium",  # demo gets full feature set
        "is_demo": True,
        "demo_expires_at": (now + timedelta(hours=DEMO_TTL_HOURS)).isoformat(),
        "created_at": now_iso,
        "last_active": now_iso,
    }
    await db.profiles.insert_one(profile)

    # 4. Seed vehicles + service history.
    # Iter 40: garage starts EMPTY. Users test the app by adding their own
    # vehicles from zero — no confusing seed cars (previously Audi RS4 +
    # Austin 7 Ruby). We keep the loop code intact but iterate over an empty
    # list so demos don't ship pre-seeded vehicles or service entries.
    _demo_vehicle_specs = []  # was: SEED_VEHICLES
    seeded_vehicles = []
    for spec in _demo_vehicle_specs:
        v_id = str(uuid.uuid4())
        slug = await _unique_vehicle_slug(db, _slugify(f"{spec['make']}-{spec['model']}-{spec['year']}"))
        veh = {
            **spec,
            "id": v_id,
            "user_id": user_id,
            "slug": slug,
            "photos": [_PLACEHOLDER_PNG],
            "cover_photo_index": 0,
            "public": False,
            "public_show_service": False,
            "searchable": False,
            "is_demo": True,
            "created_at": now_iso,
            "updated_at": now_iso,
        }
        await db.vehicles.insert_one(veh)
        seeded_vehicles.append(veh)

        # Service history
        for sh in SEED_SERVICE_HISTORY.get(f"{spec['make']} {spec['model']}", []):
            await db.service_records.insert_one({
                "id": str(uuid.uuid4()),
                "vehicle_id": v_id,
                "user_id": user_id,
                "title": sh["title"],
                "cost": sh["cost"],
                "currency": "PLN",
                "type": sh["type"],
                "date": now_iso[:10],
                "mileage": spec["mileage_current"],
                "notes": None,
                "is_demo": True,
                "created_at": now_iso,
            })

    await _seed_demo_car(db, user_id, lang, now)  # Paczka 21 A3

    # 5. Paczka 21 A3: no sample rentals any more (photo-less BMW M3 / garage) — lists kept for reference only.
    for spec in []:
        await db.listings.insert_one({
            **spec,
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "status": "active",
            "featured": False,
            "report_count": 0,
            "is_demo": True,
            "created_at": now_iso,
        })

    # 6. Seed one forum thread.
    thread_id = str(uuid.uuid4())
    await db.forum_threads.insert_one({
        "id": thread_id,
        "user_id": user_id,
        "title": seed_thread["title"],
        "content": seed_thread["content"],
        "category": seed_thread["category"],
        "pinned": False,
        "comments_count": 0,
        "likes_count": 0,
        "is_demo": True,
        "created_at": now_iso,
    })

    # 7. JWT.
    token = user_token({"id": user_id})

    return {
        "token": token,
        "user": {
            "id": user_id,
            "email": email,
            "name": profile["name"],
            "language": lang,
            "units": profile["units"],
            "role": "user",
            "is_demo": True,
            "plan": "premium",
            "onboarded": True,
            "slug": profile["slug"],
            "created_at": now_iso,
            "demo_expires_at": profile["demo_expires_at"],
        },
        "seeded": {
            "vehicles": 1,
            "listings": 0,
            "threads": 1,
        },
        "cleanup": {"expired_demos_deleted": deleted},
    }
