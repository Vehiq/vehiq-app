"""Paczka 21 — demo PL/EN data, garage marketplace card, hidden sections (default OFF)."""
import requests

from tests.db_users import DB, make_user
from tests.test_paczka18 import API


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
