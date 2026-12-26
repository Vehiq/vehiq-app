"""Paczka 15A — demo language by domain, vehicle lifecycle cleanup, service-book link, odometer unit per vehicle."""
import asyncio
import os
from datetime import date, timedelta

import requests
from motor.motor_asyncio import AsyncIOMotorClient

from tests.db_users import DB, make_user

API = f"{os.environ['REACT_APP_BACKEND_URL'].rstrip('/')}/api"
SOON = (date.today() + timedelta(days=3)).isoformat()


def _vehicle(u, **extra):
    r = requests.post(f"{API}/vehicles", headers=u["h"], timeout=15,
                      json={"make": "Skoda", "model": "Octavia", "year": 2015, "mileage_current": 160000, **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()


def _reminder(u, vid):
    r = requests.post(f"{API}/reminders", headers=u["h"], timeout=15, json={"vehicle_id": vid, "type": "przeglad", "due_date": SOON})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _listing(u, vid):
    r = requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=15, json={
        "type": "car", "title": "TEST_p15 Skoda", "description": "Test", "price": 30000, "location": "Kraków",
        "vehicle_id": vid, "make": "Skoda", "model": "Octavia", "mileage": 160000})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _job_reminder_ids(uid):
    """Dry run of the daily e-mail job for this user → reminder ids that would be e-mailed."""
    from reminder_job import run_reminders

    async def go():
        db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
        return await run_reminders(db, user_id=uid, lock=False, dry_run=True)
    return asyncio.run(go())["total_reminders"]


def test_demo_language_follows_domain():
    com = requests.post(f"{API}/auth/demo", headers={"Origin": "https://sharago.com", "Accept-Language": "pl-PL"}, timeout=20)
    assert com.status_code == 200, com.text
    u = com.json()["user"]
    assert u["language"] == "en" and u["units"] == {"distance": "mile", "currency": "GBP"}
    assert DB.listings.count_documents({"user_id": u["id"]}) == 0  # Paczka 21 A3: no sample rentals any more
    assert DB.forum_threads.find_one({"user_id": u["id"]})["title"].startswith("Welcome")
    pl = requests.post(f"{API}/auth/demo", headers={"Origin": "https://sharago.pl", "Accept-Language": "en-GB"}, timeout=20).json()["user"]
    assert pl["language"] == "pl" and pl["units"] == {"distance": "km", "currency": "PLN"}


def test_delete_vehicle_removes_everything():
    u = make_user("test_p15")
    v = _vehicle(u, visibility="public")
    vid = v["id"]
    rid = _reminder(u, vid)
    lid = _listing(u, vid)
    requests.post(f"{API}/vehicles/{vid}/timeline/share", headers=u["h"], timeout=15)
    token = DB.vehicles.find_one({"id": vid})["share_token"]
    assert _job_reminder_ids(u["id"]) == 1
    r = requests.delete(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15)
    assert r.status_code == 200 and r.json()["removed"]["reminders"] == 1 and r.json()["removed"]["vehicles"] == 1
    assert DB.reminders.count_documents({"id": rid}) == 0 and DB.listings.count_documents({"id": lid}) == 0
    assert requests.get(f"{API}/reminders", headers=u["h"], timeout=15).json() == []
    assert _job_reminder_ids(u["id"]) == 0
    assert requests.get(f"{API}/vehicles/short/{vid[:8]}", timeout=15).status_code == 404
    assert requests.get(f"{API}/vehicles/historia/{token}", timeout=15).json()["detail"] == "link_inactive"
    s = requests.get(f"{API}/search", params={"q": "Octavia", "category": "vehicles"}, timeout=15).json()
    assert vid not in str(s)


def test_archive_pauses_reminders_closes_listing_and_restore():
    u = make_user("test_p15")
    v = _vehicle(u, visibility="public")
    vid = v["id"]
    rid = _reminder(u, vid)
    lid = _listing(u, vid)
    requests.post(f"{API}/vehicles/{vid}/timeline/share", headers=u["h"], timeout=15)
    token = DB.vehicles.find_one({"id": vid})["share_token"]
    r = requests.put(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15, json={"status": "archived"})
    assert r.status_code == 200 and r.json()["lifecycle"] == {"reminders_paused": 1, "listings_closed": 1}
    assert DB.listings.find_one({"id": lid})["status"] == "ended"
    assert requests.get(f"{API}/reminders/by-vehicle/{vid}", headers=u["h"], timeout=15).json() == []
    assert _job_reminder_ids(u["id"]) == 0
    assert requests.get(f"{API}/marketplace/listings/{lid}", timeout=15).json().get("status") != "active"
    slug = DB.vehicles.find_one({"id": vid})["slug"]
    for url in (f"/vehicles/public/by-slug/{slug}", f"/vehicles/short/{vid[:8]}", f"/vehicles/historia/{token}"):
        g = requests.get(f"{API}{url}", timeout=15)
        assert g.status_code == 403 and g.json()["detail"] == "vehicle_private", url  # Paczka 22: archived = private page
    assert vid not in str(requests.get(f"{API}/search", params={"q": "Octavia"}, timeout=15).json())
    # restore → reminders back, listing + public link stay off
    r = requests.put(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15, json={"status": "active"})
    assert r.json()["lifecycle"]["reminders_resumed"] == 1
    assert [x["id"] for x in requests.get(f"{API}/reminders/by-vehicle/{vid}", headers=u["h"], timeout=15).json()] == [rid]
    assert DB.listings.find_one({"id": lid})["status"] == "ended"
    fresh = DB.vehicles.find_one({"id": vid})
    assert fresh["visibility"] == "private" and fresh["share_enabled"] is False
    requests.delete(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15)


def test_mark_sold_closes_listing():
    u = make_user("test_p15")
    vid = _vehicle(u)["id"]
    _reminder(u, vid)
    lid = _listing(u, vid)
    r = requests.post(f"{API}/vehicles/{vid}/mark-sold", headers=u["h"], timeout=15, json={"sale_price": 25000})
    assert r.json()["lifecycle"] == {"reminders_paused": 1, "listings_closed": 1}
    assert DB.listings.find_one({"id": lid})["status"] == "sold"  # Paczka 22-2 3b: sold car → listings "Sprzedane"
    requests.delete(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15)


def test_service_book_link_generate_disable_regenerate():
    u = make_user("test_p15")
    vid = _vehicle(u, purchase_price=20000)["id"]
    requests.post(f"{API}/service", headers=u["h"], timeout=15,
                  json={"vehicle_id": vid, "type": "oil", "service_type": "oil_change", "date": "2026-11-01", "mileage": 160500, "cost": 450})
    g = requests.post(f"{API}/vehicles/{vid}/timeline/share", headers=u["h"], timeout=15)
    assert g.status_code == 200, g.text
    tok = g.json()["share_token"]
    pub = requests.get(f"{API}/vehicles/historia/{tok}", timeout=15)
    assert pub.status_code == 200
    body = pub.json()
    assert body["purchase_price"] is None and all("cost" not in e for e in body["service_entries"])
    assert requests.patch(f"{API}/vehicles/{vid}/timeline/share", headers=u["h"], timeout=15, json={"enabled": False}).status_code == 200
    off = requests.get(f"{API}/vehicles/historia/{tok}", timeout=15)
    assert off.status_code == 410 and off.json()["detail"] == "link_inactive"
    new = requests.post(f"{API}/vehicles/{vid}/timeline/share/regenerate", headers=u["h"], timeout=15).json()
    assert new["share_token"] != tok and new["share_enabled"] is True
    assert requests.get(f"{API}/vehicles/historia/{tok}", timeout=15).status_code == 410
    assert requests.get(f"{API}/vehicles/historia/{new['share_token']}", timeout=15).status_code == 200
    requests.delete(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15)


def test_odometer_unit_per_vehicle_and_listing_unit():
    u = make_user("test_p15")
    v = _vehicle(u)
    assert v["odometer_unit"] == "km"  # PL profile default
    uk = _vehicle(u, odometer_unit="mile", mileage_current=99779)  # 62,000 mi typed → stored km
    assert uk["odometer_unit"] == "mile" and DB.vehicles.find_one({"id": uk["id"]})["mileage_current"] == 99779
    r = requests.put(f"{API}/vehicles/{v['id']}", headers=u["h"], timeout=15, json={"odometer_unit": "mile"})
    assert r.json()["odometer_unit"] == "mile"
    r = requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=15, json={
        "type": "car", "title": "TEST_p15 UK import", "description": "x", "price": 1, "location": "Kraków",
        "mileage": 99779, "mileage_unit": "mile"})
    lst = requests.get(f"{API}/marketplace/listings/{r.json()['id']}", timeout=15).json()
    assert lst["mileage"] == 99779 and lst["mileage_unit"] == "mile"
    for x in (v["id"], uk["id"]):
        requests.delete(f"{API}/vehicles/{x}", headers=u["h"], timeout=15)
    DB.listings.delete_one({"id": r.json()["id"]})


def test_p16_delete_is_fast_two_step_and_page_gone():
    import time
    u = make_user("test_p16")
    vid = _vehicle(u, visibility="public")["id"]
    _reminder(u, vid)
    _listing(u, vid)
    requests.post(f"{API}/vehicles/{vid}/fuel", headers=u["h"], timeout=15, json={"date": "2026-11-01", "liters": 40, "total_cost": 280, "mileage": 160100})
    t0 = time.time()
    r = requests.delete(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15)
    assert r.status_code == 200 and time.time() - t0 < 2
    assert requests.get(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15).status_code == 404
    assert vid not in [v["id"] for v in requests.get(f"{API}/vehicles", headers=u["h"], timeout=15).json()]
    for _ in range(20):  # background purge
        tomb = DB.vehicles_deleted.find_one({"id": vid})
        if tomb and tomb.get("purge_status") == "done":
            break
        time.sleep(0.3)
    assert tomb["purge_status"] == "done" and tomb["deleted_by"] == "owner"
    assert DB.fuel_logs.count_documents({"vehicle_id": vid}) == 0 and DB.reminders.count_documents({"vehicle_id": vid}) == 0


def test_p16_reminder_edit_delete_and_service_rule():
    u = make_user("test_p16")
    vid = _vehicle(u)["id"]
    rid = _reminder(u, vid)
    DB.reminder_sends.insert_one({"reminder_id": rid, "due_date": SOON, "test": True})
    r = requests.put(f"{API}/reminders/{rid}", headers=u["h"], timeout=15, json={"due_date": "2027-01-15", "type": "OC"})
    assert r.json()["due_date"] == "2027-01-15" and r.json()["type"] == "OC"
    assert requests.delete(f"{API}/reminders/{rid}", headers=u["h"], timeout=15).status_code == 200
    assert requests.get(f"{API}/reminders/by-vehicle/{vid}", headers=u["h"], timeout=15).json() == []
    assert DB.reminder_sends.count_documents({"reminder_id": rid}) == 0 and _job_reminder_ids(u["id"]) == 0
    # rule-based service reminder: overdue oil change → edit interval, then remove
    requests.post(f"{API}/service", headers=u["h"], timeout=15, json={"vehicle_id": vid, "type": "oil", "service_type": "oil_change", "date": "2023-01-01", "mileage": 150000})
    st = lambda: requests.get(f"{API}/service/stats/{vid}", headers=u["h"], timeout=15).json()["reminders"]  # noqa: E731
    assert [x["service_type"] for x in st()] == ["oil_change"]
    requests.put(f"{API}/service/reminder-rules/{vid}/oil_change", headers=u["h"], timeout=15, json={"months": 120, "km": 50000})
    assert st() == []
    requests.put(f"{API}/service/reminder-rules/{vid}/oil_change", headers=u["h"], timeout=15, json={"months": 6, "km": None})
    assert st()[0]["rule"]["months"] == 6
    assert requests.delete(f"{API}/service/reminder-rules/{vid}/oil_change", headers=u["h"], timeout=15).status_code == 200
    assert st() == []
    requests.delete(f"{API}/vehicles/{vid}", headers=u["h"], timeout=15)


def test_p16_profile_foreign_flag_and_part_engine_name():
    u = make_user("test_p16")
    assert requests.get(f"{API}/auth/me", headers=u["h"], timeout=15).json()["show_foreign_listings"] is False
    r = requests.put(f"{API}/auth/me", headers=u["h"], timeout=15, json={"show_foreign_listings": True})
    assert r.json()["show_foreign_listings"] is True
    r = requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=15, json={
        "type": "parts", "title": "Audi – A4 B7 – 2004–2008 – 2.0 TFSI – Hamulce: klocki hamulcowe przód – nowe", "description": "x", "price": 200,
        "location": "Kraków", "part": {"part_category": "brakes", "name": "klocki hamulcowe przód", "part_condition": "new",
                                       "fits": [{"make": "Audi", "model": "A4 B7", "year_from": 2004, "year_to": 2008, "engine": "2.0 TFSI"}]}})
    assert r.status_code in (200, 201), r.text
    lst = requests.get(f"{API}/marketplace/listings/{r.json()['id']}", timeout=15).json()
    assert lst["part"]["fits"][0]["engine"] == "2.0 TFSI" and lst["part"]["name"] == "klocki hamulcowe przód"
    found = requests.get(f"{API}/marketplace/listings", params={"type": "part", "q": "2.0 TFSI"}, timeout=15).json()
    assert r.json()["id"] in [i["id"] for i in found["items"]]
    assert requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=15, json={
        "type": "parts", "title": "x", "price": 1, "location": "K", "part": {"part_category": "brakes", "fits": [{"make": "Audi", "model": "A4", "engine": "x" * 31}]}}).status_code == 422
    DB.listings.delete_one({"id": r.json()["id"]})


def test_p16_business_overview_hides_pricing_for_admin_too():
    import inspect
    from routers import business_geo
    src = inspect.getsource(business_geo)
    assert '"b2b_pricing_visible": await b2b_pricing_visible(db),' in src and "is_admin_user(user)" not in src
