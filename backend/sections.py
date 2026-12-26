"""Paczka 21 A4: admin switches for hidden sections (default OFF). Code stays; when off the section is not public."""
from fastapi import HTTPException

from db_helper import get_db

SECTIONS = {"rentals": "section_rentals_enabled", "swaps": "section_swaps_enabled",
            "services": "section_services_enabled", "events": "section_events_enabled"}
LISTING_TYPE = {"rentals": "rental", "swaps": "swap", "services": "service"}


async def enabled_sections(db=None) -> dict:
    db = db if db is not None else get_db()
    docs = await db.app_settings.find({"key": {"$in": list(SECTIONS.values())}}, {"_id": 0}).to_list(10)
    on = {d["key"] for d in docs if str(d.get("value")).lower() == "true"}
    return {name: key in on for name, key in SECTIONS.items()}


async def hidden_listing_types(db=None) -> list:
    s = await enabled_sections(db)
    return [t for name, t in LISTING_TYPE.items() if not s[name]]


def section_on(name: str):
    async def dep():
        if not (await enabled_sections())[name]:
            raise HTTPException(status_code=404, detail="section_disabled")
    return dep
