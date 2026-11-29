"""Paczka 13 (part A) — UK units: miles + GBP, amounts stored with currency (no FX), per-currency totals."""
import os
import uuid

import requests

from tests.db_users import DB, make_user

API = f"{os.environ['REACT_APP_BACKEND_URL'].rstrip('/')}/api"
KM_PER_MILE = 1.609344


def _vehicle(u, **extra):
    r = requests.post(f"{API}/vehicles", headers=u["h"], timeout=15,
                      json={"make": "Rover", "model": "Mini", "year": 1990, "mileage_current": 16093, "fuel": "petrol_95", **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()


def _register(language):
    email = f"test_p13_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", timeout=15, json={"name": "Test P13", "email": email, "password": "Passw0rd!x", "language": language})
    assert r.status_code == 200, r.text
    return r.json()


def test_register_defaults_by_domain_language():
    assert _register("en")["user"]["units"] == {"distance": "mile", "currency": "GBP"}
    assert _register("pl")["user"]["units"] == {"distance": "km", "currency": "PLN"}


def test_change_units_in_settings():
    u = make_user("test_p13")
    r = requests.put(f"{API}/auth/me", headers=u["h"], json={"units": {"distance": "mi", "currency": "GBP"}}, timeout=15)
    assert r.status_code == 200 and r.json()["units"] == {"distance": "mile", "currency": "GBP"}
    r = requests.put(f"{API}/auth/me", headers=u["h"], json={"units": {"distance": "km", "currency": "XXX"}}, timeout=15)
    assert r.json()["units"]["distance"] == "km" and r.json()["units"]["currency"] == "PLN"


def test_mileage_roundtrip_no_drift():
    for miles in (10000, 12400, 1, 99999, 250000):
        km = round(miles * KM_PER_MILE)
        assert round(km / KM_PER_MILE) == miles


def test_gbp_and_pln_entries_give_separate_totals():
    u = make_user("test_p13")
    vid = _vehicle(u)["id"]
    for cost, cur in ((100, "GBP"), (250, "PLN"), (50, "GBP")):
        r = requests.post(f"{API}/vehicles/{vid}/service", headers=u["h"], timeout=15,
                          json={"service_type": "oil_change", "date": "2026-11-01", "cost": cost, "currency": cur})
        assert r.status_code == 200 and r.json()["currency"] == cur
    pl = requests.get(f"{API}/vehicles/{vid}/pl", headers=u["h"], timeout=15).json()
    assert pl["totals_by_currency"] == {"GBP": 150.0, "PLN": 250.0}
    assert pl["total_cost"] in (150.0, 250.0)
    stats = requests.get(f"{API}/analytics/me", headers=u["h"], timeout=15).json()
    assert stats["total_spent_by_currency"] == {"GBP": 150.0, "PLN": 250.0}


def test_entry_without_currency_uses_owner_currency():
    u = make_user("test_p13")
    DB.profiles.update_one({"id": u["id"]}, {"$set": {"units": {"distance": "mile", "currency": "GBP"}}})
    vid = _vehicle(u, purchase_price=3000)["id"]
    assert DB.vehicles.find_one({"id": vid})["purchase_price_currency"] == "GBP"
    r = requests.post(f"{API}/vehicles/{vid}/service", headers=u["h"], timeout=15, json={"service_type": "tires", "cost": 80})
    assert r.json()["currency"] == "GBP"


def test_ai_context_uses_owner_units():
    from routers.ai_mechanic import _build_system_prompt, _desc_facts
    v = {"make": "Rover", "model": "Mini", "mileage_current": 16093}
    p = _build_system_prompt(v, [{"date": "2026-01-01", "type": "oil", "cost": 40, "currency": "GBP", "mileage": 16093}], "en",
                             {"distance": "mile", "currency": "GBP"})
    assert "10,000 mi" in p and "£40" in p and "km" not in p.split("USER VEHICLE CONTEXT")[1]
    facts = _desc_facts(v, [], 0, "", 1250, {"distance": "mile", "currency": "GBP"}, "en", "GBP")
    assert "10,000 mi" in facts and "£1,250" in facts


def test_reminder_email_labels_unchanged_pl_and_british_en():
    from reminder_job import TYPE_LABELS
    assert TYPE_LABELS["pl"]["przeglad"] == "Przegląd techniczny"
    assert TYPE_LABELS["en"]["mot"] == "MOT" and TYPE_LABELS["en"]["road_tax"] == "Road tax (VED)"


def test_gbp_listing_on_com():
    u = make_user("test_p13")
    DB.profiles.update_one({"id": u["id"]}, {"$set": {"language": "en", "units": {"distance": "mile", "currency": "GBP"}}})
    r = requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=20,
                      json={"type": "vehicle", "title": "TEST P13 Mini", "price": 4500, "make": "Rover", "model": "Mini", "year": 1990})
    assert r.status_code == 200, r.text
    lst = r.json()
    assert lst["currency"] == "GBP" and lst["country"] == "GB" and lst["type"] == "vehicle"
    found = requests.get(f"{API}/marketplace/listings", params={"type": "vehicle", "country": "GB", "q": "TEST P13 Mini"}, timeout=15).json()
    assert any(i["id"] == lst["id"] and i["currency"] == "GBP" for i in found["items"])
    pl_only = requests.get(f"{API}/marketplace/listings", params={"type": "vehicle", "country": "PL", "q": "TEST P13 Mini"}, timeout=15).json()
    assert all(i["id"] != lst["id"] for i in pl_only["items"])
    DB.listings.delete_one({"id": lst["id"]})
