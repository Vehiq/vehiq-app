"""Paczka 17A part B — purchase total in the owner P&L, generations catalogue, migration dry-run."""
import os
import subprocess
import sys

import requests

import pytest

from tests.db_users import DB, make_user, reset_rate
from tests.test_paczka18 import API

BACKEND = os.path.join(os.path.dirname(__file__), "..")


@pytest.fixture(autouse=True)
def _limits():
    reset_rate("listing", "mp_guest", "message")


def test_purchase_total_owner_only():
    u = make_user("test_p17b")
    v = requests.post(f"{API}/vehicles", headers=u["h"], timeout=15, json={
        "make": "Audi", "model": "A4", "year": 2006, "visibility": "public", "purchase_price": 30000,
        "purchase_price_currency": "PLN", "purchase_date": "2024-01-10"}).json()
    try:
        for st, cost, cur in (("excise", 3000, "PLN"), ("transport", 500, "EUR"), ("oil_change", 200, "PLN")):
            r = requests.post(f"{API}/vehicles/{v['id']}/service", headers=u["h"], timeout=15,
                              json={"service_type": st, "cost": cost, "currency": cur, "date": "2024-02-01", "mileage": 150000})
            assert r.status_code in (200, 201), r.text
        pl = requests.get(f"{API}/vehicles/{v['id']}/pl", headers=u["h"], timeout=15).json()
        assert pl["currency"] == "PLN" and pl["total_cost"] == 33200
        cats = {b["key"]: b["amount"] for b in pl["breakdown"]}
        assert cats["purchase"] == 30000 and cats["purchase_formalities"] == 3000 and cats["service_repairs"] == 200
        assert pl["totals_by_currency"] == {"PLN": 33200, "EUR": 500}
        assert sorted((i["type"], i["cost"], i["currency"]) for i in pl["purchase_items"]) == [("excise", 3000, "PLN"), ("transport", 500, "EUR")]
        # never for others
        other = make_user("test_p17b")
        assert requests.get(f"{API}/vehicles/{v['id']}/pl", headers=other["h"], timeout=15).status_code == 404
        pub = requests.get(f"{API}/vehicles/public/by-slug/{v['slug']}", timeout=15)
        assert "purchase_items" not in pub.text and "30000" not in pub.text
    finally:
        requests.delete(f"{API}/vehicles/{v['id']}", headers=u["h"], timeout=15)


def _part(u, fits, title):
    r = requests.post(f"{API}/marketplace/listings", headers=u["h"], timeout=15, json={
        "type": "part", "title": title, "price": 100, "location": "Kraków", "country": "PL",
        "part": {"part_category": "brakes", "name": "klocki", "part_condition": "new", "fits": fits}})
    assert r.status_code in (200, 201), r.text
    return r.json()


def test_generations_tree_and_filters():
    gens = requests.get(f"{API}/marketplace/generations", params={"make": "Audi", "model": "A4"}, timeout=15).json()["items"]
    assert [g["code"] for g in gens][:5] == ["B5", "B6", "B7", "B8", "B9"] and gens[2]["label"] == "B7 (2004–2008)"
    assert [g["code"] for g in requests.get(f"{API}/marketplace/generations", params={"make": "audi", "model": "a4", "year": 2006}, timeout=15).json()["items"]] == ["B7"]
    assert requests.get(f"{API}/marketplace/generations", params={"make": "Audi", "model": "Quattro Sport"}, timeout=15).json()["items"] == []
    u = make_user("test_p17b")
    model = "A4"
    a = _part(u, [{"make": "Audi", "model": model, "year_from": 2005, "year_to": 2007, "generations": ["B7"]}], "TEST_p17b a")
    b = _part(u, [{"make": "Audi", "model": model, "year_from": 2004, "year_to": 2008, "generations": ["B7"]}], "TEST_p17b b")
    c = _part(u, [{"make": "Audi", "model": model, "generations": ["B6", "B7"], "year_from": 1990}], "TEST_p17b c")
    d = _part(u, [{"make": "Audi", "model": "Quattro Sport", "year_from": 1984, "year_to": 1987}], "TEST_p17b d")
    ids = [x["id"] for x in (a, b, c, d)]
    try:
        # years fill from the generations and may only narrow inside them
        assert c["part"]["fits"][0]["year_from"] == 2000 and c["part"]["fits"][0]["year_to"] == 2008
        assert a["part"]["fits"][0]["year_from"] == 2005
        tree = requests.get(f"{API}/marketplace/parts/tree", params={"make": "Audi", "model": model, "country": "PL"}, timeout=15).json()
        assert tree["level"] == "generation"
        opt = {o["key"]: o for o in tree["options"]}
        assert {a["id"], b["id"], c["id"]} and opt["B7"]["label"] == "B7 (2004–2008)" and opt["B7"]["count"] >= 3
        assert opt["B6"]["count"] >= 1 and not any(k.startswith("20") for k in opt)  # no raw year-range branches
        leaf = lambda g: requests.get(f"{API}/marketplace/parts/tree", params={"make": "Audi", "model": model, "generation": g, "category": "brakes", "country": "PL"}, timeout=15).json()["listing_ids"]
        assert {a["id"], b["id"], c["id"]} <= set(leaf("B7")) and c["id"] in leaf("B6") and a["id"] not in leaf("B6")
        t2 = requests.get(f"{API}/marketplace/parts/tree", params={"make": "Audi", "model": "Quattro Sport", "country": "PL"}, timeout=15).json()
        assert [o["key"] for o in t2["options"]] == ["all"]
        # filters: generation + typed year
        lst = lambda **p: {i["id"] for i in requests.get(f"{API}/marketplace/listings", params={"type": "part", "country": "PL", "limit": 20, **p}, timeout=15).json()["items"]}
        assert c["id"] in lst(generation="B6") and a["id"] not in lst(generation="B6")
        assert {a["id"], b["id"], c["id"]} <= lst(fit_year=2006) and d["id"] not in lst(fit_year=2006)
    finally:
        DB.listings.delete_many({"id": {"$in": ids}})


def test_admin_generation_override_and_migration_dry_run():
    u = make_user("test_p17b")
    legacy = _part(u, [{"make": "Volkswagen", "model": "Golf", "year_from": 1999, "year_to": 2002}], "TEST_p17b legacy")
    DB.listings.update_one({"id": legacy["id"]}, {"$unset": {"part.fits.0.generations": ""}})
    try:
        out = subprocess.run([sys.executable, "scripts/migrate_paczka17a.py"], cwd=BACKEND, capture_output=True, text=True, timeout=60)
        assert out.returncode == 0, out.stderr
        assert f"part {legacy['id']} fit#0 Volkswagen Golf 1999–2002 → Golf IV" in out.stdout and "DRY-RUN" in out.stdout
        assert not DB.listings.find_one({"id": legacy["id"]})["part"]["fits"][0].get("generations")  # dry-run wrote nothing
        assert requests.post(f"{API}/marketplace/admin/generations", headers=u["h"], timeout=15,
                             json={"make": "Audi", "model": "A4", "code": "B10", "year_from": 2030}).status_code in (401, 403)
    finally:
        DB.listings.delete_one({"id": legacy["id"]})
