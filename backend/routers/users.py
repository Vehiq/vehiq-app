"""Public users router — /api/users/{slug} (privacy-filtered profile + Garage Card)."""
from fastapi import APIRouter, HTTPException, Depends
from typing import Optional

from db_helper import get_db
from units import user_units
from auth_utils import get_optional_user

router = APIRouter(prefix="/users", tags=["users"])
import uuid
from datetime import datetime, timezone
from fastapi import Request
from pydantic import BaseModel
from rate_guard import rate_limit
from visibility import public_vehicle_q, vehicle_visibility

DEFAULT_PRIVACY = {
    "profile_public": True,
    "show_total_km": True,
    "show_forum": True,
    "show_listings": True,
    "show_garage_card": True,
    "searchable": True,
}


def _photo_thumb(photo) -> Optional[str]:
    if isinstance(photo, dict):
        return photo.get("thumb_url") or photo.get("url")
    return photo


def _cover(photos: list, idx: int = 0) -> Optional[str]:
    if not photos:
        return None
    if 0 <= idx < len(photos):
        return _photo_thumb(photos[idx])
    return _photo_thumb(photos[0])


def _km_driven(v: dict) -> int:
    purchase = int(v.get("mileage_at_purchase") or 0)
    if v.get("status") == "archived" and v.get("mileage_at_sale") is not None:
        end = int(v.get("mileage_at_sale") or 0)
    else:
        end = int(v.get("mileage_current") or 0)
    return max(0, end - purchase)


async def _resolve_profile(db, slug_or_id: str) -> Optional[dict]:
    """Look up a profile by slug, fallback to id."""
    p = await db.profiles.find_one({"slug": slug_or_id}, {"_id": 0, "password_hash": 0})
    if p:
        return p
    return await db.profiles.find_one({"id": slug_or_id}, {"_id": 0, "password_hash": 0})


def _privacy(p: dict) -> dict:
    base = dict(DEFAULT_PRIVACY)
    base.update(p.get("privacy_settings") or {})
    return base


def _badges(*, vehicle_count: int, total_km: int, forum_post_count: int, created_at: Optional[str], last_active: Optional[str]) -> list:
    """Compute community badges based on activity."""
    from datetime import datetime, timezone
    out = []
    now = datetime.now(timezone.utc)
    try:
        joined = datetime.fromisoformat((created_at or "").replace("Z", "+00:00")) if created_at else None
    except Exception:
        joined = None
    try:
        active = datetime.fromisoformat((last_active or "").replace("Z", "+00:00")) if last_active else None
    except Exception:
        active = None
    if joined and (now - joined).days < 31:
        out.append("new")
    if active and (now - active).days <= 30:
        out.append("active")
    if forum_post_count >= 50:
        out.append("expert")
    if vehicle_count >= 5:
        out.append("collector")
    if total_km >= 100000:
        out.append("traveler")
    return out


async def _build_card(db, p: dict, viewer_is_owner: bool) -> dict:
    """Build Garage Card payload (privacy-aware)."""
    privacy = _privacy(p)
    user_id = p["id"]
    # Public vehicles for this user
    veh_filter = public_vehicle_q(user_id=user_id)  # Paczka 22: card shows public cars only (owner included)
    public_vehicles = await db.vehicles.find(
        veh_filter,
        {"_id": 0, "id": 1, "slug": 1, "make": 1, "model": 1, "year": 1, "photos": 1, "cover_photo_index": 1,
         "status": 1, "mileage_current": 1, "mileage_at_purchase": 1, "mileage_at_sale": 1,
         "privacy": 1, "searchable": 1},
    ).sort("created_at", -1).to_list(60)

    # All user's vehicles (for total_km — privacy filter applied via flag)
    all_vehicles = public_vehicles
    if viewer_is_owner or privacy.get("show_total_km", True):
        if not viewer_is_owner:
            # for total_km we still include only vehicles user wants public visibility
            all_vehicles = public_vehicles
        else:
            all_vehicles = await db.vehicles.find({"user_id": user_id}, {
                "_id": 0, "status": 1, "mileage_current": 1,
                "mileage_at_purchase": 1, "mileage_at_sale": 1}).to_list(500)
    total_km = sum(_km_driven(v) for v in all_vehicles) if (viewer_is_owner or privacy.get("show_total_km", True)) else None

    forum_post_count = await db.forum_threads.count_documents({"user_id": user_id})
    forum_comment_count = await db.forum_comments.count_documents({"user_id": user_id})

    badges = _badges(
        vehicle_count=len(public_vehicles),
        total_km=sum(_km_driven(v) for v in all_vehicles),
        forum_post_count=forum_post_count + forum_comment_count,
        created_at=p.get("created_at"),
        last_active=p.get("last_active"),
    )

    thumbs = []
    for v in public_vehicles[:3]:
        photos = v.get("photos") or []
        idx = v.get("cover_photo_index") or 0
        thumbs.append({
            "id": v["id"],
            "slug": v.get("slug"),
            "label": f"{v.get('make') or ''} {v.get('model') or ''}".strip(),
            "year": v.get("year"),
            "cover_photo": _cover(photos, idx),
        })

    return {
        "user": {
            "id": p["id"],
            "slug": p.get("slug"),
            "name": p.get("name"),
            "avatar": p.get("avatar"),
            "bio": p.get("bio"),
            "location": p.get("location") if viewer_is_owner else None,
            "created_at": p.get("created_at"),
            "last_active": p.get("last_active"),
            # Iter 47: Founding Member badge — always public (it's a status,
            # not private data). Nothing else in the referral system leaks.
            "is_founding_member": bool(p.get("is_founding_member", False)),
            "founding_member_number": p.get("founding_member_number"),
        },
        "vehicle_count": len(public_vehicles),
        "total_km_driven": total_km,
        "units": user_units(p),
        "vehicle_thumbs": thumbs,
        "extra_vehicles": max(0, len(public_vehicles) - len(thumbs)),
        "badges": badges,
        "forum_post_count": forum_post_count + forum_comment_count if (viewer_is_owner or privacy.get("show_forum", True)) else None,
        "privacy_settings": privacy if viewer_is_owner else None,
    }


@router.get("/{slug_or_id}/card")
async def public_user_card(slug_or_id: str, viewer=Depends(get_optional_user)):
    """Lightweight Garage Card payload (used in search results, profiles, forum sidebar)."""
    db = get_db()
    p = await _resolve_profile(db, slug_or_id)
    if not p:
        raise HTTPException(status_code=404, detail="User not found")
    privacy = _privacy(p)
    is_owner = bool(viewer and viewer.get("id") == p["id"])
    if not is_owner and not privacy.get("show_garage_card", True):
        raise HTTPException(status_code=403, detail="Garage Card hidden")
    if not is_owner and not privacy.get("profile_public", True):
        raise HTTPException(status_code=403, detail="Profile is private")
    return await _build_card(db, p, is_owner)


@router.get("/{slug_or_id}")
async def public_user_profile(slug_or_id: str, as_public: int = 0, viewer=Depends(get_optional_user)):
    """Privacy-aware public profile. `as_public=1` → owner preview exactly as an anonymous visitor."""
    db = get_db()
    if as_public:
        viewer = None
    p = await _resolve_profile(db, slug_or_id)
    if not p:
        raise HTTPException(status_code=404, detail="User not found")
    privacy = _privacy(p)
    is_owner = bool(viewer and viewer.get("id") == p["id"])
    if not is_owner and not privacy.get("profile_public", True):
        raise HTTPException(status_code=403, detail="profile_private")

    card = await _build_card(db, p, is_owner)

    # Paczka 7: one rule for every public place (visibility.py).
    # Paczka 22: the public profile lists only public, non-archived cars — for everyone, owner included (preview = reality).
    veh_filter = public_vehicle_q(user_id=p["id"])
    raw_vehicles = await db.vehicles.find(veh_filter, {"_id": 0}).sort("created_at", -1).to_list(120)
    vehicles_public = []
    # Paczka 22-2: no history of any car on the profile — cover, make, model, generation, year (+ link) only.
    from generations_service import merged, covering, overrides
    gen_ov = await overrides(db)
    for v in raw_vehicles:
        photos = v.get("photos") or []
        gens = covering(merged(v.get("make"), v.get("model"), gen_ov), v.get("year"), v.get("year")) if v.get("year") else []
        item = {
            "id": v["id"],
            "slug": v.get("slug"),
            "make": v.get("make"),
            "model": v.get("model"),
            "generation": v.get("generation") or (gens[0]["code"] if len(gens) == 1 else None),
            "year": v.get("year"),
            "cover_photo": _cover(photos, v.get("cover_photo_index") or 0),
        }
        if is_owner:
            item.update(status=v.get("status") or "active", visibility=vehicle_visibility(v))
        vehicles_public.append(item)

    # Forum threads (only if allowed)
    forum_threads = []
    if is_owner or privacy.get("show_forum", True):
        async for t in db.forum_threads.find({"user_id": p["id"]}, {"_id": 0, "id": 1, "title": 1, "category": 1, "created_at": 1}).sort("created_at", -1).limit(10):
            forum_threads.append(t)

    # Listings (only if allowed)
    listings = []  # Paczka 22: listings + prices never on the public profile (they stay on the marketplace); owner only
    if is_owner:
        async for l in db.listings.find({"user_id": p["id"], "status": "active"},
                                          {"_id": 0, "id": 1, "title": 1, "price": 1, "currency": 1, "photos": 1, "type": 1}).sort("created_at", -1).limit(10):
            ph = l.get("photos") or []
            l["cover_photo"] = _photo_thumb(ph[0]) if ph else None
            l.pop("photos", None)
            listings.append(l)

    return {
        "card": card,
        "is_owner": is_owner,
        "vehicles": vehicles_public,
        "forum_threads": forum_threads,
        "active_listings": listings,
        "joined_at": p.get("created_at"),
        "profile_public": privacy.get("profile_public", True) is not False,
    }


class ProfileReportIn(BaseModel):
    reason: str = ""


@router.post("/{slug_or_id}/report", dependencies=[Depends(rate_limit("profile_report", 10, 3600))])
async def report_profile(slug_or_id: str, payload: ProfileReportIn, request: Request, viewer=Depends(get_optional_user)):
    db = get_db()
    p = await _resolve_profile(db, slug_or_id)
    if not p:
        raise HTTPException(status_code=404, detail="User not found")
    await db.profile_reports.insert_one({
        "id": str(uuid.uuid4()), "profile_id": p["id"], "reporter_id": (viewer or {}).get("id"),
        "reason": (payload.reason or "")[:500], "created_at": datetime.now(timezone.utc).isoformat(),
    })
    return {"ok": True}
