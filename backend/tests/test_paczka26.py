"""Paczka 26 — SITE_MODE=coming_soon: API gate (in-process app), admin tools, reminder e-mails, frontend middleware."""
import asyncio
import json
import os
import subprocess
import uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path

import httpx
import pytest

from tests.db_users import DB, make_user

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
os.environ.setdefault("SITE_MODE", "live")
import server  # noqa: E402
from auth_utils import create_access_token  # noqa: E402

KEY = "k" * 40
LOOP = asyncio.new_event_loop()  # one loop for the whole module (the app's Motor client is bound to it)


@pytest.fixture
def soon(monkeypatch):
    monkeypatch.setenv("SITE_MODE", "coming_soon")


@pytest.fixture
def admin():
    email = f"test_p26_admin_{uuid.uuid4().hex[:6]}@example.com"
    DB.admin_account.insert_one({"email": email, "token_version": 0, "is_test": True})
    yield {"Authorization": "Bearer " + create_access_token({"sub": email, "type": "admin", "tv": 0}, expires_hours=1)}
    DB.admin_account.delete_one({"email": email})


def _run(calls):
    async def go():
        import db_helper  # other test modules may have bound the app's DB to a closed loop
        from motor.motor_asyncio import AsyncIOMotorClient
        from tests.db_users import _env
        db_helper.set_db(AsyncIOMotorClient(_env("MONGO_URL"))[_env("DB_NAME")])
        transport = httpx.ASGITransport(app=server.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
            return [await c.request(m, u, headers=h or {}, **kw) for m, u, h, kw in calls]
    return LOOP.run_until_complete(go())


CLOSED = [("GET", "/api/vehicles"), ("GET", "/api/marketplace/listings"), ("GET", "/api/forum/threads"),
          ("POST", "/api/auth/register"), ("POST", "/api/ai/chat"), ("POST", "/api/auth/demo"), ("GET", "/api/auth/me"),
          ("POST", "/api/auth/login"), ("GET", "/api/auth/google"), ("POST", "/api/marketplace/messages"),
          ("GET", "/api/business/search"), ("POST", "/api/vehicles/x/photos"), ("GET", "/api/dashboard")]


def test_api_closed_for_guest_and_user_open_routes_and_admin(soon, admin):
    u = make_user("test_p26")
    uh = u["h"]
    reqs = [(m, p, {"Origin": "https://sharago.pl"}, {}) for m, p in CLOSED] + [(m, p, uh, {}) for m, p in CLOSED]
    reqs += [("GET", "/api/vehicles", {"Cookie": "sg_admin_preview=123.abc", "Origin": "https://sharago.pl"}, {})]
    for r in _run(reqs):
        assert r.status_code == 503 and r.json() == {"detail": "coming_soon"}, (r.request.url, r.status_code)
        assert r.headers["cache-control"] == "no-store"
    cors = _run([("GET", "/api/vehicles", {"Origin": "https://sharago.pl"}, {})])[0]
    assert cors.headers.get("access-control-allow-origin") == "https://sharago.pl"
    opened = _run([("GET", "/api/health", None, {}), ("GET", "/api/legal/privacy-policy", None, {}), ("GET", "/api/legal", None, {}),
                   ("GET", "/api/cms/settings/public", None, {}), ("GET", "/api/admin/setup-status", None, {}),
                   ("POST", "/api/admin/login", None, {"json": {"email": "x@y.z", "password": "wrong-password-123"}}),
                   ("GET", "/api/sitemap.xml", None, {})])
    assert [r.status_code for r in opened[:5]] == [200, 200, 200, 200, 200]
    assert opened[5].status_code != 503
    sm = opened[6].text
    assert "/legal/privacy-policy" in sm and sm.count("<url>") == 6 and "/vehicles/" not in sm
    adm = _run([("GET", "/api/admin/users", admin, {}), ("GET", "/api/admin/dashboard", admin, {})])
    assert [r.status_code for r in adm] == [200, 200]
    live = _run([("GET", "/api/vehicles", uh, {})])  # same request in live mode
    os.environ["SITE_MODE"] = "live"
    assert _run([("GET", "/api/vehicles", uh, {})])[0].status_code == 200 and live[0].status_code == 503
    DB.profiles.delete_one({"id": u["id"]})


def _seed(u, n_photo="p"):
    vid = str(uuid.uuid4())
    DB.vehicles.insert_one({"id": vid, "user_id": u["id"], "make": "Test", "model": n_photo, "status": "active",
                            "photos": [{"url": f"https://r2.example/{n_photo}.jpg", "full_key": f"v/{vid}/{n_photo}.jpg"}]})
    DB.service_entries.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": u["id"], "service_type": "oil_change",
                                   "date": "2025-01-01", "mileage": 1000, "notes": f"note-{n_photo}"})
    DB.reminders.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": u["id"], "type": "OC",
                             "due_date": (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()})
    DB.listings.insert_one({"id": str(uuid.uuid4()), "user_id": u["id"], "vehicle_id": vid, "title": f"listing-{n_photo}", "status": "active"})
    return vid


def test_admin_export_and_delete(soon, admin, monkeypatch):
    a, b = make_user("test_p26"), make_user("test_p26")
    va, vb = _seed(a, "alpha"), _seed(b, "beta")
    deleted = []

    async def fake_delete(photo):
        deleted.append(photo.get("full_key"))
        return True
    import storage
    monkeypatch.setattr(storage, "delete_vehicle_photo", fake_delete)
    monkeypatch.setattr(storage, "delete_entity_photo", fake_delete)
    try:
        r = _run([("GET", f"/api/admin/users/{a['id']}/export", admin, {}), ("GET", "/api/admin/users", admin, {})])
        exp = r[0].json()
        text = r[0].text
        assert r[0].status_code == 200 and exp["meta"]["exported_for"]["id"] == a["id"]
        assert exp["vehicles"][0]["id"] == va and exp["service_history"] and exp["reminders"] and exp["listings"]
        assert exp["photo_links"][0]["url"].endswith("alpha.jpg")
        for bad in ("beta", b["id"], b["email"], "password_hash", "$2b$"):
            assert bad not in text, bad
        row = next(x for x in r[1].json() if x["id"] == a["id"])
        assert row["vehicle_count"] == 1 and row["listing_count"] == 1 and row["entry_count"] == 1 and row["created_at"]
        # delete needs the typed e-mail
        bad = _run([("DELETE", f"/api/admin/users/{a['id']}", admin, {"params": {"confirm_email": "nope@x.y"}})])[0]
        assert bad.status_code == 400 and DB.profiles.count_documents({"id": a["id"]}) == 1
        ok = _run([("DELETE", f"/api/admin/users/{a['id']}", admin, {"params": {"confirm_email": a["email"].upper()}})])[0]
        assert ok.status_code == 200, ok.text
        assert DB.vehicles.count_documents({"user_id": a["id"]}) == 0 and DB.service_entries.count_documents({"vehicle_id": va}) == 0
        assert DB.reminders.count_documents({"user_id": a["id"]}) == 0 and DB.profiles.count_documents({"id": a["id"], "deleted_at": None}) == 0
        assert deleted == [f"v/{va}/alpha.jpg"]  # R2: only this user's photo
        assert DB.vehicles.count_documents({"id": vb}) == 1 and DB.profiles.count_documents({"id": b["id"]}) == 1
        # admin role and demo source account are protected
        DB.profiles.update_one({"id": b["id"]}, {"$set": {"role": "admin"}})
        assert _run([("DELETE", f"/api/admin/users/{b['id']}", admin, {"params": {"confirm_email": b["email"]}})])[0].status_code == 400
        DB.profiles.update_one({"id": b["id"]}, {"$set": {"role": "user"}})
        prev = DB.app_settings.find_one({"key": "demo_source_user_ids"})
        DB.app_settings.update_one({"key": "demo_source_user_ids"}, {"$set": {"value": [b["id"]]}}, upsert=True)
        assert _run([("DELETE", f"/api/admin/users/{b['id']}", admin, {"params": {"confirm_email": b["email"]}})])[0].status_code == 400
        if prev:
            DB.app_settings.replace_one({"key": "demo_source_user_ids"}, prev)
        else:
            DB.app_settings.delete_one({"key": "demo_source_user_ids"})
        assert DB.profiles.count_documents({"id": b["id"]}) == 1
    finally:
        for u, v in ((a, va), (b, vb)):
            for c in ("service_entries", "reminders"):
                DB[c].delete_many({"vehicle_id": v})
            DB.vehicles.delete_many({"id": v})
            DB.listings.delete_many({"user_id": u["id"]})
            DB.profiles.delete_many({"id": u["id"]})


def test_reminder_sent_once_without_app_links_other_mail_off(soon, monkeypatch):
    u = make_user("test_p26")
    vid = _seed(u, "rem")
    sent = []

    async def fake_send(to, subject, html, text=None, unsubscribe_url=None, allow_in_coming_soon=False):
        from site_mode import is_coming_soon
        if is_coming_soon() and not allow_in_coming_soon:
            return False, "coming_soon"
        sent.append(html)
        return True, ""
    import email_service
    import reminder_job
    monkeypatch.setattr(email_service, "send_email", fake_send)
    try:
        async def go():
            from motor.motor_asyncio import AsyncIOMotorClient
            from tests.db_users import _env
            db = AsyncIOMotorClient(_env("MONGO_URL"))[_env("DB_NAME")]
            s1 = await reminder_job.run_reminders(db, user_id=u["id"], lock=False)
            s2 = await reminder_job.run_reminders(db, user_id=u["id"], lock=False)
            other = await email_service.send_template(u["email"], "welcome", "pl", user_name="x")
            return s1, s2, other
        s1, s2, other = LOOP.run_until_complete(go())
        assert s1["emails_sent"] == 1 and s2["emails_sent"] == 0 and len(sent) == 1
        html = sent[0]
        assert "Serwis jest wyłączony. Przypomnienia działają do czasu usunięcia kont" in html
        assert "/garage" not in html and "Zobacz w Sharago" not in html
        hrefs = [h.split('"')[0] for h in html.split('href="')[1:]]
        assert all(h.startswith(("mailto:", "https://sharago.pl/legal/", "https://sharago.com/legal/")) or "/api/reminders/unsubscribe" in h
                   for h in hrefs), hrefs
        assert other == (False, "coming_soon")
    finally:
        DB.reminder_sends.delete_many({"user_id": u["id"]})
        for c in ("service_entries", "reminders"):
            DB[c].delete_many({"vehicle_id": vid})
        DB.vehicles.delete_many({"id": vid})
        DB.listings.delete_many({"user_id": u["id"]})
        DB.profiles.delete_many({"id": u["id"]})


def test_frontend_middleware_coming_soon():
    env = {**os.environ, "SITE_MODE": "coming_soon", "ADMIN_PREVIEW_KEY": KEY, "REACT_APP_BACKEND_URL": "http://127.0.0.1:8001"}
    out = subprocess.run(["node", "tests/coming_soon_harness.mjs", KEY], cwd=FRONTEND, env=env, capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    d = json.loads(out.stdout)
    for host, lang, title in (("https://sharago.pl", "pl", "Sharago już wkrótce"), ("https://sharago.com", "en", "Sharago is coming soon")):
        home = d[host + "/"]
        assert home["status"] == 200 and f'<html lang="{lang}">' in home["body"] and f"<h1>{title}</h1>" in home["body"]
        assert home["set_cookie"] is None and "<script" not in home["body"]
        assert not [u for u in home["urls"] if u.startswith("http") and not u.startswith(host) and not u.startswith("mailto")]
        assert 'og:title' in home["body"] and "kontakt@sharago.com" in home["body"]
    redirects = [k for k, v in d.items() if v.get("kind") == "redirect"]
    assert len(redirects) == 10 and all(d[k]["status"] == 302 and d[k]["location"] == "/" and not d[k]["set_cookie"] for k in redirects)
    for k in ("legal_pl", "legal_en"):
        assert d[k]["status"] == 200 and 'name="sharago-site-mode" content="coming_soon"' in d[k]["body"]
    assert "<url>" in d["sitemap"]["body"] and d["sitemap"]["body"].count("<url>") == 6
    assert d["no_key"]["set_cookie"] is None and d["bad_key"]["set_cookie"] is None
    good = d["good_key"]
    assert good["status"] == 302 and good["location"] == "/" and KEY not in (good["set_cookie"] or "")
    assert all(f in good["set_cookie"] for f in ("HttpOnly", "Secure", "SameSite=Lax", "Max-Age=43200"))
    assert d["with_cookie_garage"]["status"] == 200 and "sharago-site-mode" not in d["with_cookie_garage"]["body"]
    assert d["fake_cookie_garage"]["status"] == 302
    assert d["live_home"]["status"] == 200 and "coming-soon" not in d["live_home"]["body"]
