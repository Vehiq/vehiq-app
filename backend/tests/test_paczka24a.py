"""Paczka 24A — demo sample dues, service reminders, garage badge/tiles, link previews per domain, QR → car page."""
import asyncio
import json
import os
import subprocess
import uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path

import cv2
import numpy as np
import pytest
import requests

from tests.db_users import DB, make_user
from tests.test_paczka18 import API

BACKEND = Path(__file__).resolve().parents[1]
FRONTEND = BACKEND.parent / "frontend"
TAG = uuid.uuid4().hex[:6]


def _car(owner, **extra):
    vid = str(uuid.uuid4())
    DB.vehicles.insert_one({"id": vid, "user_id": owner["id"], "make": "Austin", "model": f"7 Ruby {TAG}", "year": 1935,
                            "slug": f"austin-7-ruby-{vid[:6]}", "status": "active", "visibility": "private", "public": False,
                            "mileage_current": 40000, "odometer_unit": "mile", "created_at": datetime.now(timezone.utc).isoformat(), **extra})
    return vid


def _entry(owner, vid, date, mileage, st="oil_change"):
    DB.service_entries.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": owner["id"], "service_type": st,
                                   "date": date, "mileage": mileage, "title": f"TEST {st}"})


@pytest.fixture
def owner():
    u = make_user("test_p24")
    yield u
    ids = [v["id"] for v in DB.vehicles.find({"user_id": u["id"]}, {"id": 1})]
    for c in ("service_entries", "reminders", "listings"):
        DB[c].delete_many({"vehicle_id": {"$in": ids}})
    DB.vehicles.delete_many({"user_id": u["id"]})
    DB.activity_log.delete_many({"user_id": u["id"]})


# ---------- 1. --sample-dues ----------
def test_sample_dues_only_in_template_and_per_language(owner):
    vid = _car(owner, purchase_date="2026-01-01")
    _entry(owner, vid, "1990-05-01", 30000)
    now = datetime.now(timezone.utc)
    for t, d in (("road_tax", 40), ("mot", 60), ("olej", 120), ("OC", 200)):
        DB.reminders.insert_one({"id": str(uuid.uuid4()), "user_id": owner["id"], "vehicle_id": vid, "type": t,
                                 "due_date": (now + timedelta(days=d)).date().isoformat()})
    before = sorted((r["type"], r["due_date"]) for r in DB.reminders.find({"vehicle_id": vid}))
    backup = DB.demo_template.find_one({"id": "default"})
    src_backup = DB.app_settings.find_one({"key": "demo_source_user_ids"})
    try:
        out = subprocess.run(["python", "scripts/build_demo_template.py", "--vehicle-ids", vid, "--sample-dues", "--apply"],
                             cwd=BACKEND, capture_output=True, text=True, timeout=60)
        assert out.returncode == 0, out.stderr
        assert sorted((r["type"], r["due_date"]) for r in DB.reminders.find({"vehicle_id": vid})) == before  # source untouched
        assert DB.vehicles.count_documents({"id": vid}) == 1 and DB.demo_template.find_one({"id": "default"})["sample_dues"] is True

        async def seed(lang):
            from motor.motor_asyncio import AsyncIOMotorClient
            import db_helper
            from tests.db_users import _env
            db = AsyncIOMotorClient(_env("MONGO_URL"))[_env("DB_NAME")]
            db_helper.set_db(db)
            from demo_template import seed_from_template
            uid = f"test_p24_demo_{uuid.uuid4().hex[:8]}"
            await seed_from_template(db, uid, datetime.now(timezone.utc), lang)
            return uid

        os.chdir(BACKEND)
        for lang, want, banned in (("pl", {"OC", "przeglad", "olej"}, {"road_tax", "mot", "insurance"}),
                                   ("en", {"insurance", "mot", "olej", "road_tax"}, {"OC", "przeglad"})):
            uid = asyncio.run(seed(lang))
            try:
                rem = {r["type"]: r["due_date"] for r in DB.reminders.find({"user_id": uid})}
                assert want <= set(rem) and not (banned & set(rem)), (lang, rem)
                first = "OC" if lang == "pl" else "insurance"
                second = "przeglad" if lang == "pl" else "mot"
                assert rem[first] == (now + timedelta(days=25)).date().isoformat() and rem[second] == (now + timedelta(days=91)).date().isoformat()
                assert DB.activity_log.count_documents({"user_id": uid}) > 0  # 3c: demo "Recent activity" has rows
            finally:
                demo_ids = [v["id"] for v in DB.vehicles.find({"user_id": uid}, {"id": 1})]
                for c in ("service_entries", "reminders"):
                    DB[c].delete_many({"vehicle_id": {"$in": demo_ids}})
                DB.vehicles.delete_many({"user_id": uid})
                DB.activity_log.delete_many({"user_id": uid})
    finally:
        if backup:
            DB.demo_template.replace_one({"id": "default"}, backup)
        else:
            DB.demo_template.delete_one({"id": "default"})
        if src_backup:
            DB.app_settings.replace_one({"key": "demo_source_user_ids"}, src_backup)
        else:
            DB.app_settings.delete_one({"key": "demo_source_user_ids"})


# ---------- 2. service reminders ----------
def test_service_reminder_off_is_saved_and_leaves_notifications(owner):
    vid = _car(owner, purchase_date="2015-01-01", mileage_current=150000)
    _entry(owner, vid, "2018-01-01", 100000)
    DB.reminders.insert_one({"id": str(uuid.uuid4()), "user_id": owner["id"], "vehicle_id": vid, "type": "oil_change",
                             "due_date": (datetime.now(timezone.utc) + timedelta(days=5)).date().isoformat()})
    stats = lambda: requests.get(f"{API}/service/stats/{vid}", headers=owner["h"], timeout=15).json()
    dash = lambda: [r["type"] for r in requests.get(f"{API}/dashboard", headers=owner["h"], timeout=15).json()["reminders"]]
    assert [r["service_type"] for r in stats()["reminders"]] == ["oil_change"] and "oil_change" in dash()
    assert requests.delete(f"{API}/service/reminder-rules/{vid}/oil_change", headers=owner["h"], timeout=15).status_code == 200
    assert DB.vehicles.find_one({"id": vid})["reminder_overrides"]["oil_change"] == {"off": True}
    assert stats()["reminders"] == [] and "oil_change" not in dash()
    # whole-car switch
    DB.vehicles.update_one({"id": vid}, {"$unset": {"reminder_overrides": ""}})
    assert requests.put(f"{API}/vehicles/{vid}", headers=owner["h"], json={"service_reminders_off": True}, timeout=15).status_code == 200
    s = stats()
    assert s["reminders"] == [] and s["service_reminders_off"] is True and "oil_change" not in dash()


def test_pre_purchase_entries_never_overdue(owner):
    bought = (datetime.now(timezone.utc) - timedelta(days=200)).date().isoformat()
    austin = _car(owner, purchase_date=bought)
    _entry(owner, austin, "1988-03-01", 20000)  # 465+ months ago, previous owner
    r = requests.get(f"{API}/service/stats/{austin}", headers=owner["h"], timeout=15).json()["reminders"]
    assert all(x["status"] != "overdue" for x in r) and all(x["months_since"] < 12 for x in r), r
    no_date = _car(owner)
    _entry(owner, no_date, "1988-03-01", 20000)
    r = requests.get(f"{API}/service/stats/{no_date}", headers=owner["h"], timeout=15).json()["reminders"]
    assert r and {x["status"] for x in r} == {"no_data"}


def test_interval_rounding_and_meta_tags(owner):
    # Austin public on an EN account (.com) + a listing; meta tags read by FB / Twitter bots through the middleware
    DB.profiles.update_one({"id": owner["id"]}, {"$set": {"language": "en"}})
    vid = _car(owner, visibility="public", public=True, searchable=True, privacy={"profile_visible": True})
    slug = DB.vehicles.find_one({"id": vid})["slug"]
    lid = requests.post(f"{API}/marketplace/listings", headers=owner["h"], timeout=15, json={
        "type": "car", "title": f"Austin 7 Ruby {TAG}", "price": 9000, "currency": "GBP", "location": "London",
        "description": "Lovely pre-war Austin"}).json()["id"]
    urls = ["https://sharago.com/", f"https://sharago.com/vehicles/{slug}", f"https://sharago.com/marketplace/{lid}", "https://sharago.pl/"]
    env = {**os.environ, "REACT_APP_BACKEND_URL": API[:-4]}
    for ua in ("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "Twitterbot/1.0"):
        out = subprocess.run(["node", "tests/meta_harness.mjs", ua, *urls], cwd=FRONTEND, env=env, capture_output=True, text=True, timeout=60)
        assert out.returncode == 0, out.stderr
        d = json.loads(out.stdout)
        assert d["rounding"] == [9500, 25000, 15000, 14000]  # 2c: 9 321 → 9 500 mi, 24 855 → 25 000 mi, km to 1 000
        home_en, car, listing, home_pl = (d[u] for u in urls)
        for m in (home_en, car, listing):
            assert m["html_lang"] == "en" and m["og_locale"] == "en_GB" and m["og_site_name"] == "Sharago", m
            for k in ("title", "og_title", "og_description", "twitter_title", "twitter_description", "description"):
                assert not any(w in (m[k] or "") for w in ("Buduj", "Twój", "garaż", "przegl")), (k, m[k])
        assert home_en["og_image"] == home_en["twitter_image"] == "https://sharago.com/og-en.jpg" and "Build it." in home_en["og_title"]
        assert car["og_title"] == car["twitter_title"] == f"1935 Austin 7 Ruby {TAG} – Sharago" and car["og_image"] == "https://sharago.com/og-en.jpg"
        assert listing["og_title"].startswith(f"Austin 7 Ruby {TAG}") and listing["og_title"].endswith("– Sharago")
        assert home_pl["html_lang"] == "pl" and home_pl["og_locale"] == "pl_PL" and "Buduj." in home_pl["og_title"]
        assert home_pl["og_image"] == home_pl["twitter_image"] == "https://sharago.pl/og-pl.jpg"
    # private car on .com → generic EN texts, no car data
    DB.vehicles.update_one({"id": vid}, {"$set": {"visibility": "private", "public": False}})
    out = subprocess.run(["node", "tests/meta_harness.mjs", "Twitterbot/1.0", f"https://sharago.com/vehicles/{slug}"], cwd=FRONTEND, env=env,
                         capture_output=True, text=True, timeout=60)
    m = json.loads(out.stdout)[f"https://sharago.com/vehicles/{slug}"]
    assert TAG not in out.stdout and m["og_locale"] == "en_GB" and "Build it." in m["og_title"]
    DB.listings.delete_many({"id": lid})


# ---------- 3. garage ----------
def test_badge_matches_switch_and_km_tile(owner):
    vid = _car(owner)  # visibility private, no privacy key (old demo copy)
    listed = {v["id"]: v for v in requests.get(f"{API}/vehicles", headers=owner["h"], timeout=15).json()}
    one = requests.get(f"{API}/vehicles/{vid}", headers=owner["h"], timeout=15).json()
    assert listed[vid]["visibility"] == one["visibility"] == "private" and one["privacy"]["profile_visible"] is False
    assert requests.put(f"{API}/vehicles/{vid}", headers=owner["h"], json={"privacy": {"profile_visible": True}}, timeout=15).status_code == 200
    listed = {v["id"]: v for v in requests.get(f"{API}/vehicles", headers=owner["h"], timeout=15, params={"_": 1}).json()}
    one = requests.get(f"{API}/vehicles/{vid}", headers=owner["h"], timeout=15).json()
    assert listed[vid]["visibility"] == one["visibility"] == "public" and one["privacy"]["profile_visible"] is True
    assert requests.get(f"{API}/analytics/me", headers=owner["h"], timeout=15).json()["total_km"] is None
    DB.vehicles.update_one({"id": vid}, {"$set": {"purchase_date": "2020-01-01"}})
    for d, km in (("2019-01-01", 1000), ("2021-01-01", 50000), ("2024-01-01", 62000)):
        _entry(owner, vid, d, km, "repair")
    assert requests.get(f"{API}/analytics/me", headers=owner["h"], timeout=15).json()["total_km"] == 12000


# ---------- 5. QR → car page ----------
def _decode(png: bytes) -> str:
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
    det = cv2.QRCodeDetector()
    # print variants are mirrored (sticker behind the window); "dark" is white-on-transparent → also try inverted
    for im in (img, cv2.flip(img, 1), 255 - img, cv2.flip(255 - img, 1)):
        text, _, _ = det.detectAndDecode(im)
        if text:
            return text
    return ""


def test_qr_opens_the_car_page_never_the_book(owner):
    DB.profiles.update_one({"id": owner["id"]}, {"$set": {"language": "en"}})
    vid = _car(owner)
    r = requests.get(f"{API}/vehicles/{vid}/qr", params={"variant": "dark"}, headers=owner["h"], timeout=30)
    assert r.status_code == 409 and r.json()["detail"] == "vehicle_private"  # private → nothing printed
    assert not DB.vehicles.find_one({"id": vid}).get("share_token")
    DB.vehicles.update_one({"id": vid}, {"$set": {"visibility": "public", "public": True, "privacy": {"profile_visible": True}}})
    slug = DB.vehicles.find_one({"id": vid})["slug"]
    for variant in ("dark", "light"):
        r = requests.get(f"{API}/vehicles/{vid}/qr", params={"variant": variant}, headers=owner["h"], timeout=30)
        assert r.status_code == 200
        url = _decode(r.content)
        print("QR print", variant, "→", url)
        assert url == f"https://sharago.com/vehicles/{slug}" and "/historia/" not in url
    small = _decode(requests.get(f"{API}/vehicles/{vid}/qr", timeout=30).content)
    print("QR small →", small)
    assert small == f"https://sharago.com/v/{vid[:8]}"
    v = DB.vehicles.find_one({"id": vid})
    assert not v.get("share_token") and not v.get("share_enabled")  # printing never creates / enables the book link
