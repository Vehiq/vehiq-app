"""Paczka 22 — privacy of cars and the public profile, enforced server side for guests and other logged-in users."""
import uuid
from datetime import datetime, timezone

import pytest
import requests

from tests.db_users import DB, make_user, reset_rate
from tests.test_paczka18 import API

MAKE = f"Zprv{uuid.uuid4().hex[:5]}"


@pytest.fixture(autouse=True)
def _limits():
    reset_rate("listing", "mp_guest")


def _car(owner, name, visibility="public", status="active", **extra):
    vid = str(uuid.uuid4())
    DB.vehicles.insert_one({"id": vid, "user_id": owner["id"], "make": MAKE, "model": name, "year": 2007, "slug": f"{name}-{vid[:6]}",
                            "visibility": visibility, "public": visibility == "public", "searchable": visibility == "public",
                            "status": status, "mileage_current": 98000, "vin": "WUAZZZ8E07N900001", "plate": "KR 12345",
                            "privacy": {"profile_visible": visibility == "public"}, "mileage_at_purchase": 80000,
                            "purchase_date": "2022-01-01", "purchase_price": 50000,
                            "created_at": datetime.now(timezone.utc).isoformat(), **extra})
    DB.service_entries.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": owner["id"], "service_type": "oil_change",
                                   "date": "2025-01-01", "mileage": 95000, "cost": 777.0, "currency": "PLN", "notes": "PRIVATE NOTE"})
    return vid


@pytest.fixture
def world():
    owner, other = make_user("test_p22"), make_user("test_p22")
    pub, priv, arch = _car(owner, "pub"), _car(owner, "priv", "private"), _car(owner, "arch", status="archived")
    lid = requests.post(f"{API}/marketplace/listings", headers=owner["h"], timeout=15, json={
        "type": "car", "title": "TEST_p22 listing", "price": 41000, "location": "Kraków", "make": MAKE, "model": "pub",
        "vehicle_id": pub}).json()["id"]
    DB.listings.update_one({"id": lid}, {"$set": {"vin": "WUAZZZ8E07N900001", "plate": "KR 12345"}})
    slug = DB.profiles.find_one({"id": owner["id"]})["slug"]
    yield {"owner": owner, "other": other, "pub": pub, "priv": priv, "arch": arch, "lid": lid, "slug": slug}
    ids = [pub, priv, arch]
    DB.vehicles.delete_many({"id": {"$in": ids}})
    DB.service_entries.delete_many({"vehicle_id": {"$in": ids}})
    DB.listings.delete_many({"id": lid})


def _viewers(w):
    return [("guest", {}), ("other", w["other"]["h"])]


def _slug(vid):
    return DB.vehicles.find_one({"id": vid})["slug"]


def test_private_and_archived_never_public(world):
    w = world
    for who, h in _viewers(w):
        prof = requests.get(f"{API}/users/{w['slug']}", headers=h, timeout=15)
        assert prof.status_code == 200, who
        body = prof.json()
        assert [v["id"] for v in body["vehicles"]] == [w["pub"]], who
        assert body["active_listings"] == [] and "41000" not in prof.text and "price" not in prof.text, who
        assert [t["id"] for t in body["card"]["vehicle_thumbs"]] == [w["pub"]]
        for vid in (w["priv"], w["arch"]):
            r = requests.get(f"{API}/vehicles/public/by-slug/{_slug(vid)}", headers=h, timeout=15)
            assert r.status_code == 403 and r.json()["detail"] == "vehicle_private" and MAKE not in r.text, (who, vid)
            s = requests.get(f"{API}/vehicles/short/{vid[:8]}", headers=h, timeout=15)
            assert s.status_code == 403 and MAKE not in s.text, (who, vid)
            og = requests.get(f"{API}/og/v/{vid[:8]}", timeout=15)
            assert MAKE not in og.text and "98" not in og.text.split("<title>")[1][:60]
        found = requests.get(f"{API}/search", params={"q": MAKE, "category": "vehicles"}, headers=h, timeout=15).text
        assert w["pub"] in found and w["priv"] not in found and w["arch"] not in found, who
        assert "no-store" in prof.headers.get("cache-control", "")
    xml = requests.get(f"{API}/sitemap.xml", timeout=15).text
    assert _slug(w["priv"]) not in xml and _slug(w["arch"]) not in xml


def test_public_car_hides_switch_data_and_owner_sees_all(world):
    w = world
    url = f"{API}/vehicles/public/by-slug/{_slug(w['pub'])}"
    for who, h in _viewers(w):
        d = requests.get(url, headers=h, timeout=15).json()
        assert d["mileage_current"] == 98000 and "vin" not in d and "plate" not in d
        assert "service_entries" not in d and d["milestones"] == {}  # Paczka 22C: car page never carries history
    own = requests.get(f"{API}/vehicles/public/by-slug/{_slug(w['priv'])}", headers=w["owner"]["h"], timeout=15).json()
    assert own["is_owner"] and "service_entries" not in own  # Paczka 22C: history only in the garage / token link
    mine = requests.get(f"{API}/users/{w['slug']}", headers=w["owner"]["h"], timeout=15).json()
    assert [l["id"] for l in mine["active_listings"]] == [w["lid"]]


def test_switches_apply_immediately(world):
    w = world
    put = lambda body: requests.put(f"{API}/vehicles/{w['pub']}", headers=w["owner"]["h"], json=body, timeout=15)
    url = f"{API}/vehicles/public/by-slug/{_slug(w['pub'])}"
    assert put({"privacy": {"show_mileage": False}}).status_code == 200
    stored = DB.vehicles.find_one({"id": w["pub"]})
    assert stored["privacy"]["show_mileage"] is False and stored["visibility"] == "public"  # other switches untouched
    for who, h in _viewers(w):
        d = requests.get(url, headers=h, timeout=15).json()
        assert d["mileage_current"] is None and "service_entries" not in d
        pv = requests.get(f"{API}/users/{w['slug']}", headers=h, timeout=15).json()["vehicles"][0]
        assert pv.get("mileage_current") is None
    assert put({"privacy": {"show_service": False}}).status_code == 200
    d = requests.get(url, timeout=15).json()
    assert "service_entries" not in d and d["milestones"] == {}
    assert put({"privacy": {"show_service": True, "show_costs": True}}).status_code == 200
    tok = requests.post(f"{API}/vehicles/{w['pub']}/timeline/share", headers=w["owner"]["h"], timeout=15).json()["share_token"]
    assert requests.get(f"{API}/vehicles/historia/{tok}", timeout=15).json()["service_entries"][0]["cost"] == 777.0
    assert put({"privacy": {"profile_visible": False}}).status_code == 200
    assert requests.get(url, timeout=15).status_code == 403
    assert requests.get(f"{API}/marketplace/listings/{w['lid']}", timeout=15).json()["status"] == "active"  # "No" = listing stays


def test_going_private_can_pause_listing_and_listing_never_leaks(world):
    w = world
    for who, h in _viewers(w):
        lst = requests.get(f"{API}/marketplace/listings/{w['lid']}", headers=h, timeout=15).json()
        for k in ("vin", "plate", "vehicle_id", "service_entries", "cost"):
            assert k not in lst, (who, k)
    r = requests.post(f"{API}/vehicles/{w['pub']}/visibility", headers=w["owner"]["h"], json={"visibility": "private", "hide_listing": True}, timeout=15)
    assert r.status_code == 200 and r.json()["paused_listings"] == 1
    assert DB.listings.find_one({"id": w["lid"]})["status"] == "paused"
    assert requests.get(f"{API}/marketplace/listings/{w['lid']}", timeout=15).status_code == 410
    assert w["lid"] not in requests.get(f"{API}/marketplace/listings", params={"q": "TEST_p22"}, timeout=15).text
    # resumable from My listings
    assert requests.post(f"{API}/marketplace/listings/{w['lid']}/status", params={"status": "active"}, headers=w["owner"]["h"], timeout=15).status_code == 200
