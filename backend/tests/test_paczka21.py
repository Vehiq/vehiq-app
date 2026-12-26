"""Paczka 21 — demo PL/EN data, garage marketplace card, hidden sections (default OFF)."""
import requests

from tests.db_users import DB, make_user
from tests.test_paczka18 import API


def _demo(lang):
    r = requests.post(f"{API}/auth/demo", headers={"x-ui-lang": lang}, timeout=20)
    assert r.status_code == 200, r.text
    d = r.json()
    return d, {"Authorization": f"Bearer {d['token']}"}


def test_demo_seed_pl_and_en():
    for lang, unit, cur in (("pl", "km", "PLN"), ("en", "mile", "GBP")):
        d, h = _demo(lang)
        assert d["user"]["name"] != "Użytkownik demo" and d["seeded"]["listings"] == 0
        vs = requests.get(f"{API}/vehicles", headers=h, timeout=15).json()
        vs = vs.get("items", vs) if isinstance(vs, dict) else vs
        assert len(vs) == 1
        v = requests.get(f"{API}/vehicles/{vs[0]['id']}", headers=h, timeout=15).json()
        assert (v["make"], v["model"], v["year"], v["engine"], v["mileage_current"]) == ("Volkswagen", "Golf VII", 2016, "1.6 TDI", 182000)
        assert v["odometer_unit"] == unit and not v.get("public") and not v.get("photos")
        entries = list(DB.service_entries.find({"vehicle_id": v["id"]}))
        assert len(entries) == 5 and {e["currency"] for e in entries} == {cur}
        assert sum(1 for e in entries if e.get("business_name")) == 1
        assert v.get("purchase_date") and v.get("purchase_price")
        rem = requests.get(f"{API}/reminders/by-vehicle/{v['id']}", headers=h, timeout=15).json()
        assert len(rem) == 2
        mine = requests.get(f"{API}/marketplace/my-listings", headers=h, timeout=15)
        if mine.status_code == 200:
            items = mine.json().get("items", mine.json()) if isinstance(mine.json(), dict) else mine.json()
            assert not [i for i in items if i.get("type") == "rental"]


def test_featured_listings_newest_from_country():
    seller, viewer = make_user("test_p21"), make_user("test_p21")
    r = requests.post(f"{API}/marketplace/listings", headers=seller["h"], timeout=15, json={
        "type": "car", "title": "TEST_p21 newest", "price": 1000, "location": "Kraków", "make": "Audi", "model": "A4"})
    lid = r.json()["id"]
    DB.listings.update_one({"id": lid}, {"$set": {"vin": "SECRET", "contact_email": "x@y.z"}})
    try:
        f = requests.get(f"{API}/dashboard", headers=viewer["h"], timeout=15).json()["featured_listings"]
        assert 1 <= len(f) <= 3 and f[0]["id"] == lid
        assert "vin" not in f[0] and "contact_email" not in f[0] and "photos" not in f[0]
    finally:
        DB.listings.delete_one({"id": lid})


def test_sections_hidden_by_default():
    for path in ("/events", "/services", "/swaps/deck"):
        assert requests.get(f"{API}{path}", timeout=15).status_code == 404, path
    assert requests.get(f"{API}/marketplace/listings", params={"type": "rental"}, timeout=15).json()["total"] == 0
    s = requests.get(f"{API}/search", params={"q": "a"}, timeout=15).json()
    assert not s.get("services") and not s.get("events")
    xml = requests.get(f"{API}/sitemap.xml", timeout=15).text
    assert "sharago.pl/events<" not in xml and "sharago.pl/forum<" in xml and "sharago.pl/blog<" in xml


def test_section_switch_on_shows_it_again():
    DB.app_settings.update_one({"key": "section_events_enabled"}, {"$set": {"value": "true"}}, upsert=True)
    try:
        assert requests.get(f"{API}/events", timeout=15).status_code == 200
        assert "sharago.pl/events<" in requests.get(f"{API}/sitemap.xml", timeout=15).text
        assert requests.get(f"{API}/cms/settings/public", timeout=15).json()["settings"]["section_events_enabled"] == "true"
    finally:
        DB.app_settings.update_one({"key": "section_events_enabled"}, {"$set": {"value": "false"}})
