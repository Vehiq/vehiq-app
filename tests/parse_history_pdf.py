# B5: parse history PDF (pages, numbering, Polish glyphs, logo image, columns, no amounts)
import sys, re
from pypdf import PdfReader

path = sys.argv[1]
r = PdfReader(path)
n = len(r.pages)
print("pages", n)
txt = "\n".join(p.extract_text() or "" for p in r.pages)
for kw in ["Strona 1 z", "Strona 2 z", "Page 1 of", "Page 2 of", "Wygenerowano", "Generated", "Historia pojazdu", "HISTORIA POJAZDU",
           "VEHICLE HISTORY", "Data", "Przebieg", "Typ", "Opis", "Date", "Mileage", "Type", "Description", "zażółć gęślą jaźń", "łożysk"]:
    print(f"{kw!r}: {kw in txt}")
for cur in ["zł", "PLN", "£", "€", "EUR", "GBP"]:
    print(f"currency {cur!r}: {cur in txt}", [m.start() for m in re.finditer(re.escape(cur), txt)][:5])
def imgs(page):
    res = page.get("/Resources") or {}
    xo = res.get("/XObject") or {}
    return [k for k, v in xo.items() if v.get_object().get("/Subtype") == "/Image"]
print("page1 images", imgs(r.pages[0]))
print("fonts p1", list(((r.pages[0].get("/Resources") or {}).get("/Font") or {}).values())[:3])
print("----- TEXT p1 (first 1500) -----")
print((r.pages[0].extract_text() or "")[:1500])
print("----- TEXT last page tail -----")
print((r.pages[-1].extract_text() or "")[-600:])
