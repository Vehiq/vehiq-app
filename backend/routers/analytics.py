"""Analytics router — user-facing stats."""
from fastapi import APIRouter, Depends
from db_helper import get_db
from auth_utils import get_current_user
from units import sum_by_currency, merge_totals, clean_currency, user_units, primary_currency

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/me")
async def my_stats(user=Depends(get_current_user)):
    """Lifetime stats for the user across all vehicles.
    total_km = sum over vehicles of (end_odometer - purchase_odometer), where
        end = mileage_at_sale (archived) or mileage_current (active, or latest mileage_log entry).
    """
    db = get_db()
    vehicles = await db.vehicles.find({"user_id": user["id"]}, {"_id": 0}).to_list(500)
    total_km = 0
    spent_by_cur: dict = {}
    best = None
    worst = None
    for v in vehicles:
        services = await db.service_entries.find({"vehicle_id": v["id"]}, {"_id": 0}).to_list(2000)
        by_cur = sum_by_currency(services, "cost")
        spent_by_cur = merge_totals(spent_by_cur, by_cur)
        sale_cur = clean_currency(v.get("sale_price_currency"))
        cost = by_cur.get(sale_cur, 0.0)
        purchase_price = float(v.get("purchase_price") or 0)
        sale_price = float(v.get("sale_price") or 0)
        same = clean_currency(v.get("purchase_price_currency")) == sale_cur
        net = (sale_price - purchase_price - cost) if (sale_price and same) else None
        if net is not None:
            if best is None or net > best["net"]:
                best = {"vehicle": v, "net": net, "currency": sale_cur}
            if worst is None or net < worst["net"]:
                worst = {"vehicle": v, "net": net, "currency": sale_cur}
        # Paczka 24A 3b: km driven = max − min odometer of the history entries since the purchase (stored in km).
        since = str(v.get("purchase_date") or "")[:10]
        odo = [int(e["mileage"]) for e in services
               if e.get("mileage") is not None and (not since or str(e.get("date") or "")[:10] >= since)]
        if len(odo) >= 2:
            total_km += max(odo) - min(odo)
    return {
        "total_vehicles": len(vehicles),
        "active_vehicles": len([v for v in vehicles if v.get("status") == "active"]),
        "archived_vehicles": len([v for v in vehicles if v.get("status") == "archived"]),
        "total_km": total_km or None,  # None → the garage hides the tile instead of showing 0
        "total_spent": spent_by_cur.get(primary_currency(spent_by_cur, user_units(user)["currency"]), 0.0),
        "total_spent_by_currency": spent_by_cur,
        "best_investment": best,
        "worst_investment": worst,
    }
