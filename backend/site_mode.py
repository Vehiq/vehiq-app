"""Paczka 26: SITE_MODE = "live" (default) | "coming_soon". In coming_soon the API answers 503 {"detail":"coming_soon"}
except health, public legal content (+ its public config), admin login (with 2FA), reminder jobs/unsubscribe and any
request carrying a valid admin token (checked against db.admin_account, never by a parameter)."""
import os
import re

from starlette.responses import JSONResponse

LEGAL_SLUGS = ("terms-of-service", "privacy-policy", "cookie-policy", "marketplace-terms", "contact")
_OPEN = [
    ("GET", re.compile(r"^/api/health(/ready)?$")),
    ("HEAD", re.compile(r"^/api/health(/ready)?$")),
    ("GET", re.compile(r"^/health$")),
    ("GET", re.compile(r"^/api/legal(/[a-z0-9-]+)?$")),
    ("GET", re.compile(r"^/api/cms/settings/public$")),
    ("GET", re.compile(r"^/api/sitemap\.xml$")),
    ("GET", re.compile(r"^/api/admin/setup-status$")),
    ("POST", re.compile(r"^/api/admin/(login|setup|forgot-password|reset-password)$")),
    ("POST", re.compile(r"^/api/reminders/internal/run$")),  # secret-protected scheduler hook — reminders keep working
    ("GET", re.compile(r"^/api/reminders/unsubscribe$")),
]


def site_mode() -> str:
    return "coming_soon" if (os.environ.get("SITE_MODE") or "live").strip().lower() == "coming_soon" else "live"


def is_coming_soon() -> bool:
    return site_mode() == "coming_soon"


def is_open_route(method: str, path: str) -> bool:
    return any(m == method and rx.match(path) for m, rx in _OPEN)


async def is_admin_request(headers) -> bool:
    auth = headers.get("authorization") or ""
    if not auth.startswith("Bearer "):
        return False
    try:
        from auth_utils import get_admin
        await get_admin(auth)
        return True
    except Exception:
        return False


def coming_soon_sitemap(site: str) -> str:
    base = "https://sharago.com" if site == "en" else "https://sharago.pl"
    urls = ["/"] + [f"/legal/{s}" for s in LEGAL_SLUGS]
    body = "".join(f"<url><loc>{base}{u}</loc></url>" for u in urls)
    return f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>'


class ComingSoonMiddleware:
    """Pure ASGI; added inside CORS so the 503 still carries CORS headers."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not is_coming_soon():
            return await self.app(scope, receive, send)
        method, path = scope["method"], scope["path"]
        if method == "OPTIONS" or not (path.startswith("/api/") or path == "/health") or is_open_route(method, path):
            return await self.app(scope, receive, send)
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers") or []}
        if await is_admin_request(headers):
            return await self.app(scope, receive, send)
        resp = JSONResponse({"detail": "coming_soon"}, status_code=503, headers={"Cache-Control": "no-store", "Retry-After": "86400"})
        return await resp(scope, receive, send)
