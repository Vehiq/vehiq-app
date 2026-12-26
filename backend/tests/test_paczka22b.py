"""Paczka 22-2 — costs switch hides amounts only, no history on the profile, garage ↔ marketplace sale sync."""
import uuid
from datetime import datetime, timezone

import pytest
import requests

from tests.db_users import DB, make_user, reset_rate
from tests.test_paczka18 import API

MAKE = f"Zsel{uuid.uuid4().hex[:5]}"
TOKEN = uuid.uuid4().hex


@pytest.fixture(autouse=True)
def _limits():
    reset_rate("listing", "mp_guest")


def _car(owner, name):
    vid = str(uuid.uuid4())
    DB.vehicles.insert_one({"id": vid, "user_id": owner["id"], "make": MAKE, "model": name, "year": 2007, "slug": f"{name}-{vid[:6]}",
                            "visibility": "public", "public": True, "searchable": True, "status": "active",
                            "mileage_current": 98000, "privacy": {"profile_visible": True}, "share_enabled": True,
                            "share_token": f"{TOKEN[:24]}{vid[:8]}", "purchase_date": "2022-01-01", "purchase_price": 50000,
                            "created_at": datetime.now(timezone.utc).isoformat()})
    DB.service_entries.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": owner["id"], "service_type": "oil_change",
                                   "date": "2025-01-01", "mileage": 95123, "cost": 777.0, "currency": "PLN", "notes": "PRIVATE NOTE",
                                   "workshop": "Auto-Serwis Kowalski", "business_id": "biz-1", "business_name": "Kowalski Serwis",
                                   "business_slug": "kowalski", "business_verified": True})
    DB.reminders.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": owner["id"], "type": "insurance", "due_date": "2027-01-01"})
    return vid


def _listing(owner, vid, typ, price=41000):
    lid = requests.post(f"{API}/marketplace/listings", headers=owner["h"], timeout=15, json={
        "type": typ, "title": f"TEST_p22b {typ}", "price": price, "location": "Kraków", "make": MAKE, "model": "x",
        "vehicle_id": vid}).json()["id"]
    return lid


@pytest.fixture
def world():
    owner, other = make_user("test_p22b"), make_user("test_p22b")
    a, b = _car(owner, "alpha"), _car(owner, "beta")
    slug = DB.profiles.find_one({"id": owner["id"]})["slug"]
    yield {"owner": owner, "other": other, "a": a, "b": b, "slug": slug}
    DB.vehicles.delete_many({"id": {"$in": [a, b]}})
    for c in ("service_entries", "reminders", "listings"):
        DB[c].delete_many({"vehicle_id": {"$in": [a, b]}})


def _viewers(w):
    return [("guest", {}), ("other", w["other"]["h"])]


def _slug(vid):
    return DB.vehicles.find_one({"id": vid})["slug"]


def _sold(w, lid, move):
    return requests.post(f"{API}/marketplace/listings/{lid}/status", params={"status": "sold", "move_vehicle": move},
                         headers=w["owner"]["h"], timeout=15)


def test_costs_hidden_keeps_workshop_and_stamp(world):
    w = world
    hist = f"{API}/vehicles/historia/{DB.vehicles.find_one({'id': w['a']})['share_token']}"
    for who, h in _viewers(w):
        for url in (hist,):  # Paczka 22C: history only behind the token link
            r = requests.get(url, headers=h, timeout=15)
            assert r.status_code == 200 and "no-store" in r.headers.get("cache-control", ""), (who, url)
            e = r.json()["service_entries"][0]
            assert "cost" not in e and "777" not in r.text and "price" not in str(r.json().get("milestones")), (who, url)
            assert e["workshop"] == "Auto-Serwis Kowalski" and e["business_name"] == "Kowalski Serwis" and e["business_verified"], (who, url)
            assert "PRIVATE NOTE" not in r.text
    DB.vehicles.update_one({"id": w["a"]}, {"$set": {"privacy.show_costs": True}})
    assert requests.get(hist, timeout=15).json()["service_entries"][0]["cost"] == 777.0


def test_profile_and_card_have_no_history(world):
    w = world
    for who, h in _viewers(w) + [("owner", w["owner"]["h"])]:
        for url in (f"{API}/users/{w['slug']}", f"{API}/users/{w['slug']}/card"):
            r = requests.get(url, headers=h, timeout=15)
            assert r.status_code == 200, (who, url)
            for bad in ("service_entries", "milestones", "95123", "777", "cost", "PRIVATE NOTE", "Kowalski", "98000"):
                assert bad not in r.text, (who, url, bad)
        cars = requests.get(f"{API}/users/{w['slug']}", headers=h, timeout=15).json()["vehicles"]
        allowed = {"id", "slug", "make", "model", "generation", "year", "cover_photo", "status", "visibility"}
        assert {c["id"] for c in cars} == {w["a"], w["b"]} and all(set(c) <= allowed for c in cars), who


def test_listing_sold_yes_moves_car_no_keeps_it(world):
    w = world
    la, lb = _listing(w["owner"], w["a"], "car"), _listing(w["owner"], w["b"], "project", 12000)
    r = _sold(w, la, True)
    assert r.status_code == 200 and r.json()["vehicle_sold"] is True
    v = DB.vehicles.find_one({"id": w["a"]})
    assert v["status"] == "archived" and v["sale_price"] == 41000 and v["sale_date"] == datetime.now(timezone.utc).date().isoformat()
    assert DB.reminders.find_one({"vehicle_id": w["a"]})["paused"] is True
    for who, h in _viewers(w):
        assert requests.get(f"{API}/vehicles/public/by-slug/{_slug(w['a'])}", headers=h, timeout=15).status_code == 403
        assert w["a"] not in requests.get(f"{API}/users/{w['slug']}", headers=h, timeout=15).text
    r = _sold(w, lb, False)
    assert r.json()["vehicle_sold"] is False and DB.vehicles.find_one({"id": w["b"]})["status"] == "active"
    assert DB.listings.find_one({"id": lb})["status"] == "sold"


def test_garage_sale_marks_listings_sold(world):
    w = world
    la, lp = _listing(w["owner"], w["a"], "car"), _listing(w["owner"], w["a"], "for_parts", 9000)
    DB.listings.update_one({"id": lp}, {"$set": {"status": "paused"}})
    r = requests.post(f"{API}/vehicles/{w['a']}/mark-sold", headers=w["owner"]["h"], json={"sale_price": 40000}, timeout=15)
    assert r.status_code == 200
    assert {DB.listings.find_one({"id": i})["status"] for i in (la, lp)} == {"sold"}
    assert DB.reminders.find_one({"vehicle_id": w["a"]})["paused"] is True
    for who, h in _viewers(w):
        assert requests.get(f"{API}/marketplace/listings/{la}", headers=h, timeout=15).status_code == 410
        assert la not in requests.get(f"{API}/marketplace/listings", params={"q": "TEST_p22b"}, headers=h, timeout=15).text
    # status change via the vehicle form ("sold") behaves the same
    lb = _listing(w["owner"], w["b"], "car")
    assert requests.put(f"{API}/vehicles/{w['b']}", headers=w["owner"]["h"], json={"status": "sold"}, timeout=15).status_code == 200
    assert DB.listings.find_one({"id": lb})["status"] == "sold"


def test_part_listing_sold_never_touches_car(world):
    w = world
    lid = _listing(w["owner"], w["a"], "part", 300)
    r = _sold(w, lid, True)
    assert r.status_code == 200 and r.json()["vehicle_sold"] is False
    assert DB.vehicles.find_one({"id": w["a"]})["status"] == "active"
