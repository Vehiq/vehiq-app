# Paczka 21B UI check: footer without provider line (PL/EN, 360/1920), hero without images, demo with empty template.
import asyncio, os, sys
from playwright.async_api import async_playwright

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
SHOTS = "/app/tests/shots21b"
os.makedirs(SHOTS, exist_ok=True)
MODE = sys.argv[1] if len(sys.argv) > 1 else "footer"


async def footer_check(page, label):
    f = page.locator('[data-testid=footer]')
    await f.scroll_into_view_if_needed()
    txt = await f.inner_text()
    prov = await page.locator('[data-testid=footer-provider]').count()
    bad = [w for w in ("Usługodawca", "Service provider", "NIP", "Zdybicki", "Piksel") if w in txt]
    print(f"[{label}] footer-provider count={prov} forbidden words={bad}")
    print(f"[{label}] footer text: {txt!r}")
    box = await page.evaluate("""()=>{const l=document.querySelector('[data-testid=footer-logo]').firstElementChild.getBoundingClientRect();
      const t=document.querySelector('[data-testid=footer-tagline]').getBoundingClientRect();
      const ov=!(t.left>=l.right||t.right<=l.left||t.top>=l.bottom||t.bottom<=l.top);
      return {logo:[l.left,l.top,l.right,l.bottom].map(Math.round),tag:[t.left,t.top,t.right,t.bottom].map(Math.round),overlap:ov,sw:document.documentElement.scrollWidth,vw:innerWidth}}""")
    print(f"[{label}] logo/tagline boxes: {box}")


async def footer(b):
    for w, h in ((1920, 1080), (360, 800)):
        ctx = await b.new_context(viewport={"width": w, "height": h})
        page = await ctx.new_page()
        reqs = []
        page.on("request", lambda r: reqs.append(r.url) if "landing-app" in r.url else None)
        await page.goto(BASE + "/", wait_until="networkidle")
        await page.wait_for_selector('[data-testid=landing-hero-h1]', timeout=20000)
        for lang in ("PL", "EN"):
            if lang == "EN":
                await page.click('[data-testid=landing-lang-toggle]')
                await page.wait_for_timeout(1200)
            await page.evaluate("scrollTo(0,0)")
            print(f"== {lang} {w}px landing")
            print(" H1:", repr(await page.inner_text('[data-testid=landing-hero-h1]')))
            sub = await page.evaluate("()=>{const h=document.querySelector('[data-testid=landing-hero-h1]');const p=h.nextElementSibling;return p?p.innerText:null}")
            print(" subtitle:", repr(sub))
            print(" CTA register:", repr(await page.inner_text('[data-testid=landing-cta-register]')), "| CTA demo:", repr(await page.inner_text('[data-testid=landing-cta-demo]')))
            print(" note:", repr(await page.inner_text('[data-testid=landing-cta-note]')))
            print(" landing-app-shot count:", await page.locator('[data-testid=landing-app-shot]').count())
            imgs = await page.evaluate("()=>{const s=document.querySelector('[data-testid=landing-hero-h1]').closest('section');return s?Array.from(s.querySelectorAll('img')).map(i=>i.src):'no-section'}")
            print(" hero <img>:", imgs)
            await page.screenshot(path=f"{SHOTS}/hero_{lang}_{w}.jpg", quality=40)
            await footer_check(page, f"{lang} {w} landing")
            await page.screenshot(path=f"{SHOTS}/footer_{lang}_{w}.jpg", quality=40)
            ids = await page.evaluate("()=>Array.from(document.querySelectorAll('[data-testid=footer] nav > *')).map(e=>e.dataset.testid+'='+e.innerText)")
            print(" footer links:", ids)
        print(" landing-app-* requests:", reqs)
        await ctx.close()
    # contact page
    ctx = await b.new_context(viewport={"width": 1920, "height": 1080})
    page = await ctx.new_page()
    await page.goto(BASE + "/legal/contact", wait_until="networkidle")
    await page.wait_for_timeout(2000)
    body = await page.inner_text("body")
    print("== /legal/contact has Zdybicki:", "Zdybicki" in body, "NIP:", "NIP" in body, "Piksel:", "Piksel" in body)
    i = body.find("NIP")
    print(" snippet:", repr(body[max(0, i - 300):i + 100]))
    await footer_check(page, "contact page footer")
    await ctx.close()


async def demo(b, lang, w):
    ctx = await b.new_context(viewport={"width": w, "height": 1080 if w > 400 else 800})
    page = await ctx.new_page()
    errs, resp = [], []
    page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    page.on("response", lambda r: resp.append(f"{r.status} {r.url}") if "/api/auth/demo" in r.url or r.status >= 400 and "/api/" in r.url else None)
    await page.goto(BASE + "/", wait_until="networkidle")
    await page.wait_for_selector('[data-testid=landing-cta-demo]', timeout=20000)
    if lang == "EN":
        await page.click('[data-testid=landing-lang-toggle]')
        await page.wait_for_timeout(1200)
    print(f"== DEMO {lang} {w}px: button text {await page.inner_text('[data-testid=landing-cta-demo]')!r}")
    await page.click('[data-testid=landing-cta-demo]')
    await page.wait_for_url("**/garage**", timeout=30000)
    await page.wait_for_selector('[data-testid=dashboard-page]', timeout=20000)
    await page.wait_for_timeout(3500)
    print(" url:", page.url)
    toasts = await page.evaluate("()=>Array.from(document.querySelectorAll('[data-sonner-toast], [role=status], .toast, [class*=\"error\"]')).map(e=>e.innerText).filter(Boolean)")
    print(" toasts/errors:", toasts)
    h = await page.evaluate("()=>{const p=document.querySelector('[data-testid=dashboard-page] h1');return p?p.innerText+' || '+(p.nextElementSibling?p.nextElementSibling.innerText:''):null}")
    print(" H1/greeting:", repr(h))
    body = await page.inner_text('[data-testid=dashboard-page]')
    print(" has Golf:", "Golf" in body, "Volkswagen:", "Volkswagen" in body, "Warsztat Demo:", "Warsztat Demo" in body)
    print(" empty-add count:", await page.locator('[data-testid=garage-empty-add]').count(),
          "text:", repr(await page.inner_text('[data-testid=garage-empty-add]')) if await page.locator('[data-testid=garage-empty-add]').count() else None,
          "| grid cards:", await page.locator('[data-testid^=vehicle-card-]').count())
    if await page.locator('[data-testid=activity-feed]').count():
        print(" activity feed:", repr(await page.inner_text('[data-testid=activity-feed]')))
    else:
        print(" activity feed: not rendered")
    print(" dashboard text:", repr(body[:900]))
    await page.screenshot(path=f"{SHOTS}/demo_{lang}_{w}_first.jpg", quality=40)
    await footer_check(page, f"{lang} {w} /garage")
    await page.reload(wait_until="networkidle")
    await page.wait_for_selector('[data-testid=dashboard-page]', timeout=20000)
    await page.wait_for_timeout(2500)
    h = await page.evaluate("()=>{const p=document.querySelector('[data-testid=dashboard-page] h1');return p?p.innerText+' || '+(p.nextElementSibling?p.nextElementSibling.innerText:''):null}")
    print(" after reload greeting:", repr(h))
    await page.screenshot(path=f"{SHOTS}/demo_{lang}_{w}_reload.jpg", quality=40)
    await page.goto(BASE + "/marketplace", wait_until="networkidle")
    await page.wait_for_timeout(2000)
    fc = page.locator('[data-testid=footer]')
    print(" marketplace url:", page.url, "footer count:", await fc.count(), "visible:", await fc.first.is_visible() if await fc.count() else None)
    await page.screenshot(path=f"{SHOTS}/demo_{lang}_{w}_marketplace.jpg", quality=40)
    if await fc.count():
        await footer_check(page, f"{lang} {w} /marketplace (logged demo)")
    print(" api responses:", resp)
    print(" console errors:", errs[:8])
    await ctx.close()


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        try:
            if MODE == "footer":
                await footer(b)
            else:
                lang, w = MODE.split("_")
                await demo(b, lang, int(w))
        except Exception as e:
            print("ERROR:", repr(e))
        await b.close()

asyncio.run(main())
