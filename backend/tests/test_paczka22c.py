"""Paczka 22C — profile + car opened from the profile never carry the service book; history only behind the token link."""
import uuid
from datetime import datetime, timezone

import pytest
import requests

from tests.db_users import DB, make_user
from tests.test_paczka18 import API

MAKE = f"Zbook{uuid.uuid4().hex[:5]}"
ALL_ON = {"profile_visible": True, "show_service": True, "show_costs": True, "show_mileage": True}
ALL_OFF = {"profile_visible": True, "show_service": False, "show_costs": False, "show_mileage": False}
LEAKS = ("service_entries", "milestones\": {\"", "95123", "777.31", "Kowalski", "historia", "share_token", "PRIVATE NOTE", "entries_count")


@pytest.fixture
def world():
    owner, other = make_user("test_p22c"), make_user("test_p22c")
    vid, token = str(uuid.uuid4()), uuid.uuid4().hex
    DB.vehicles.insert_one({"id": vid, "user_id": owner["id"], "make": MAKE, "model": "book", "year": 2007, "slug": f"book-{vid[:6]}",
                            "visibility": "public", "public": True, "searchable": True, "status": "active", "mileage_current": 98000,
                            "privacy": dict(ALL_ON), "share_enabled": True, "share_token": token, "public_show_service": True,
                            "purchase_date": "2022-01-01", "purchase_price": 50000, "mileage_at_purchase": 80111,
                            "created_at": datetime.now(timezone.utc).isoformat()})
    DB.service_entries.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": owner["id"], "service_type": "oil_change",
                                   "date": "2025-01-01", "mileage": 95123, "cost": 777.31, "currency": "PLN", "notes": "PRIVATE NOTE",
                                   "workshop": "Kowalski Serwis", "business_id": "b1", "business_name": "Kowalski Serwis", "business_verified": True})
    slug = DB.profiles.find_one({"id": owner["id"]})["slug"]
    yield {"owner": owner, "other": other, "vid": vid, "token": token, "slug": slug, "car_slug": f"book-{vid[:6]}"}
    DB.vehicles.delete_many({"id": vid})
    DB.service_entries.delete_many({"vehicle_id": vid})


def _viewers(w):
    return [("guest", {}), ("other", w["other"]["h"])]


def _set(w, privacy):
    DB.vehicles.update_one({"id": w["vid"]}, {"$set": {"privacy": privacy}})


@pytest.mark.parametrize("privacy", [ALL_ON, ALL_OFF])
def test_profile_and_card_never_carry_the_book(world, privacy):
    w = world
    _set(w, privacy)
    for who, h in _viewers(w):
        for url in (f"{API}/users/{w['slug']}", f"{API}/users/{w['slug']}/card"):
            r = requests.get(url, headers=h, timeout=15)
            assert r.status_code == 200 and "no-store" in r.headers.get("cache-control", ""), (who, url)
            for bad in LEAKS + (w["token"],):
                assert bad not in r.text, (who, url, bad)
        car = requests.get(f"{API}/users/{w['slug']}", headers=h, timeout=15).json()["vehicles"][0]
        assert set(car) <= {"id", "slug", "make", "model", "generation", "year", "cover_photo"}, who


def test_car_from_profile_has_no_history_with_all_switches_on(world):
    w = world
    for who, h in _viewers(w) + [("owner", w["owner"]["h"])]:
        r = requests.get(f"{API}/vehicles/public/by-slug/{w['car_slug']}", headers=h, timeout=15)
        assert r.status_code == 200 and "no-store" in r.headers.get("cache-control", ""), who
        d = r.json()
        assert "service_entries" not in d and d["milestones"] == {}, who
        for bad in LEAKS + (w["token"], "80111"):
            assert bad not in r.text, (who, bad)
        assert d["owner"]["profile_slug"] == w["slug"] and d["make"] == MAKE, who


def test_token_link_follows_switches(world):
    w = world
    url = f"{API}/vehicles/historia/{w['token']}"
    for who, h in _viewers(w):
        d = requests.get(url, headers=h, timeout=15).json()
        e = d["service_entries"][0]
        assert e["cost"] == 777.31 and e["mileage"] == 95123 and e["workshop"] == "Kowalski Serwis" and "notes" not in e, who
        assert d["milestones"]["purchase"]["mileage"] == 80111 and "price" not in d["milestones"]["purchase"]
        assert d["owner"]["profile_slug"] == w["slug"] and "vehicles" not in d
    _set(w, {**ALL_ON, "show_costs": False, "show_mileage": False})
    r = requests.get(url, timeout=15)
    e = r.json()["service_entries"][0]
    assert "cost" not in e and "mileage" not in e and "95123" not in r.text and "80111" not in r.text and r.json()["mileage_current"] is None
    assert e["workshop"] == "Kowalski Serwis"
    _set(w, ALL_OFF)
    d = requests.get(url, timeout=15).json()
    assert d["service_entries"] == [] and d["milestones"] == {}


def test_slug_or_profile_never_unlock_the_book_and_regenerate_kills_old_token(world):
    w = world
    for path in (f"/vehicles/historia/{w['car_slug']}", f"/vehicles/historia/{w['slug']}", f"/vehicles/historia/{w['vid']}"):
        assert requests.get(f"{API}{path}", timeout=15).status_code == 410
    short = requests.get(f"{API}/vehicles/short/{w['vid'][:8]}", timeout=15).text
    assert w["token"] not in short and "95123" not in short
    r = requests.get(f"{API}/vehicles/{w['vid']}/qr", params={"variant": "dark"}, headers=w["owner"]["h"], timeout=30)
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and "no-store" in r.headers["cache-control"]
    assert requests.get(f"{API}/vehicles/{w['vid']}/qr", params={"variant": "dark"}, headers=w["other"]["h"], timeout=15).status_code == 403
    new = requests.post(f"{API}/vehicles/{w['vid']}/timeline/share/regenerate", headers=w["owner"]["h"], timeout=15).json()["share_token"]
    assert requests.get(f"{API}/vehicles/historia/{w['token']}", timeout=15).status_code == 410
    assert requests.get(f"{API}/vehicles/historia/{new}", timeout=15).status_code == 200
