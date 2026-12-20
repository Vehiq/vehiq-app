"""Paczka 17A part A — logged-in non-owners get public listing fields, seller name never a Google full name, .com sitemap/robots."""
import os
import subprocess

import requests

import pytest

from tests.db_users import DB, make_user, reset_rate
from tests.test_paczka18 import API, NEVER, _walk

FRONT = os.path.join(os.path.dirname(__file__), "..", "..", "frontend")


@pytest.fixture(autouse=True)
def _limits():
    reset_rate("listing", "mp_guest", "message")


def _listing(u, country="PL", **extra):
    r = requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=15, json={
        "type": "car", "title": "TEST_p17a Audi A4", "description": "x", "price": 9000, "location": "Kraków",
        "make": "Audi", "model": "A4", "promo_consent": True, "condition": "damaged_runs", **extra})
    assert r.status_code in (200, 201), r.text
    lid = r.json()["id"]
    DB.listings.update_one({"id": lid}, {"$set": {"geo": {"type": "Point", "coordinates": [19.94, 50.06]}, "country": country,
                                                  "contact_email": "s@example.com", "contact_phone": "+48 600", "vin": "WAUZZZ8E0XA000001",
                                                  "rental": {"garage_address": "ul. Tajna 1"}}})
    return lid


def test_logged_in_non_owner_gets_public_fields_owner_and_admin_full():
    owner, other = make_user("test_p17a"), make_user("test_p17a")
    lid = _listing(owner)
    try:
        d = requests.get(f"{API}/marketplace/listings/{lid}", headers=other["h"], timeout=15)
        assert d.status_code == 200 and not set(_walk(d.json())) & set(NEVER), set(_walk(d.json())) & set(NEVER)
        assert "garage_address" not in d.json().get("rental", {})
        lst = requests.get(f"{API}/marketplace/listings", headers=other["h"], params={"country": "PL", "limit": 20}, timeout=15).json()
        assert lid in [i["id"] for i in lst["items"]] and not set(_walk(lst)) & set(NEVER)
        assert requests.get(f"{API}/marketplace/parts/tree", headers=other["h"], params={"country": "PL"}, timeout=15).status_code == 200
        # owner + admin unchanged
        assert requests.get(f"{API}/marketplace/listings/{lid}", headers=owner["h"], timeout=15).json()["vin"] == "WAUZZZ8E0XA000001"
        DB.profiles.update_one({"id": other["id"]}, {"$set": {"role": "admin"}})
        assert requests.get(f"{API}/marketplace/listings/{lid}", headers=other["h"], timeout=15).json()["contact_email"] == "s@example.com"
        DB.profiles.update_one({"id": other["id"]}, {"$set": {"role": "user"}})
        # messaging still works for the non-owner
        m = requests.post(f"{API}/marketplace/messages", headers=other["h"], timeout=15,
                          json={"listing_id": lid, "receiver_id": owner["id"], "content": "TEST_p17a hi"})
        assert m.status_code in (200, 201), m.text
    finally:
        DB.listings.delete_one({"id": lid})
        DB.messages.delete_many({"listing_id": lid})


def test_seller_name_hides_google_full_name():
    owner = make_user("test_p17a")
    DB.profiles.update_one({"id": owner["id"]}, {"$set": {"name": "Jan Kowalski", "auth_provider": "google"}})
    lid = _listing(owner)
    try:
        seller = requests.get(f"{API}/marketplace/listings/{lid}", timeout=15).json()["seller"]
        slug = DB.profiles.find_one({"id": owner["id"]})["slug"]
        assert seller["name"] == slug and "Kowalski" not in str(seller)
        assert set(seller) <= {"id", "name", "avatar", "location", "created_at"}
        # user sets the name themselves → shown
        assert requests.put(f"{API}/auth/me", headers=owner["h"], json={"name": "Jasiek Garage"}, timeout=15).status_code == 200
        assert requests.get(f"{API}/marketplace/listings/{lid}", timeout=15).json()["seller"]["name"] == "Jasiek Garage"
        lst = requests.get(f"{API}/marketplace/listings", params={"ids": lid}, timeout=15).json()["items"]
        assert lst[0]["seller"]["name"] == "Jasiek Garage"
    finally:
        DB.listings.delete_one({"id": lid})


def test_com_sitemap_and_robots():
    owner = make_user("test_p17a")
    lid = _listing(owner, country="GB")
    try:
        for site in ("en", "com"):
            xml = requests.get(f"{API}/sitemap.xml", params={"site": site}, timeout=15).text
            assert f"https://sharago.com/marketplace/{lid}" in xml and "https://sharago.pl/" not in xml
        assert f"/marketplace/{lid}" not in requests.get(f"{API}/sitemap.xml", timeout=15).text
    finally:
        DB.listings.delete_one({"id": lid})
    js = ("import m from './middleware.js';"
          "for (const h of ['sharago.com','www.sharago.com','sharago.pl']) {"
          " const r = await m(new Request('https://'+h+'/robots.txt'));"
          " console.log(h, r ? (await r.text()).trim().split('\\n').pop() : 'static'); }")
    out = subprocess.run(["node", "--input-type=module", "-e", js], cwd=FRONT, capture_output=True, text=True, timeout=30)
    assert out.returncode == 0, out.stderr
    lines = dict(line.split(" ", 1) for line in out.stdout.strip().splitlines())
    assert lines["sharago.com"] == lines["www.sharago.com"] == "Sitemap: https://sharago.com/sitemap.xml"
    assert lines["sharago.pl"] == "static"
    import json
    rw = json.load(open(os.path.join(FRONT, "vercel.json")))["rewrites"]
    hosts = {r["has"][0]["value"]: r["destination"] for r in rw if r["source"] == "/sitemap.xml"}
    assert hosts["sharago.com"] == hosts["www.sharago.com"] and hosts["sharago.com"].endswith("site=en")
