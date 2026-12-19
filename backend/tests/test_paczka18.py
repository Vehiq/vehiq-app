"""Paczka 18 — marketplace open to guests: public fields only, active only, sitemap, private car stays private."""
import os

import requests

from tests.db_users import DB, make_user

API = f"{os.environ['REACT_APP_BACKEND_URL'].rstrip('/')}/api"
NEVER = ("contact_email", "contact_phone", "vin", "plate", "registration", "geo", "promo_consent", "promo_consent_at",
         "promo_consent_withdrawn_at", "report_count", "is_demo", "legacy_type", "vehicle_id")


def _walk(o):
    if isinstance(o, dict):
        for k, v in o.items():
            yield k
            yield from _walk(v)
    elif isinstance(o, list):
        for v in o:
            yield from _walk(v)


def test_guest_marketplace_public_fields_and_lifecycle():
    u = make_user("test_p18")
    v = requests.post(f"{API}/vehicles", headers=u["h"], timeout=15, json={"make": "Volvo", "model": "V70", "year": 2008, "visibility": "private", "vin": "YV1SW58D0X1234567"}).json()
    r = requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=15, json={
        "type": "car", "title": "TEST_p18 Volvo V70", "description": "x", "price": 15000, "location": "Kraków",
        "vehicle_id": v["id"], "make": "Volvo", "model": "V70", "promo_consent": True,
        "contact_email": "seller@example.com", "contact_phone": "+48 600 100 200"})
    assert r.status_code in (200, 201), r.text
    lid = r.json()["id"]
    DB.listings.update_one({"id": lid}, {"$set": {"geo": {"type": "Point", "coordinates": [19.94, 50.06]}, "country": "PL", "contact_email": "seller@example.com", "contact_phone": "+48 600 100 200", "vin": "YV1SW58D0X1234567"}})
    # guest: detail + list (latest = 4 types together) + parts tree, no token
    d = requests.get(f"{API}/marketplace/listings/{lid}", timeout=15)
    assert d.status_code == 200
    assert not set(_walk(d.json())) & set(NEVER), set(_walk(d.json())) & set(NEVER)
    lst = requests.get(f"{API}/marketplace/listings", params={"type": "vehicle,part,for_parts,project", "country": "PL", "limit": 50}, timeout=15).json()
    assert lid in [i["id"] for i in lst["items"]] and not set(_walk(lst)) & set(NEVER)
    assert requests.get(f"{API}/marketplace/parts/tree", params={"country": "PL"}, timeout=15).status_code == 200
    # status param can't expose ended listings
    assert requests.get(f"{API}/marketplace/listings", params={"status": "ended"}, timeout=15).json()["items"] == [] or \
        all(i.get("status") == "active" for i in requests.get(f"{API}/marketplace/listings", params={"status": "ended"}, timeout=15).json()["items"])
    # owner still sees everything
    assert requests.get(f"{API}/marketplace/listings/{lid}", headers=u["h"], timeout=15).json()["contact_email"] == "seller@example.com"
    # private car stays private while its listing is public
    assert requests.get(f"{API}/vehicles/public/by-slug/{v['slug']}", timeout=15).status_code in (403, 404)
    # sitemap (.pl) lists it; ended → gone from sitemap + 410 for guests
    assert f"/marketplace/{lid}" in requests.get(f"{API}/sitemap.xml", params={"site": "pl"}, timeout=15).text
    assert f"/marketplace/{lid}" not in requests.get(f"{API}/sitemap.xml", params={"site": "com"}, timeout=15).text
    requests.post(f"{API}/marketplace/listings/{lid}/status", headers=u["h"], timeout=15, params={"status": "sold"})
    g = requests.get(f"{API}/marketplace/listings/{lid}", timeout=15)
    assert g.status_code == 410 and g.json()["detail"] == "listing_inactive"
    assert f"/marketplace/{lid}" not in requests.get(f"{API}/sitemap.xml", params={"site": "pl"}, timeout=15).text
    requests.delete(f"{API}/vehicles/{v['id']}", headers=u["h"], timeout=15)
    DB.listings.delete_one({"id": lid})
