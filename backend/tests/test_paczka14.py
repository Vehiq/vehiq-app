"""Paczka 14 (part B) — timeline milestones, rich text tidy, project tasks, marketplace types/country/catalogue."""
import os
import uuid

import requests

from tests.db_users import DB, make_user

API = f"{os.environ['REACT_APP_BACKEND_URL'].rstrip('/')}/api"


def _vehicle(u, **extra):
    r = requests.post(f"{API}/vehicles", headers=u["h"], timeout=15,
                      json={"make": "Audi", "model": "A4 B7", "year": 2006, "mileage_current": 200000, **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_purchase_and_sale_milestones_public_without_price():
    u = make_user("test_p14")
    vid = _vehicle(u, purchase_date="2020-05-01", mileage_at_purchase=150000, purchase_price=20000, visibility="public")
    tl = requests.get(f"{API}/vehicles/{vid}/timeline", headers=u["h"], timeout=15).json()
    assert tl["milestones"]["purchase"]["price"] == 20000
    slug = DB.vehicles.find_one({"id": vid})["slug"]
    pub = requests.get(f"{API}/vehicles/public/by-slug/{slug}", timeout=15).json()
    assert pub["milestones"]["purchase"] == {"date": "2020-05-01", "mileage": 150000}
    r = requests.post(f"{API}/vehicles/{vid}/mark-sold", headers=u["h"], timeout=15,
                      json={"sale_price": 18000, "sale_date": "2026-11-29", "add_sale_entry": True})
    assert r.status_code == 200 and r.json()["currency"] == "PLN"
    tl = requests.get(f"{API}/vehicles/{vid}/timeline", headers=u["h"], timeout=15).json()
    assert tl["milestones"]["sale"] == {"date": "2026-11-29", "mileage": 200000, "price": 18000.0, "currency": "PLN"}  # owner view includes amount


def test_notes_are_tidied_and_html_stripped():
    u = make_user("test_p14")
    vid = _vehicle(u)
    r = requests.post(f"{API}/vehicles/{vid}/service", headers=u["h"], timeout=15,
                      json={"service_type": "repair", "notes": "wymiana  **klocków**<script>x</script>\n- przód"})
    n = r.json()["notes"]
    assert n.startswith("Wymiana **klocków**") and "<script>" not in n and "  " not in n


def test_project_tasks_status_flow_and_history_link():
    u = make_user("test_p14")
    vid = _vehicle(u)
    base = f"{API}/vehicles/{vid}/project/items"
    task = requests.post(base, headers=u["h"], json={"title": "Coilovery", "type": "modification"}, timeout=15).json()
    part = requests.post(base, headers=u["h"], json={"title": "Klocki", "type": "part"}, timeout=15).json()
    assert task["status"] == "todo" and part["status"] == "to_buy"
    assert requests.put(f"{base}/{part['id']}", headers=u["h"], json={"status": "bought"}, timeout=15).json()["status"] == "bought"
    done = requests.put(f"{base}/{task['id']}", headers=u["h"], json={"status": "done"}, timeout=15).json()
    assert done["status"] == "done" and done["completed_date"]
    proj = requests.get(f"{API}/vehicles/{vid}/project", headers=u["h"], timeout=15).json()
    assert proj["progress"] == {"done": 1, "total": 2} and proj["items"][-1]["id"] == task["id"]
    entry = requests.post(f"{API}/vehicles/{vid}/service", headers=u["h"], timeout=15,
                          json={"service_type": "modification", "title": "Coilovery", "date": "2026-11-29"}).json()
    requests.put(f"{base}/{task['id']}", headers=u["h"], json={"history_entry_id": entry["id"]}, timeout=15)
    ev = requests.get(f"{API}/vehicles/{vid}/timeline", headers=u["h"], timeout=15).json()["events"]
    assert sum(1 for e in ev if "Coilovery" in (e.get("title") or e.get("description") or "")) == 1
    back = requests.put(f"{base}/{task['id']}", headers=u["h"], json={"status": "todo"}, timeout=15).json()
    assert back["status"] == "todo"


def _part(u, **part):
    return requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=20,
                         json={"type": "part", "title": f"TEST P14 {uuid.uuid4().hex[:4]}", "price": 300, "part": part})


def test_part_category_fits_and_tree():
    u = make_user("test_p14")
    odd = _part(u, part_category="turbo_magic", fits=[{"make": "Audi", "model": "A4 B7"}])
    assert odd.status_code == 200 and odd.json()["part"]["part_category"] == "other"
    DB.listings.update_one({"id": odd.json()["id"]}, {"$set": {"status": "archived"}})
    legacy = _part(u, part_make="Audi", part_model="A4 B7")
    assert legacy.status_code == 200 and legacy.json()["part"]["part_category"] == "other" and legacy.json()["part"]["fits"][0]["make"] == "Audi"
    DB.listings.update_one({"id": legacy.json()["id"]}, {"$set": {"status": "archived"}})
    r = _part(u, part_category="brakes", part_oem="8E0615301", fits=[
        {"make": "Audi", "model": "A4 B7", "year_from": 2005, "year_to": 2008},
        {"make": "Seat", "model": "Exeo", "year_from": 2009, "year_to": 2013}])
    assert r.status_code == 200, r.text
    lid = r.json()["id"]
    try:
        makes = requests.get(f"{API}/marketplace/parts/tree", params={"country": "PL"}, timeout=15).json()
        assert {"Audi", "Seat"} <= {o["key"] for o in makes["options"]}
        leaf = requests.get(f"{API}/marketplace/parts/tree", timeout=15,
                            params={"make": "Seat", "model": "Exeo", "years": "2009-2013", "category": "brakes", "country": "PL"}).json()
        assert leaf["level"] == "listings" and lid in leaf["listing_ids"]
        gb = requests.get(f"{API}/marketplace/parts/tree", params={"make": "Seat", "country": "GB"}, timeout=15).json()
        assert all(o["key"] != "Exeo" for o in gb["options"]) or gb["options"] == []
        oem = requests.get(f"{API}/marketplace/listings", params={"type": "part", "q": "8E0615301", "country": "PL"}, timeout=15).json()
        assert any(i["id"] == lid for i in oem["items"])
    finally:
        DB.listings.update_one({"id": lid}, {"$set": {"status": "archived"}})


def test_legacy_types_and_international_and_radius():
    r = requests.get(f"{API}/marketplace/listings", params={"type": "vehicle", "international": "true", "limit": 20}, timeout=15).json()
    assert all(i["type"] in ("vehicle", "car") for i in r["items"])
    bad = requests.get(f"{API}/marketplace/listings", params={"type": "vehicle", "lat": 50.06, "lng": 19.94, "radius": 7}, timeout=15)
    assert bad.status_code == 422
    ok = requests.get(f"{API}/marketplace/listings", params={"type": "vehicle", "lat": 50.06, "lng": 19.94, "radius": 25}, timeout=15)
    assert ok.status_code == 200
