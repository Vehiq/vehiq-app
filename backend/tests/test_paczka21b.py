"""Paczka 21B — demo garage from db.demo_template; template copy never leaks private data or touches the source."""
import asyncio
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from motor.motor_asyncio import AsyncIOMotorClient

import storage as storage_mod
from tests.db_users import DB, make_user
from tests.test_paczka18 import API

PUB = "https://r2.test"


class FakeClient:
    def __init__(self):
        self.deleted, self.copied = [], []

    def delete_object(self, Bucket, Key):
        self.deleted.append(Key)

    def copy_object(self, Bucket, Key, CopySource, **kw):
        self.copied.append((CopySource["Key"], Key))


def fake_storage():
    s = storage_mod.R2Storage.__new__(storage_mod.R2Storage)
    s.client, s.bucket, s.public_url = FakeClient(), "b", PUB
    return s


def run(coro_fn):
    async def go():
        db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
        import db_helper
        db_helper.set_db(db)
        return await coro_fn(db)
    return asyncio.run(go())


@pytest.fixture
def saved_template():
    old = DB.demo_template.find_one({"id": "default"})
    DB.demo_template.delete_many({"id": "default"})
    yield
    DB.demo_template.delete_many({"id": "default"})
    if old:
        DB.demo_template.insert_one(old)


def _demo(lang):
    r = requests.post(f"{API}/auth/demo", headers={"x-ui-lang": lang}, timeout=20)
    assert r.status_code == 200, r.text
    d = r.json()
    return d, {"Authorization": f"Bearer {d['token']}"}


def _source():
    owner = make_user("test_p21b")
    vid = str(uuid.uuid4())
    DB.vehicles.insert_one({
        "id": vid, "user_id": owner["id"], "make": "Audi", "model": "RS4", "generation": "B7", "year": 2007, "engine": "4.2 V8",
        "odometer_unit": "mile", "mileage_current": 98000, "vin": "WUAZZZ8E07N900001", "plate": "KR 12345",
        "project_notes": "PRIVATE NOTE", "purchase_price": 60000, "purchase_price_currency": "PLN", "purchase_date": "2022-03-01",
        "share_token": "tok-secret", "visibility": "public", "public": True, "status": "active", "slug": f"audi-rs4-{vid[:6]}",
        "photos": [{"id": "p1", "url": f"{PUB}/vehicles/{vid}/p1_full.webp", "thumb_url": f"{PUB}/vehicles/{vid}/p1_thumb.webp",
                    "full_key": f"vehicles/{vid}/p1_full.webp", "thumb_key": f"vehicles/{vid}/p1_thumb.webp"}],
        "created_at": datetime.now(timezone.utc).isoformat()})
    for i, st in enumerate(("oil_change", "brake_pads")):
        DB.service_entries.insert_one({"id": str(uuid.uuid4()), "vehicle_id": vid, "user_id": owner["id"], "service_type": st, "type": st,
                                       "date": f"2025-0{i + 1}-10", "mileage": 90000 + i, "title": f"T{i}", "notes": f"opis {i}",
                                       "cost": 500.0, "currency": "PLN", "workshop": "Serwis X",
                                       **({"business_id": "b1", "business_name": "Serwis X", "business_verified": True} if i else {})})
    for typ in ("OC", "przeglad"):
        DB.reminders.insert_one({"id": str(uuid.uuid4()), "user_id": owner["id"], "vehicle_id": vid, "type": typ, "due_date": "2027-08-01"})
    return owner, vid


def _cleanup_source(vid):
    DB.vehicles.delete_many({"id": vid})
    DB.service_entries.delete_many({"vehicle_id": vid})
    DB.reminders.delete_many({"vehicle_id": vid})


def test_empty_template_gives_empty_garage(saved_template):
    for lang in ("pl", "en"):
        d, h = _demo(lang)
        assert d["user"]["name"] == "Demo" and d["seeded"]["vehicles"] == 0
        vs = requests.get(f"{API}/vehicles", headers=h, timeout=15).json()
        assert (vs.get("items", vs) if isinstance(vs, dict) else vs) == []
        dash = requests.get(f"{API}/dashboard", headers=h, timeout=15).json()
        assert not [a for a in dash["activity"] if "Golf" in str(a)]


def test_template_copy_is_sanitised_and_source_untouched(saved_template):
    from scripts.build_demo_template import build
    owner, vid = _source()
    st = fake_storage()
    try:
        dry = run(lambda db: build(db, [vid], apply=False, with_costs=False, storage=st, log=lambda *_: None))
        assert st.client.copied == [] and DB.demo_template.count_documents({}) == 0 and dry["vehicles"][0]["entries"]
        run(lambda db: build(db, [vid], apply=True, with_costs=False, storage=st, log=lambda *_: None))
        assert len(st.client.copied) == 2 and all(dst.startswith("demo-template/") for _, dst in st.client.copied)
        run(lambda db: build(db, [vid], apply=True, with_costs=False, storage=st, log=lambda *_: None))  # idempotent replace
        assert DB.demo_template.count_documents({}) == 1
        tpl = str(DB.demo_template.find_one({"id": "default"}))
        for secret in ("WUAZZZ", "KR 12345", "PRIVATE NOTE", "tok-secret", owner["id"], owner["email"], "60000", "500.0"):
            assert secret not in tpl, secret

        d, h = _demo("en")
        assert d["seeded"]["vehicles"] == 1
        demo_vid = requests.get(f"{API}/vehicles", headers=h, timeout=15).json()
        demo_vid = (demo_vid.get("items", demo_vid) if isinstance(demo_vid, dict) else demo_vid)[0]["id"]
        v = requests.get(f"{API}/vehicles/{demo_vid}", headers=h, timeout=15).json()
        v = v.get("vehicle", v)
        assert (v["make"], v["model"], v["generation"], v["odometer_unit"], v["mileage_current"]) == ("Audi", "RS4", "B7", "mile", 98000)
        assert not v.get("vin") and not v.get("plate") and not v.get("project_notes") and not v.get("purchase_price") and not v.get("public")
        assert all("demo-template/" in p["url"] for p in v["photos"])
        ents = list(DB.service_entries.find({"vehicle_id": demo_vid}))
        assert len(ents) == 2 and all(e.get("cost") is None for e in ents) and {e["notes"] for e in ents} == {"opis 0", "opis 1"}
        assert sum(1 for e in ents if e.get("business_name") == "Serwis X") == 1
        today = datetime.now(timezone.utc).date()
        due = {r["type"]: (datetime.fromisoformat(r["due_date"]).date() - today).days for r in DB.reminders.find({"vehicle_id": demo_vid})}
        assert due == {}  # Paczka 24A: OC / przegląd never in the EN demo (PL-only due dates)

        # edit + delete in the demo touch only the copy
        assert requests.put(f"{API}/vehicles/{demo_vid}", headers=h, json={"mileage_current": 1}, timeout=15).status_code == 200
        assert requests.delete(f"{API}/vehicles/{demo_vid}", headers=h, timeout=15).status_code in (200, 204)
        src = DB.vehicles.find_one({"id": vid})
        assert src["mileage_current"] == 98000 and not src.get("deleted_at") and len(src["photos"]) == 1
        assert DB.service_entries.count_documents({"vehicle_id": vid}) == 2 and DB.reminders.count_documents({"vehicle_id": vid}) == 2

        # with --with-costs amounts come along
        run(lambda db: build(db, [vid], apply=True, with_costs=True, storage=st, log=lambda *_: None))
        tv = DB.demo_template.find_one({"id": "default"})["vehicles"][0]
        assert tv["purchase_price"] == 60000 and tv["entries"][0]["cost"] == 500.0
    finally:
        _cleanup_source(vid)


def test_template_photos_cannot_be_deleted_by_demo():
    st = fake_storage()
    assert st.delete(f"{PUB}/demo-template/x/p1_full.webp") and st.delete("demo-template/x/p1_thumb.webp")
    assert st.client.deleted == []
    st.delete("vehicles/v1/p_full.webp")
    assert st.client.deleted == ["vehicles/v1/p_full.webp"]
    st.delete("demo-template/old.webp", allow_template=True)
    assert st.client.deleted[-1] == "demo-template/old.webp"


def test_demo_ttl_cleanup_keeps_template_and_source_photos(saved_template, monkeypatch):
    from scripts.build_demo_template import build
    owner, vid = _source()
    st = fake_storage()

    async def _gs():
        return st
    monkeypatch.setattr(storage_mod, "get_storage", _gs)
    try:
        run(lambda db: build(db, [vid], apply=True, with_costs=False, storage=st, log=lambda *_: None))
        d, _ = _demo("pl")
        old = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        DB.profiles.update_one({"id": d["user"]["id"]}, {"$set": {"created_at": old}})
        from routers.demo import _cleanup_expired_demos
        assert run(_cleanup_expired_demos) >= 1
        assert DB.profiles.count_documents({"id": d["user"]["id"]}) == 0 and DB.vehicles.count_documents({"user_id": d["user"]["id"]}) == 0
        assert not [k for k in st.client.deleted if k.startswith(("demo-template/", f"vehicles/{vid}"))]
        assert DB.vehicles.count_documents({"id": vid}) == 1
    finally:
        _cleanup_source(vid)
