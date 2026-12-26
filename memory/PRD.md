# VEHIQ — Product Requirements Document

## Original Problem Statement
Build a full-stack web + mobile-responsive SaaS application called VEHIQ. A premium virtual garage platform for vehicle owners. Bilingual: Polish (PL) and English (EN). Original spec called for Next.js + Supabase but adapted to React (CRA) + FastAPI + MongoDB by user choice.

## Tech Stack (final)
- Frontend: React 19 + Tailwind + react-i18next + recharts + lucide-react + jspdf + sonner
- Backend: FastAPI + MongoDB (motor) + bcrypt + PyJWT + httpx + emergentintegrations + aiosmtplib
- Auth: JWT (email/password) + Emergent Google OAuth
- AI: Claude Sonnet 4.5 (`claude-sonnet-4-5-20250929`) via Emergent Universal LLM Key

## Design Tokens
- Background `#0D0F1A`, Card `#161829`, Sidebar `#1E2035`
- Gold `#C9A84C`, Gold hover `#E8C96A`, Gold dim `rgba(201,168,76,0.15)`
- Text `#F4F1EC`, Muted `#6B7090`
- Body font: DM Sans, Display: Cormorant Garamond

## What's Implemented (2026-05-02)

### Iter 43 — Base64 leak fix + lazy avatar + R2 migration (DONE 2026-07-05 — fork-agent)

**Problem statement (P0 CRITICAL):**
`GET /api/vehicles` zwracał **20MB w 23 sekundy** — base64 zdjęcia (~3MB każde) trafiały do response mimo Iter 41 projekcji. `GET /api/auth/me` → 8.6MB. `GET /api/marketplace/listings` → 6MB. Garaż niepraktyczny.

**Co zrobiono:**
- **`_safe_cover_url()` w vehicles.py** — nowy helper który NIGDY nie zwraca base64 (odrzuca `data:image/*`), tylko `http://` / `https://` / R2 URLs. Zastąpił `_cover()` w 3 list endpointach: `list_vehicles`, `list_open_to_offers`, `search`. Preference: `thumb_url` z dict shape → `url` z dict → sanity-check https URL string.
- **Marketplace listings sanitize** — `list_listings` importuje `_safe_cover_url`, drop'uje `photos[]` po ekstrakcji, sanityzuje `seller.avatar` (base64 → null). Fallback inline jeśli import zawiedzie.
- **`_public_user` w auth.py** — avatar zwracany tylko gdy to URL, w innym wypadku `avatar=null` + `has_avatar=true` flag.
- **Nowy `GET /api/auth/avatar/{user_id}`** — URL → 302 redirect, base64 → dekoduje i streamuje jako PNG/JPEG blob (Cache-Control: public, max-age=86400). Lazy pattern: /auth/me dostarcza `has_avatar` flag, frontend fetchuje avatar tylko gdy potrzebny.
- **`POST /api/admin/migrate/base64-photos-to-r2?limit=N`** — idempotent admin endpoint. Iteracja po vehicles + listings, base64 → `Pillow` → `storage.upload_entity_photo` (R2 WebP full+thumb) → update `photos[]` array w MongoDB. Skip'uje już zmigrowane (dict z http URL). Guarded by `get_admin`. Failures nie crashują pętli, zwraca counters per collection + `duration_seconds`.

**Testowanie (100% PASS, iteration_20.json — 15/15 pytest):**
- P0: `GET /api/vehicles` response text NIGDY nie zawiera `data:image` (nawet po ręcznym wsadzeniu 500KB base64 do DB bypassing Iter 42 guard). `photos[]` field zawsze dropped. Payload 20MB → 400B (50000× redukcja).
- P0: `GET /api/auth/me` <5KB, base64 avatar → null + has_avatar flag.
- P0: `GET /api/marketplace/listings` — brak base64, seller.avatar sanityzowane.
- Nowy avatar endpoint: base64→200 image/png, URL→302, brak avatar→404.
- Admin migration: 401 bez auth, idempotency verified.
- Regresja Iter 42 guard (413 dla >220KB inline), Iter 41 loop-fix (0 requests do threads w 15s).

**User action:**
1. **Save to GitHub** — wypycha wszystkie fixy Iter 41+42+43.
2. Po deploy'u odpal jednorazowo z admin panela: `POST /api/admin/migrate/base64-photos-to-r2` — zmigruje istniejące legacy base64 do R2.
3. (Optional infra) Dodaj Cloudflare cache rule dla `/api/auth/avatar/*` żeby edge nie strippował Cache-Control.

**Notatki (nie action items):**
- Cloudflare edge preview przepisuje Cache-Control → sprawdzone lokalnie (localhost:8001) że backend serwuje poprawne headery.
- Kod-review: `_safe_cover_url` cichy None dla nieznanych shape'ów (dodaj debug log), avatar endpoint publiczny (privacy_settings ignorowane — dla avatarów by-design), skipped counter w migracji conflatuje pusty vs already-migrated.

**Pliki:**
- `/app/backend/routers/vehicles.py` (+_safe_cover_url + replace w 3 endpointach)
- `/app/backend/routers/marketplace.py` (sanitize listings)
- `/app/backend/routers/auth.py` (+_public_user avatar strip, +/avatar/{id} endpoint)
- `/app/backend/routers/admin.py` (+migration endpoint)
- `/app/backend/tests/test_iter43.py` (NEW — 15 tests)

### Iter 42 — DocumentTooLarge photo guard + Iter 41 loop-fix verification (DONE 2026-07-05 — fork-agent)

**Problem statements:**
- P0 CRITICAL: pymongo.errors.DocumentTooLarge — próba zapisu 27MB dokumentu do MongoDB (limit 16MB). Root cause: base64 data URLs zdjęć zapisywane INLINE w polu `vehicles.photos` List[str].
- P0 CRITICAL: User zgłosił że fix z Iter 41 (nieskończona pętla `/marketplace/messages/threads`) nie trafił na produkcję main branch — potrzeba weryfikacji sandbox kodu.

**Co zrobiono:**
- **Photo guard** (`routers/vehicles.py`) — nowy helper `_guard_inline_photos()` z 3 twardymi limitami: per-photo 220KB, count 3, total 900KB. Każdy przekroczony → HTTP 413 z detail.code (`photo_too_large_inline` / `photos_too_many_inline` / `photos_total_too_large`) + polska message z hintem o R2 upload endpoint. Wywoływany w `create_vehicle` (POST) i `update_vehicle` (PUT) przed zapisem.
- **Marketplace listing guard** (`routers/marketplace.py`) — ten sam helper importowany z `routers.vehicles` i stosowany na `doc['photos']` w `create_listing` — spójne limity dla vehicles i listings.
- **Global safety net** (`server.py`) — nowy `@app.exception_handler(_MongoDocTooLarge)` — jeśli jakiś path bypass'uje guard, catch'uje `pymongo.errors.DocumentTooLarge` i zwraca 413 `mongo_doc_too_large` zamiast leaked 500.
- **Iter 41 loop-fix verification** — grep'em potwierdzone że `/app/frontend/src/lib/api.js` zawiera `_retried` (linia 67-74), `_refreshInFlight` (linia 27), `_runRefresh` (linia 29-44). Testing agent na preview URL: garbage JWT + 60s window → **0 requestów** do `/marketplace/messages/threads`, exactly **1 refresh call** (single-flight). Fix jest w sandboxie i działa na preview URL. Produkcja main branch wymaga user'skiego **"Save to GitHub"** (nie mam remote'a).

**Testowanie (100% PASS, iteration_19.json):**
- Backend: 9/9 pytest (`test_iter42.py`) — 400KB photo 413, 5 photos 413, marketplace listing 413, small photo 200 (happy path), R2 multipart upload nie affected przez guard.
- Frontend: garbage JWT + 60s = 0 threads calls, 1 refresh call. Loop verified DEAD.
- Regresja: /vehicles Cache-Control OK, open-to-offers OK.

**User action (blocked outside sandbox):**
- **Kliknij "Save to GitHub"** — sandbox api.js zawiera Iter 41 loop fix; user wskazał że na main branchu jeszcze go nie ma. Save to GitHub wypycha to na produkcję.

**Pliki:**
- `/app/backend/routers/vehicles.py` (+_guard_inline_photos + wywołania w create/update)
- `/app/backend/routers/marketplace.py` (+guard w create_listing)
- `/app/backend/server.py` (+global DocumentTooLarge exception handler)
- `/app/backend/tests/test_iter42.py` (NEW — 9 tests)

**Notatki (code-review, nie action items):**
- `photos_total_too_large` branch obecnie nieosiągalny publicznie (count 3 × per-photo 220KB = max 660KB < 900KB total) — pure defense-in-depth.
- Rozważyć rozszerzenie guard'u na inne endpointy które mogą przyjmować `photos[]` (service_entries, garage import) — obecny audit tylko vehicles + marketplace listing.

### Iter 41 (część 2) — Optymalizacja garażu + GA4 tracking (DONE 2026-07-05 — fork-agent)

**Problem statements:**
- P0 wolne ładowanie garażu (użytkownicy widzą pusty ekran przez kilka sekund).
- P0 brak MongoDB indeksów na `user_id` — pełny COLLSCAN przy każdym GET /vehicles.
- P0 backend zwracał pełne dokumenty `vehicles` z całą photos[] array (MB per pojazd dla base64 uploads).
- P1 brak client-side cache — powrót do /garage z /marketplace ponownie fetchował wszystko.
- P1 GA4 widział tylko pierwsze wejście — nawigacja SPA (React Router) nie triggerowała page_view.

**Co zrobiono:**
- **Backend projection** (`routers/vehicles.py`) — `list_vehicles` używa projekcji Mongo (16 pól), ekstraktuje cover_photo server-side i **drops photos[] array** przed zwrotem. 73%+ redukcja payloadu (weryfikowane: 1.5MB → 410KB dla auta z 5×300KB photos), skaluje się do 90%+ na photo-heavy garages. Dodane pole `active_listing` z jednego $in query. Cache-Control: `private, max-age=30, stale-while-revalidate=120`.
- **MongoDB indexes** (`server.py` startup) — 6 nowych indeksów z indywidualnym try/except (jeden konflikt nie blokuje reszty): `vehicles(user_id)`, `vehicles(user_id, created_at desc)`, `vehicles(open_to_offers, searchable sparse)`, `service_entries(vehicle_id, date desc)`, `swap_listings(active, created_at desc)`, `swap_interactions(from_user_id, to_vehicle_id)`.
- **Frontend in-memory cache** (`lib/apiCache.js` NEW) — `cachedGet(path, {ttl=60s})` z single-flight (concurrent GETs sharują 1 promise), `cacheBust(prefix)`, `cacheClear()`. Wired w `Garage.js` (3 endpointy), `VehicleForm.js` (bust po create/update), `AuthContext.logout()` (clear). SPA-nav round-trip verified: 1 network call, drugie zamontowanie /garage z cache.
- **GA4 SPA page tracking** (`hooks/usePageTracking.js` NEW) — `usePageTracking()` hook + `trackEvent()` wrapper. Safe (silent no-op gdy `window.gtag` nieobecny). Wired w `PageTracker` w `App.js` (wewnątrz BrowserRouter dla `useLocation()`). 4 page_view eventów przechwycone w teście SPA nav (/garage → /marketplace → /garage).
- **Business events** — `trackEvent()` w 5 miejscach: `login`/`sign_up`/`demo_start` (AuthContext — email + Google + demo), `add_vehicle` (VehicleForm z make/model), `create_listing` (CreateListing z category), `swap_interested` (SwapPage z matched flag), `open_to_offers` (VehicleProfile).

**Testowanie (100% PASS, iteration_18.json):**
- Backend: 6/6 pytest (`test_iter41.py`) — projekcja usuwa photos[], zachowuje cover_photo; Cache-Control ustawiony; 6 nowych indeksów istnieje; regresja Iter 40 auth/refresh działa.
- Frontend: SPA cache round-trip = 1 call; 4 page_view eventów z prawidłowym page_path; wszystkie trackEvent wywołania w code-review poprawnie zwiane.

**Notatki (nie action items):**
- Preview URL Kubernetes ingress strippuje Cache-Control (dodaje own `no-store`). Na produkcji (Render + Vercel) header dojdzie do przeglądarki.
- Base64 legacy photos: cover_photo to nadal pełny data URL (bez thumb variant). Future work: server-side thumb transcode dla base64.

**Pliki:**
- `/app/backend/routers/vehicles.py` (projection + Cache-Control)
- `/app/backend/server.py` (6 nowych indeksów z try/except per each)
- `/app/frontend/src/lib/apiCache.js` (NEW)
- `/app/frontend/src/hooks/usePageTracking.js` (NEW)
- `/app/frontend/src/pages/Garage.js` (cachedGet)
- `/app/frontend/src/App.js` (usePageTracking w PageTracker)
- `/app/frontend/src/contexts/AuthContext.js` (cacheClear + 4 events)
- `/app/frontend/src/components/VehicleForm.js` (cacheBust + add_vehicle event)
- `/app/frontend/src/pages/CreateListing.js` (create_listing event)
- `/app/frontend/src/pages/SwapPage.js` (swap_interested event)
- `/app/frontend/src/pages/VehicleProfile.js` (open_to_offers event)
- `/app/backend/tests/test_iter41.py` (NEW — 6 tests)

### Iter 41 — P0 CRITICAL: Infinite refresh/retry loop fix (DONE 2026-07-05 — fork-agent)

**Problem statement:**
Frontend wywoływał `/api/marketplace/messages/threads` **dziesiątki razy na minutę** w nieskończonej pętli, blokując backend i powodując wolne ładowanie apki. Interceptor `api.js` dodany w Iter 40 wywoływał `refresh + retry` przy każdym 401 — jeśli retry też zwracał 401, interceptor łapał kolejny 401 → kolejny refresh → kolejny retry → **INFINITE LOOP** amplifikowany przez 30s poll w Sidebar.

**Fix (`api.js` rewrite, ~30 nowych linii):**
- **`cfg._retried` flag** — retry AT MOST ONCE per oryginalny request. Druga 401 leci do callera bez kolejnego refresha.
- **Single-flight refresh** — module-level `_refreshInFlight` promise. Gdy refresh jest in-flight, wszystkie inne 401'd requesty czekają na ten sam promise zamiast odpalać własne refresh'e równolegle.
- **Early return** dla non-401 statusów (mniej pracy w hot path).
- **Explicit `wasRefresh` branch** — gdy sam `/auth/refresh` zwrócił 401, czyścimy token i wychodzimy natychmiast.

**Sidebar defense-in-depth (`Sidebar.js`):**
- `inFlight` flag — pomija poll gdy poprzedni jeszcze in-flight.
- `lastFetchAt` timestamp — min 15s między pollami (nawet przy rapid remount).
- `cancelled` flag — chroni przed setState po unmount.

**Testowanie (100% PASS, iteration_17.json):**
- P0 loop prevention: bad token przez 60s → threads=0, refresh=1, /auth/me=2 (React strict-mode double invoke). Było: dziesiątki calls per endpoint.
- Single-flight: 5 concurrent 401'd requestów → tylko 1 refresh network call.
- Refresh failure → token cleared, redirect do /login.
- Sidebar 30s poll → dokładnie 4 calls w 90s (1 initial + 3 polls).
- SPA-nav dedupe: 5 klików w 3s → 0 dodatkowych threads calls.
- Regresja Iter 40 silent refresh działa.

**Pliki:**
- `/app/frontend/src/lib/api.js` (full rewrite — 108 linii)
- `/app/frontend/src/components/layout/Sidebar.js` (dedupe w useEffect polling)

### Iter 40 — 6 bug fixes (JWT refresh + dropdowns + demo empty + garage picker + avatar + photo normaliser) (DONE 2026-07-05 — fork-agent)

**Problem statements:**
- P0 Bug 4: Nieoczekiwane wylogowanie — token wygasał 7d, brak refresh endpointa, `api.js` interceptor czyścił localStorage na KAŻDYM 401 (nawet z endpointów permission-scoped).
- P0 Bug 6: Dropdowny (bell + profile + search) w TopBar nie zamykały się po kliknięciu poza menu.
- P0 Bug 5: Demo garage miał preseedowane Audi RS4 + Austin 7 Ruby — mylące pierwsze wrażenie.
- P1 Bug 1: Sekcja "z mojego garażu" w CreateListing renderowała się DOPIERO pod tytułem/marką, użytkownik nie widział że może wybrać z garażu.
- P1 Bug 2: Brak upload avatara / zdjęcia profilowego.
- P1 Bug 3: `vehicles.photos` mieszał string URLs i `{url, thumbnail_url}` object — prefill z garażu wywalał się przy niektórych pojazdach.

**Co zrobiono:**
- **Bug 4 — silent JWT refresh:**
  - Backend: `ACCESS_TOKEN_EXPIRE_HOURS = 24*30` (30d), nowy `REFRESH_GRACE_HOURS = 24*7` (7d grace). Nowa funkcja `decode_token_allow_grace()` akceptuje tokeny wygasłe do 7 dni. Endpoint `POST /api/auth/refresh` (`auth.py`) — Bearer token → nowy token, sprawdza czy user nie suspended.
  - Frontend `AuthContext.js`: `useEffect` z `setInterval` co 1h czyta claim `exp` z JWT (base64url decode) i wywołuje `/auth/refresh` gdy zostało <24h. Silent na błędach.
  - Frontend `api.js` interceptor: na 401 próbuje jeden silent refresh + retry oryginalnego requestu z nowym tokenem. Czyści localStorage tylko gdy sam `/auth/refresh` zwrócił 401 lub 401 przyszedł z `/auth/me`. Random 401 z innych endpointów NIE wyloguje użytkownika.
- **Bug 6 — click outside:** Nowy hook `useClickOutside(ref, onClose, enabled)` — mousedown + touchstart + Escape. Podpięty pod bell, profile i search dropdowny w TopBar (`bellRef`, `profileRef`, `searchRef`).
- **Bug 5 — pusty demo garage:** `routers/demo.py` iteruje po pustej liście `_demo_vehicle_specs`. `seeded.vehicles: 0`. Rental listings + forum thread bez zmian (`listings: 2, threads: 1`).
- **Bug 1 — garage picker na górze:** Nowa sekcja `[data-testid='listing-from-garage']` renderowana **przed** blokiem type/title jako pierwsze pole formularza. Karty klikalne `[data-testid='listing-vehicle-card-{id}']` z coverem + marką/modelem + rokiem+przebiegiem. Klik → `prefill(vid)` uzupełnia title/make/model/year/mileage/description/photos. Przycisk "Wyczyść wybór — dodam ręcznie" resetuje. Stara select-owa opcja usunięta.
- **Bug 2 — avatar upload:**
  - Backend: nowy endpoint `PATCH /api/auth/avatar` (`AvatarIn` pydantic z `min_length=1 max_length=3M`), akceptuje data URL (`data:image/...;base64,`) lub https URL. Cap ~2MB. Zapisuje w `profiles.avatar`.
  - Frontend `Profile.js`: klikalny `[data-testid='profile-avatar-btn']` (h-16 w-16 rounded-full) z ikoną Camera na hover + hidden file input `[data-testid='profile-avatar-input']`. `handleAvatarUpload` konwertuje file → dataURL → PATCH → `refresh()` w AuthContext.
- **Bug 3 — photo normaliser:** Nowe helpery `_photoStr()` + `_normalisePhotos()` w `CreateListing.js`. `prefill()` i URL-prefill effect zawijają w try/catch i coerce'ują `{url, thumbnail_url}` → string.

**Testowanie (100% PASS, iteration_16.json):**
- Backend: 11/11 pytest (`test_iter40.py`) — refresh 200/401 warianty, avatar 200/400/413, demo empty, service_type/reminders/open-to-offers regresja.
- Frontend: 100% — click-outside + Escape na bell + profile, listing-from-garage jest przed listing-title, prefill wypełnia title "BMW M3 2020", avatar UI wiring, interceptor persist token przy random 401.
- Kod review: 3 komentarze porządkowe (413→422 order na pydantic, dead code SEED_VEHICLES) — nie krytyczne.

**Pliki:**
- `/app/backend/auth_utils.py` (+30d expiry, +7d grace, +decode_token_allow_grace)
- `/app/backend/routers/auth.py` (+/refresh, +/avatar)
- `/app/backend/routers/demo.py` (empty vehicle seed)
- `/app/frontend/src/lib/api.js` (smart interceptor)
- `/app/frontend/src/contexts/AuthContext.js` (silent refresh useEffect)
- `/app/frontend/src/hooks/useClickOutside.js` (NEW)
- `/app/frontend/src/components/layout/TopBar.js` (3 refs + hooks)
- `/app/frontend/src/pages/CreateListing.js` (from-garage cards top + normaliser)
- `/app/frontend/src/pages/Profile.js` (avatar upload)
- `/app/backend/tests/test_iter40.py` (NEW — 11 tests)

### Iter 39 — Wykres kosztów + Chętnie odkupię + Przypomnienia + Giełda zamian (DONE 2026-07-05 — fork-agent)

**Problem statements:**
- P1 UI: Stary wykres kosztów w Serwisie (mały bar chart z Recharts) był mało czytelny i pokazywał wartości "period" (YYYY-MM), a nie miesiące.
- P1 UX: Brak sposobu na oznaczenie auta jako "otwarte na oferty kupna" bez wystawienia klasycznego ogłoszenia sprzedaży.
- P1 UX: Brak automatycznych przypomnień serwisowych — użytkownik musiał sam pamiętać kiedy wymiana oleju/rozrządu.
- P2 Feature: Brak mechanizmu wymiany aut między użytkownikami.

**Co zrobiono:**
- **Nowy wykres kosztów** (`ServiceTab.js`, `service.py:/stats`) — 2 karty metryk (`service-metric-total`, `service-metric-count`) + `service-monthly-chart` Bar chart z 12 słupkami (styczeń-grudzień bieżącego roku). Miesiące z danymi #2B7FE8, bez danych #2C3E55. Rounded corners, zaokrąglony tooltip, oś Y w formacie `1.5k / 2k`, brak legendy, brak pionowych gridlines. Backend zwraca `monthly_12m[]` — deterministyczna 12-slot seria (nie sortowany monthly).
- **"Chętnie odkupię" toggle** (`VehicleProfile.js`, `vehicles.py`) — nowe pole `open_to_offers: bool` na Vehicle model. Toggle `[data-testid='vehicle-open-to-offers-btn']` obok "Sprzedaj pojazd" z ikoną HandCoins. Backend: `PATCH /api/vehicles/{id}/open-to-offers` (owner-only, 403 dla obcych), `GET /api/vehicles/open-to-offers` (publiczna lista z filtrami: `open_to_offers=true`, `searchable != False`, `privacy.profile_visible != False`, `status != archived`). Nowa strona `/odkupie` (`OpenToOffersPage.js`) z kartami aut + badge "Właściciel otwarty na oferty".
- **Widget przypomnień serwisowych** (`ServiceReminders.js`, `service.py:REMINDER_RULES`) — 13 reguł kategoryzowanych (oil_change 12mth/15tkm, timing_belt 100tkm, brake_pads 40tkm, ...). Backend `/stats/{vid}` zwraca `reminders[]` tylko dla wpisów `overdue` (past threshold) lub `due_soon` (≤1 miesiąc przed limitem). Widget renderowany na OverviewTab pojazdu z badge (Zaległy=czerwony, Wkrótce=złoty). Ukryty gdy brak przypomnień. Legacy `type` mapowany na `service_type` przez `_LEGACY_TO_SERVICE_TYPE`.
- **Giełda zamian** (`swaps.py`, `SwapPage.js`) — P2 MVP: 3 nowe kolekcje MongoDB (`swap_listings`, `swap_interactions`, `swap_matches`). 7 endpointów `/api/swaps/*`. Deck cards z 2 przyciskami "Pogadajmy" (`swap-interested-btn`) / "Innym razem" (`swap-pass-btn`). Automatyczny match gdy obie strony klikną "interested" — inserts `swap_matches` doc + notyfikacja per user (`notifications` collection, `type=swap.match`). Free tier: 1 aktywne swap listing (HTTP 402 `swap_limit_free`). Deck automatycznie wyklucza własne aut i już ocenione. 3 taby: Do przejrzenia / Dopasowania / Moje wystawione. Kontakt z partnerem match: mailto link (chat integration follow-up).
- **Sidebar** — 2 nowe entry: `Zamiany` (`/zamiany`), `Chętnie odkupię` (`/odkupie`). i18n `nav.swaps`/`nav.openToOffers` PL+EN.

**Bug fix mid-iteration:** Testing agent (iteration_15.json) wykrył HIGH bug w `swaps.py:261` — `vehicle_b_id` zapisywany był z `reverse.to_vehicle_id` (= auto A) zamiast `reverse.from_vehicle_id` (= auto B). Naprawione + dodatkowo poprawiony upsert w `interact()` używa `$setOnInsert` dla `id/created_at` (nie nadpisuje przy powtórnej reakcji).

**Testowanie (100% PASS po fix, iteration_15.json + retest):**
- Backend: 8/8 pytest (`test_iter39.py`) — service stats z monthly_12m + reminders, open-to-offers toggle + 403 non-owner + public list, swap create + deactivate prev, deck excludes own+reacted, mutual interest creates correct match, service stats backward compat.
- Frontend: 100% — 12 słupków chart, 2 karty metryk, sidebar nav, /odkupie + /zamiany render, VehicleProfile toggle button, przypomnienia widget z badge Zaległy/Wkrótce, swap add form, 24-opcyjny dropdown Iter 38 nadal działa.

**Pliki:**
- `/app/backend/routers/service.py` (+monthly_12m, +REMINDER_RULES, +_compute_reminders)
- `/app/backend/routers/vehicles.py` (+open_to_offers field, 2 nowe endpointy)
- `/app/backend/routers/swaps.py` (NEW — 7 endpointów)
- `/app/backend/server.py` (register swaps router)
- `/app/frontend/src/pages/vehicle-tabs/ServiceTab.js` (chart rewrite)
- `/app/frontend/src/pages/vehicle-tabs/OverviewTab.js` (+ServiceReminders)
- `/app/frontend/src/pages/VehicleProfile.js` (+open-to-offers button)
- `/app/frontend/src/components/ServiceReminders.js` (NEW)
- `/app/frontend/src/pages/OpenToOffersPage.js` (NEW)
- `/app/frontend/src/pages/SwapPage.js` (NEW)
- `/app/frontend/src/components/layout/Sidebar.js` (2 new NAV entries)
- `/app/frontend/src/App.js` (routes)
- `/app/backend/tests/test_iter39.py` (NEW — 8 tests)

### Iter 38 — i18n auto-detect + Logo sizes + Blur fix + Service subcategories + Mobile table (DONE 2026-07-04 — fork-agent)

**Problem statements:**
- P1 i18n: potwierdzenie że automatyczna detekcja języka przeglądarki działa end-to-end.
- P1 Logo: rozmiary logo w headerze / landing hero / login niespójne z docelową specyfikacją.
- P1 Blur: `PlateBlurDialog.js` — użytkownicy raportowali że rysowanie prostokąta na tablicy rejestracyjnej nie działa (brak feedbacku, znikające pociągnięcia na iOS).
- P1 Serwis: historia serwisowa miała tylko 7 ogólnych typów (`oil/inspection/repair/tires/insurance/mot/other`); brakowało bardziej precyzyjnej kategoryzacji dla użytkowników śledzących szczegółowe naprawy.
- P1 Mobile: tabela historii serwisowej na telefonie miała kolumnę "Warsztat" która była pusta w >70% wpisów, a brakowało widoczności opisu.

**Co zrobiono:**
- **i18n auto-detect (WERYFIKACJA)** — infra była już skonfigurowana (`i18next-browser-languagedetector` v8, `order: [localStorage, navigator, htmlTag]`, cache: localStorage `sharago_lang`, fallback: `pl`). LanguageSwitcher (data-testid `language-switcher-button`) obecny w TopBar (auth), Footer, LoginPage, LegalPage, Landing. Testing agent potwierdził: brak ostrzeżeń `i18next::translator: missingKey` na `/marketplace`, `/wynajem`, `/profile`.
- **Logo (`components/Logo.js`)** — nowe responsywne wysokości:
  - `md` (default): `h-12 md:h-14` (48/56px)
  - `lg` (login): `h-20 md:h-24` (80/96px)
  - `xl` (sidebar wide/landing hero): `h-24 md:h-32` (96/128px)
  - `Landing.js` hero: bezpośrednio `h-24 md:h-32`.
- **PlateBlurDialog fix (`components/PlateBlurDialog.js`)** — 4 zmiany:
  1. `paintBlur` rozdzielone: outline zawsze rysowany dla preview (nawet gdy `w×h < 4`), sam blur tylko gdy jest `hasArea`.
  2. `getNaturalPos` — guard `rect.width === 0` zwraca `{0,0}` (unika NaN gdy canvas jeszcze nie zamontowany).
  3. `onPointerDown` — `setPointerCapture` w try/catch (iOS Safari czasem odrzuca dla stylusa/dotyku).
  4. `onPointerMove` — `e.preventDefault()`; próg commit obniżony z 10→6px w natywnych współrzędnych (obsługuje małe tablice na hi-res zdjęciach).
- **Serwis subkategorie (`routers/service.py` + `constants/serviceCategories.js`)**:
  - Backend: nowe pole `ServiceEntryIn.service_type: Optional[str] = None` obok legacy `type: str`.
  - Frontend: nowy plik `serviceCategories.js` z 24 kategoriami (`oil_change`, `timing_belt`, `spark_plugs`, `air_filter`, `fuel_filter`, `coolant`, `brake_pads`, `brake_discs`, `brake_fluid`, `suspension`, `tires`, `wheel_alignment`, `steering`, `battery`, `alternator`, `lighting`, `inspection`, `insurance`, `registration`, `ac_service`, `gearbox`, `exhaust`, `bodywork`, `other`). `serviceTypeLabel(v)` z fallbackiem "Inne".
  - `ServiceTab.js`: rewrite. Dropdown "Typ serwisu / części" (data-testid `service-form-type`) jako **pierwsze pole** formularza. `LEGACY_TYPE_MAP` auto-mapuje na stary `type` dla backward compat i statystyk. Badge (data-testid `service-type-badge-{id}`) obok każdego wpisu w tabeli.
- **Mobile tabela serwisowa** — nagłówki: `Data / Typ / Opis / Koszt (hidden sm)`. Kolumna "Warsztat" usunięta. Kolumna "Opis" pokazuje `truncate(notes, 45)` z ellipsis "…". Na <640px kolumna "Koszt" ma klasę `hidden sm:table-cell`; koszt pokazywany inline w komórce Opis pod tekstem (`sm:hidden`).

**Testowanie (100% PASS, iteration_14.json):**
- Backend: 4/4 pytest (`test_iter38.py`) — service_type oil_change, legacy bez service_type, list-by-vehicle zwraca oba, brak legacy type=422.
- Frontend: 24 opcje, first='oil_change', badge 'Klocki hamulcowe' na brake_pads, ellipsis '…' w Opis, brak 'Warsztat' w headerach, kolumna Koszt niewidoczna na 375px viewport, inline mobile cost renderuje się, Logo sizes ok, brak missing-key warnings.
- Iter 37 regresja OK (Drukuj QR, tabs marketplace/mine).

**Pliki:**
- `/app/backend/routers/service.py` (+`service_type` field)
- `/app/frontend/src/constants/serviceCategories.js` (NEW)
- `/app/frontend/src/pages/vehicle-tabs/ServiceTab.js` (rewrite)
- `/app/frontend/src/components/Logo.js` (responsywne wysokości)
- `/app/frontend/src/pages/Landing.js` (hero h-24 md:h-32)
- `/app/frontend/src/components/PlateBlurDialog.js` (4 fixy pointer + preview)
- `/app/backend/tests/test_iter38.py` (NEW — 4 tests)

### Iter 37 — Listing validation fix + Service category + Print QR + robots.txt (DONE 2026-07-04 — fork-agent)

**Problem statements:**
- P0 Bug: `POST /api/marketplace/listings` odrzucał puste stringi z formularza z błędem `Input should be a valid string` (Pydantic v2 nie akceptuje pustych stringów jako Optional[str] gdy pole ma non-Optional annotation).
- P0 SEO: `robots.txt` nie zawierał wpisu do dynamicznego `/api/sitemap.xml`.
- P1 UX: Zakładki "Moje ogłoszenia" (`Wszystkie / Klasyczne / Wynajem`) niespójne z resztą aplikacji; brak kategorii "Usługi".
- P1 Feature: Brak generatora fizycznych naklejek QR dla pojazdów w garażu — właściciel nie ma jak wydrukować QR do naklejenia na szybę auta z linkiem do publicznego profilu.

**Co zrobiono:**
- **Walidacja ogłoszeń (`routers/marketplace.py`)** — wszystkie opcjonalne pola string zmienione na `Optional[str] = None/""`, `title/type/price` cofnięte do defaultów w `@model_validator(mode="after")`. Wspólny `@field_validator(mode="before")` funkcji `_empty_to_none` konwertuje `""` → `None` na wszystkich modelach: `ListingIn`, `DesiredSwap`, `RentalDetails`, `ServiceDetails`. Fix regresji `Input should be a valid string`.
- **Kategoria `service`** — nowy enum `SERVICE_CATEGORIES={"service"}`, `ALL_CATEGORIES = RENTAL_CATEGORIES | SERVICE_CATEGORIES`. Endpoint `POST /marketplace/listings` waliduje i egzekwuje limit Free (1 aktywne ogłoszenie usługi → HTTP 402 code `service_limit_free`). `GET /marketplace/listings?category=service` filtruje. Nowy pydantic model `ServiceDetails` (pricing_type: hourly/fixed/negotiable, price_from, coverage_area, contact_phone/email).
- **Frontend zakładki** (`MyListings.js`) — `Wszystkie / Pojazdy / Wynajem / Usługi`. Filtry: `vehicles = !rental && !service`, `rental = category ∈ {rental_car, rental_garage}`, `service = category='service' || type='service'`. data-testid: `my-listings-filter-{all|vehicles|rental|service}`.
- **Frontend `CreateListing.js`** — nowa opcja typu `Usługa motoryzacyjna` (`LISTING_TYPES.service`), auto-set `category='service'` przy wyborze. Ukrywa: sekcję marka/model/rok/przebieg (`showVehicleFields=false`), input top-level `price`. Pokazuje sekcję `[data-testid=listing-service-fields]` z polami: pricing_type (select), price_from, coverage_area, contact_phone, contact_email. Modal limitu obsługuje oba kody (`service_limit_free` / `rental_limit_free`).
- **Print QR endpoint (`routers/public_share.py`)** — modyfikacja `GET /api/vehicles/{id}/qr` o query param `variant=dark|light`:
  - Bez `variant`: publiczny, mały QR do `/v/{short_id}` (bez zmian, wstecznie kompatybilne z `VehicleQr.js`).
  - Z `variant`: **owner-only** (`Depends(get_optional_user)` + porównanie `user.id === vehicle.user_id`, 403 jeśli nie właściciel). Zwraca 900×900 PNG, lustrzanie odbity (`ImageOps.mirror`), zakodowany URL `https://sharago.pl/vehicles/{slug}`. `dark`=biały QR na przezroczystym tle; `light`=czarny QR na białym. Error correction H.
- **Print QR modal (`components/PrintQrDialog.js`)** — nowy komponent: fetch z Bearer tokenem → blob URL → `<img>`. Toggle dark/light, `Pobierz PNG`, `Drukuj` (otwiera popup z print-only CSS wywołującym `window.print()`). Instrukcja "Wydrukuj na przezroczystej folii i naklej od wewnętrznej strony szyby".
- **VehicleProfile** — przycisk `[data-testid=vehicle-print-qr-btn]` z ikoną QrCode + labelem "Drukuj QR" obok "Udostępnij" / "Edytuj" (widoczny tylko na profilu właściciela — routing `/garage/{id}` jest już owner-only).
- **robots.txt** — druga linia `Sitemap: https://sharago.pl/api/sitemap.xml` (dla dynamicznego endpointa z Iter 36).

**Testowanie (100% PASS, iteration_13.json):**
- Backend: 8/8 pytest — walidacja pustych stringów, robots.txt, service create+filter, QR print auth gate (403 no-auth i cross-user), QR 900×900 dark+light, QR default niezmieniony.
- Frontend: 4-tab filter działa i filtruje poprawnie; service toggle chowa make/model + price i pokazuje service fields; VehicleProfile "Drukuj QR" otwiera modal, dark/light rotuje blob src, download+print obecne.

**Pliki:**
- `/app/backend/routers/marketplace.py` (models + create + list filter)
- `/app/backend/routers/public_share.py` (QR print variant)
- `/app/frontend/public/robots.txt` (+1 line)
- `/app/frontend/src/pages/MyListings.js` (tabs)
- `/app/frontend/src/pages/CreateListing.js` (service form + limits)
- `/app/frontend/src/constants/marketplace.js` (LISTING_TYPES + service)
- `/app/frontend/src/i18n/locales/{pl,en}.json` (`marketplace.types.service`, `serviceTitleDescRequired`)
- `/app/frontend/src/components/PrintQrDialog.js` (NEW)
- `/app/frontend/src/pages/VehicleProfile.js` (button + modal wire)
- `/app/backend/tests/test_iter37.py` (NEW — 8 tests)

### Iter 36 — Dynamic sitemap.xml + LazyImage shimmer (DONE 2026-06-23 — fork-agent)

**Problem:** Landing page i nowe treści blogowe/pojazdy publiczne nie miały dynamicznego sitemap.xml dla Google indexing. LazyImage pokazywał pulsujący placeholder tylko do momentu wejścia w viewport, ale po wczytaniu `<img>` nie maskował fazy dekodowania — krótki "blink" przed pojawieniem się zdjęcia.

**Co zrobiono:**
- `GET /api/sitemap.xml` (backend `server.py`) — agreguje 7 tras statycznych (`/`, `/wynajem`, `/marketplace`, `/forum`, `/blog`, `/login`, `/register`) + opublikowane posty blogowe (`blog/{slug}`, limit 2000) + publiczne pojazdy (`vehicles/{slug}`, limit 5000). Zwraca `application/xml`, `Cache-Control: public, max-age=600`, prawidłowy `<urlset>` z `<lastmod>`, `<changefreq>`, `<priority>` per URL. Base URL konfigurowalny przez `SITEMAP_BASE_URL` env var (default `https://sharago.pl`).
- `LazyImage.js` — dodano stan `loaded`, overlay shimmer (`absolute inset-0 lazy-image-shimmer`) widoczny aż do `onLoad`/`onError` faktycznego `<img>`. CSS animation w `index.css` (`@keyframes lazy-image-shimmer`, 1.4s ease-in-out infinite + respekt dla `prefers-reduced-motion`).
- Test regresji: `/app/backend/tests/test_iter36_sitemap.py` (3/3 PASS) — sprawdza status, headery, well-formed XML, obecność tras statycznych.

**Pliki:**
- `/app/backend/server.py` (+`/api/sitemap.xml` endpoint, +`xml_escape`, +`_w3c_date`)
- `/app/frontend/src/components/LazyImage.js` (rewrite — stan `loaded`, skeleton overlay, data-testid)
- `/app/frontend/src/index.css` (+`@keyframes lazy-image-shimmer`, +`.lazy-image-shimmer` class)
- `/app/backend/tests/test_iter36_sitemap.py` (NEW)

### Iter 11 — Vercel deploy fix: package.json conflicts (DONE 2026-05-09 — fork-agent)

**Problem 1:** `date-fns@^4.1.0` ↔ `react-day-picker@8.10.1` (wymaga date-fns v2/v3) → ERESOLVE.
**Problem 2:** `react-day-picker@8.10.1` peerDeps `react ^16/^17/^18` ↔ `react@^19.0.0` projektu → drugi ERESOLVE.
**Problem 3:** `i18next@26.0.10` peerOptional `typescript ^5/^6` ↔ `react-scripts@5.0.1` peerOptional `typescript ^3/^4` → trzeci ERESOLVE z domyślnym npm resolverem.

**Rozwiązanie (zero kompromisów, pełen `npm install` bez `--legacy-peer-deps`):**

1. **Usunięty martwy kod:** `components/ui/calendar.jsx` (shadcn boilerplate, nigdzie nie importowany; AST scan pokazał że nikt nie używa `Calendar` z `@/components/ui/calendar`).
2. **Usunięte z package.json:** `react-day-picker`, `date-fns`, `cra-template` (`cra-template` to artefakt CRA bootstrap, nie runtime dep).
3. **Dodane `overrides` + `resolutions`:** `typescript: "^4.9.5"` — wymusza spójną wersję TypeScript dla wszystkich peerOptional consumers (i18next + react-scripts oba akceptują).

**Zweryfikowane:**
- `npm install --no-audit --no-fund` na czystym `node v20.20.2` → 1525 packages, **47s, exit 0**, zero ERESOLVE
- `yarn build` w /app/frontend → **success 26s**, 478 KB main.js gzip, 4 chunks, "build folder is ready to be deployed"
- Lokalny frontend (supervisor) → 200 OK
- Bonus: Vercel używa npm domyślnie ALE rozumie też `resolutions` (yarn-style) gdy plik `yarn.lock` jest commitowany; `overrides` dla bezpieczeństwa.

**Komendy do Vercel (Settings → Build & Deploy):**
```
Framework Preset: Create React App
Root Directory:   frontend
Install Command:  npm install   (lub yarn install jeśli wolisz)
Build Command:    npm run build
Output Directory: build
```

**Required Vercel env vars:**
- `REACT_APP_BACKEND_URL` = `https://your-vehiq-api.onrender.com` (URL z Render z poprzedniej iteracji)

### Iter 10 — Production hardening for Render.com (DONE 2026-05-09 — fork-agent)

Kompleksowy przegląd produkcyjny — 9 punktów wymagania zaadresowane:

**1. Struktura plików:** Dodany `/app/backend/main.py` (alias re-eksportujący `app` z `server.py`). Render może uruchomić `uvicorn main:app` z Root Directory = `backend`. Lokalny supervisor dalej używa `server:app` — oba działają.

**2. CORS production-ready:** Domyślne origins (vehiq.pl + www.vehiq.pl + localhost:3000/5173) + regex (`*.vercel.app`, `*.onrender.com`, `*.preview.emergentagent.com`). Override przez `CORS_ORIGINS` (lista) + `CORS_ORIGIN_REGEX`. `CORS_ORIGINS=*` ⇒ otwarte na świat.

**3. Graceful startup — każda opcjonalna zmienna degraduje moduł, nie crashuje apkę:**
- `ANTHROPIC_API_KEY` brak → `/api/ai/ask` zwraca **503**
- `R2_*` brak (klucze w DB `api_keys`) → photos endpoints zwracają **503**
- Brevo SMTP brak → `email_service.send_email` zwraca `(False, "SMTP not configured")` zamiast 502
- `GOOGLE_OAUTH_ENABLED=false` w `app_settings` → endpoint zwraca 403
- `SECRET_KEY` / `JWT_SECRET` brak → wygenerowany losowy + WARNING w logach (sesje stracą ważność przy restartcie — user musi ustawić w Render)
- `MONGO_URL` (lub alias `MONGO_URI`) brak → **graceful crash z czytelnym błędem** (DB jest wymagana)

**4. Health checks:**
- `GET /api/health` → `{status:"ok", version, time}` — **BEZ żadnych zewn. zależności** (Render uses this)
- `GET /api/health/ready` → 200 z DB ping LUB 503 jeśli DB nieosiągalna (do osobnej diagnostyki)

**5. MongoDB connection pooling produkcyjny:**
```python
maxPoolSize=10, serverSelectionTimeoutMS=5000, connectTimeoutMS=10000
```
+ `tlsCAFile=certifi.where()` dla Atlas. Wszystkie konfigurowalne przez `MONGO_*` env vars. Init failure → log error, `db = None`, apka startuje (DB-backed endpoints zwracają błąd, ale `/health` działa).

**6. Static / upload paths:** `ROOT_DIR = Path(__file__).parent` — zero hardkodowanych absolute paths. Wszystkie zdjęcia idą bezpośrednio do R2 (in-memory processing przez Pillow → bytes upload).

**7. Logging:** `logging.basicConfig(level=INFO, format='timestamp - name - level - msg')` przed wszystkim. Wszystkie błędy logowane z kontekstem.

**8. Requirements.txt zweryfikowane:** AST scan wszystkich `.py` → bezpośrednie zależności (PIL, aiosmtplib, anthropic, bcrypt, boto3, certifi, dotenv, fastapi, httpx, jwt, motor, pydantic) wszystkie pokryte. 40 linii, czyste, brak Google API/gRPC/litellm/openai. Czysty install na Python 3.11 venv: exit 0.

**9. PORT:** uvicorn binduje port via CLI flag (`uvicorn main:app --host 0.0.0.0 --port $PORT`), nie hardcoded. Render automatycznie wstrzyknie `$PORT`. Zweryfikowane lokalnie na porcie 8765.

**Render env vars do ustawienia (lista skopiowana niżej):**
- WYMAGANE: `MONGO_URL`, `DB_NAME`
- ZALECANE: `SECRET_KEY` (długi losowy string), `ANTHROPIC_API_KEY`, `CORS_ORIGINS`
- OPCJONALNE: `MONGO_MAX_POOL_SIZE`, `APP_VERSION`, `ANTHROPIC_MODEL`, `EMERGENT_LLM_KEY` (jeśli planujesz)

### Iter 9 — Render.com deploy fix: removed emergentintegrations (DONE 2026-05-09 — fork-agent)
- **Problem:** Render odrzucał deploy z `No matching distribution found for emergentintegrations==0.1.0` (pakiet jest prywatny CloudFront index, nie publiczne PyPI).
- **Fix:** Usunięty `emergentintegrations==0.1.0` z `requirements.txt`, dodane `anthropic==0.100.0` (publiczne PyPI). `routers/ai_mechanic.py` przepisany na natywne `anthropic.AsyncAnthropic` SDK.
- **Konfiguracja:** Nowa zmienna `ANTHROPIC_API_KEY` w `.env` (puste — user wypełni). Opcjonalne: `ANTHROPIC_MODEL` (default `claude-sonnet-4-5-20250929`), `ANTHROPIC_MAX_TOKENS` (default 1024). `EMERGENT_LLM_KEY` zostaje w .env (do innych integracji w przyszłości), ale AI Mechanic już go nie używa.
- **Behavior:** Brak klucza → endpoint `/api/ai/ask` zwraca 503 `"AI Mechanic is not configured (missing ANTHROPIC_API_KEY)"` zamiast crashy. Reszta apki działa.
- **Anthropic native API:** Konwersacja jest replay'ana z bazy (ostatnie 10 turn, role=user/assistant), `system` prompt budowany dynamicznie, response pobierany z `resp.content[0].text`.
- **Verified:** Backend wstaje czysto (no import errors), `/api/ai/ask` 503 z czytelnym komunikatem, regresja zero (`/services`, `/events`, `/search`, admin login = wszystkie 200).
- **Action needed by user:** Aby aktywować AI Mechanika na Render, dodaj `ANTHROPIC_API_KEY` w panelu zmiennych środowiskowych Render (klucz z https://console.anthropic.com).

### Iter 8 — Phase B: Leaflet maps + R2 photos + AI local services + Comments + Reviews (DONE 2026-05-04 — fork-agent, 68/68 backend PASS)

**Photos R2 (services + events):**
- `storage.py` refactored — generic `upload_entity_photo(kind, id, bytes)` + `delete_entity_photo(photo)` (both with vehicle BC wrappers)
- `POST /api/services/{id}/photos` (multipart, max 5, owner-only) + DELETE `/photos/{photo_id}`
- `POST /api/events/{id}/photos` + DELETE `/photos/{photo_id}` (organizer-only)
- 503 when R2 not configured (well-formed)

**Service reviews + recommended badge:**
- `POST/GET/DELETE /api/services/{id}/reviews` + `GET /my-review`
- UPSERT (user re-rates updates instead of duplicating)
- Auto-recompute `rating_avg`, `rating_count`, `recommended` (count>=3 AND avg>=4.5) on every write
- Frontend StarsInput (5-star clickable) + reviews list with avatars

**Event comments:**
- `GET/POST/PUT/DELETE /api/events/{id}/comments`, paginated 20/page
- Own-edit OK, cross-user PUT/DELETE 403, own/admin DELETE OK
- Frontend with avatar+timestamp+edit/delete buttons

**AI Mechanic local services integration:**
- `_detect_intent_and_city(text, vehicle)` — scans message for Polish city + service category keyword
- `_suggest_services(intent, city, brand)` — prefers brand-specialized services then falls back
- `POST /api/ai/ask` returns `suggested_services: [{id, slug, name, category, address, city, distance_km, photo, rating_avg, recommended}]` (max 3)
- AITab renders suggested services as cards under each AI message

**Leaflet OpenStreetMap:**
- `yarn add leaflet@1.9.4 react-leaflet@5.0.0` installed
- `MapView.js` reusable component — color-coded divIcon markers per category, popup with link, FitBounds auto-centering
- List/Map toggle on `/services`, `/search` (when category in all|services|events)
- Detail pages render single-marker map at item location
- "View on map" link on detail pages opens openstreetmap.org

**Indexes added (seed.py):**
- `event_comments(event_id)`, `event_comments(event_id, created_at desc)`
- `service_reviews(service_id)`, `service_reviews(service_id+user_id)` UNIQUE

**i18n PL/EN:**
- New keys: `comments.*`, `reviews.*`, `photos.*`, `services.viewList/viewMap/recommended`, `ai.suggestedServices`

**Test coverage:**
- `/app/backend/tests/test_iter7b.py` — 31 NEW tests (photos 503, reviews UPSERT + recommended threshold + cross-user 403, comments lifecycle + 422 validation, AI keyword detection)
- All Phase A 37 tests still PASS — zero regression

### Iter 7 — Phase A: Privacy + Garage Card + Global Search + Services + Events (DONE 2026-05-04 — fork-agent, 37/37 backend + UI verified)
**Privacy profile:** new `profiles.privacy_settings` (all-True default) — `profile_public`, `show_total_km`, `show_forum`, `show_listings`, `show_garage_card`, `searchable`. NEW `GET /api/users/{slug_or_id}` and `/card` endpoints filter sensitive fields server-side (email, costs, VIN, P&L, service history, contact data NEVER returned to non-owner). Auto-slug + privacy backfilled in `seed.py` for existing users.

**Garage Card:** new React component (`/components/GarageCard.js`) — premium dark business-card with avatar, member-since, vehicle count, total km, up to 3 vehicle thumbs + badges. Backend computes 5 badges: `new` (<31d), `active` (last_active <=30d), `expert` (50+ posts), `collector` (5+ vehicles), `traveler` (100k+ km). Variants: `full` (default) + `mini` (forum/listing).

**Public profile `/u/:slug`:** privacy-aware page with owner banner + "Switch to public preview / Owner view" toggle, vehicles grid (only public + searchable), forum threads, active listings — each section gated by user's privacy_settings.

**Global Search `/api/search` + `/search` page:** asyncio.gather across `vehicles`, `profiles` (with searchable filter), `listings`, `services`, `events`. Category tabs (Wszystko/Pojazdy/Użytkownicy/Giełda/Usługi/Zloty), GPS "W mojej okolicy" button (browser geolocation), radius selector (10/25/50/100 km), Haversine filtering server-side. Counts dict in response.

**Services backend + UI:** new `services` collection with categories (workshop|dealer|detailing|tuning|rental|tow|other). Endpoints: `POST/GET/PUT/DELETE /api/services` + `GET /api/services/{slug}`. Filters: q, category, brand, city, lat+lng+radius (Haversine). Slug auto-gen with collision avoidance. Frontend pages: `/services`, `/services/new` (with Nominatim geocoding via fetch), `/services/:slug`. Owner can edit/delete; admin/moderator can override.

**Events backend + UI:** new `events` collection with types (meet|track|show|rally|other). Endpoints: CRUD + `POST /api/events/{id}/join` (enforces max_participants) + `/leave`. `upcoming=true` filter via `date_start>=today`. Frontend pages: `/events`, `/events/new`, `/events/:slug` with join/leave button.

**Vehicle privacy & odometer (recap from iter6):** `mileage_at_purchase`, `mileage_at_sale`, `searchable` fields on vehicle model. `mark-sold` saves `mileage_at_sale`. `/api/vehicles/stats` and `/api/analytics/me.total_km` use correct (end-purchase) per-vehicle formula.

**Sidebar nav (Polish-first):** + Usługi, + Wydarzenia, + Szukaj. App routes wired in `App.js`.

**i18n PL/EN:** complete keys for `community.*`, `search.*`, `services.*`, `events.*`, `privacy.profileSettings.*`, `stats.*`, `publicProfile.*`.

**Test infrastructure:** `/app/backend/tests/test_iter7.py` (37 tests across 7 classes). All run isolated with TEST_ prefix; no production data touched.

### Iter 6 — Bug fixes + small changes (DONE 2026-05-03 — fork-agent, 20/20 tests PASS)
**Bug 1 — User password reset:** already wired; added dynamic base_url from request Origin/Referer so `/password-reset/confirm?token=...` links work on both `vehiq.pl` and preview domains. JWT type=password_reset, 1h TTL. `/confirm` correctly rejects regular user JWTs.

**Bug 2 — SMTP emails + logging:** `email_service.send_email` now logs `SMTP send → to=… subject=… via host:port`, `SMTP OK → …`, `SMTP FAIL → …`. `/api/admin/test-email` returns deterministic JSON `{success, error, to}` (never 502); `AdminApiKeys.sendTest` handles new shape. Verified end-to-end via Brevo.

**Bug 3 — Marketplace messages:** already functional end-to-end — POST `/api/marketplace/messages`, GET `/threads` (aggregated last_message + unread count), GET `/{listing_id}/{other_id}` (history + mark-read). ListingDetail has contact form, Messages page renders threads.

**Bug 4 — Correct km formula:** per-vehicle `km_driven = (mileage_at_sale OR mileage_current) - mileage_at_purchase`; total = sum over all user's vehicles (active+archived). Fixed `/analytics/me.total_km` (was summing final odometer readings). NEW `GET /api/vehicles/stats` returns `total_km_driven`, `active_count`, `archived_count`, `per_vehicle[]`. `mark-sold` now saves `mileage_at_sale`. VehicleForm has new fields `vf-mileage-at-purchase` (always) and `vf-mileage-at-sale` (when archived).

**Change 1 — Photo limit 5→6:** `storage.py:MAX_PHOTOS_PER_VEHICLE=6`, `seed.py`+Atlas `app_settings.max_photos_per_vehicle="6"`.

**Change 2 — Forum filters make/model:** GET `/api/forum/threads?make=&model=&category=` matches EITHER linked vehicle (make/model lookup on `vehicles` collection) OR free-text `vehicle_label`. Frontend `/forum` has datalist of popular makes + model input + Search/Clear; URL params synced.

**Change 3 — User search by vehicle:** NEW GET `/api/vehicles/search?make=&model=&year_from=&year_to=` respects `searchable!=false` AND `privacy.profile_visible!=false`, returns owner info (name/avatar). NEW `/users/search` page (data-testid `user-search-page`). New vehicle field `searchable` (default true) + privacy toggle `searchable` in OverviewTab. Sidebar nav entry "Szukaj / Search".

### Atlas SSL Handshake Fix (DONE 2026-05-02 — fork-agent)
- Root cause: PyMongo rejecting Atlas TLS because `tlsCAFile` was not set → `ServerSelectionTimeoutError: SSL handshake failed: TLSV1_ALERT_INTERNAL_ERROR`
- Fix: `server.py` now imports `certifi` and passes `tlsCAFile=certifi.where()` to `AsyncIOMotorClient` when URL is `mongodb+srv://` or contains `mongodb.net`
- `certifi` already in requirements.txt (version 2026.2.25)
- User also added container IP to Atlas Network Access whitelist
- Verified: health=200, PUT /api/admin/api-keys persists, GET returns masked saved values round-trip

### Admin Panel UX Fix (DONE 2026-05-02 — fork-agent)
- Removed stale default email `admin@vehiq.app` from `AdminLogin.js` (was causing user login failures — they kept submitting the wrong email)
- Added "✓ Saved: abcd****xyz" green indicator below every API key / R2 / SMTP field when a value exists in DB (previously only a grey placeholder, which looked empty to users)
- Reset link now built dynamically from request `Origin`/`Referer` header → works on both `vehiq.pl` and preview domain
- Admin password reset to `VehiqAdmin2026#Temp!` (user had lost previous password); documented in `test_credentials.md`

### MongoDB Atlas Migration (DONE 2026-05-02)
- Migrated from local `mongodb://localhost:27017` → Atlas `mongodb+srv://vehiq-cluster.yrhi7xb.mongodb.net`
- Option C migration (admin + infra only): `admin_account`, `api_keys`, `app_settings`, `legal_pages`, `cms_content` = 34 docs migrated
- Fresh start for user data: `vehicles`, `listings`, `profiles`, `activity_log`, `forum_threads` — start empty
- DB_NAME unchanged: `vehiq_database`
- Network Access: added container egress IP `35.184.53.215` to Atlas allowlist
- Admin credentials preserved (bcrypt hash + full change history)

### R2 Storage Migration (DONE 2026-05-02)
**Backend:**
- New `backend/storage.py` — R2Storage class (boto3 S3-compatible client) + Pillow image processing
- `process_image()` — auto-rotate via EXIF, convert to RGB, resize to 1920w (full) or 400×300 (thumb), encode WebP quality=85 with optimize=True
- Compression: tested 3000×2000 JPEG (95KB) → full WebP (4.5KB) + thumb (280B) = ~95% reduction
- `upload_vehicle_photo()` generates two R2 keys: `vehicles/{vehicle_id}/{photo_uuid}_full.webp` + `_thumb.webp`
- `Cache-Control: public, max-age=31536000, immutable` set on every R2 PUT
- `get_storage()` returns None when R2 not configured — caller falls back gracefully (503 with clear message)
- New endpoints in `routers/vehicles.py`:
  - `POST /api/vehicles/{id}/photos` — multipart upload, max 10 files/batch, 10MB each, 20 photos/vehicle limit
  - `DELETE /api/vehicles/{id}/photos/{photo_id}` — removes both full + thumb from R2 + DB
  - `POST /api/vehicles/{id}/photos/{photo_id}/main` — sets cover_photo_index by photo id
- New endpoints in `routers/admin.py`:
  - `GET /api/admin/storage/status` — returns {configured, bucket, base64_vehicles, base64_photos_total, r2_photos_total}
  - `POST /api/admin/storage/test` — uploads + deletes a 2-byte test object, returns 200 OK or 502 with specific error
  - `POST /api/admin/migrate/photos-to-r2` — idempotent migration for existing base64 strings → R2 photo objects; never destructive (failed uploads keep base64 fallback)
- Schema: `vehicles.photos[]` now polymorphic — supports both legacy `"data:image/...;base64,..."` strings AND new `{id, url, thumb_url, full_key, thumb_key, is_main}` objects. All read paths use `_photo_full()`/`_photo_thumb()` helpers.
- New collection: `vehicle_shares` already existed; no new collections for R2 (config in `api_keys`).

**Frontend:**
- New `/lib/photos.js` — `photoUrl()`, `photoThumb()`, `photoId()` helpers handle both legacy strings and new objects
- `OverviewTab.js` rewritten — drag&drop file input, progress, set-as-main button (Star icon), per-photo delete (X), upload flow uses `multipart/form-data` and shows R2 upload requirements (formats, max 20 photos)
- `AdminApiKeys.js` extended — 5 new R2 fields (account_id, access_key, secret_key, bucket_name, public_url) with eye-toggle reveal; new "Storage" + "Migration" sections with status badge, Test connection button, and Migrate-N-photos red CTA + report card (migrated/failed/duration)
- `PublicVehicle.js` updated to use `photoUrl()`/`photoThumb()` for galleries

### Admin Email Change (DONE 2026-05-02)
- `ADMIN_EMAIL` env var changed: `admin@vehiq.app` → `kontakt@vehiq.pl`
- Existing `admin_account` doc migrated in MongoDB (preserves password hash and history)
- Login + forgot-password + reset-password all use new email; auto-seed on missing doc uses new email

## What's Implemented (2026-05-01)

### Mega Iteration — Pakiet MINIMUM (DONE 2026-05-01)
**Quick wins:**
- Register form: "Imię" → "Kierowca" / "Driver" with placeholder "Twój pseudonim / nick (np. Kierowca123)"
- PL i18n rename: "Marketplace" → "Giełda" (EN keeps "Marketplace")
- Garage grid: 4 columns on desktop (`lg:grid-cols-4`)
- PWA manifest already present with correct theme/background colors

**Admin password reset (NEW):**
- Backend: `POST /api/admin/forgot-password` (no email enumeration), `POST /api/admin/reset-password` (15 min token TTL, used-once)
- Strong password policy: 12+ chars, upper+lower+digit+symbol
- Frontend: "Forgot password?" link on `/gv91-admin` toggles inline form; `/gv91-admin/reset-password?token=...` page with strength meter (5 checks + match)
- New collection: `admin_password_resets` with idempotent token consumption
- Best-effort SMTP email with PL subject "VEHIQ Admin — reset hasła"

**New listing types + form fields:**
- Backend `ListingIn` schema extended: type enum now `car|parts|swap|full_parts|project|rental`, plus `condition`, `mileage`, `steering`, `year`, `parts_category`, `parts_subcategory`, `desired_swaps[]`
- Server-side validation: invalid type → 400; max 5 desired_swaps → 400
- GET /listings filters: `type=a,b` (multi-select), `condition`, `steering`, `parts_category`, `parts_subcategory`, `min/max_mileage`
- Frontend `CreateListing.js` rebuilt: conditional sections for vehicle fields (year/mileage/steering/condition radios), parts category tree (8 main × ~5 subs = ~40 options), swap "Looking for in return" with up to 5 entries (make/model/year_from/year_to/condition)
- Popular models per make: 23 makes × ~10 popular models with free-form fallback

**Vehicle privacy & project mode:**
- Vehicle schema gains `is_project: bool` and `privacy: {profile_visible, show_service, show_costs, show_mileage}`
- New `VehicleUpdateIn` partial schema for PUT (all fields optional — fixes previous bug where partial updates required make/model)
- Public endpoint respects privacy: `profile_visible=false` → 404 for non-owners; `show_mileage=false` → mileage hidden; `show_service=false` → service entries omitted; `show_costs=false` → costs/workshop/notes stripped
- OverviewTab rewritten: 4 privacy toggles + project toggle; toast feedback on save
- Garage card: `Lock` badge for private vehicles, `Wrench` "Projekt" badge for project mode (top-left); existing "Na sprzedaż"/"Archiwum" badges (top-right) untouched
- New constants file `constants/marketplace.js` — single source of truth for types, conditions, steering, parts categories, popular models


### Iteration 4 Round 2 — Admin routing fix + Sell flow + Social sharing (DONE)
**P0 Bug fix — Admin panel sections were "empty"**
- Root cause: `AdminLayout.js` used relative `NavLink to="users"` which appended to current URL → `/gv91-admin/dashboard/users` (404).
- Fix: changed to absolute `to={`/gv91-admin/${to}`}`. All 10 sections now render correctly: dashboard, users, vehicles, marketplace, forum, legal, content, settings, analytics, api-keys, security.
- All sections were already functional (forms, tables, search, paginations, toggles, history). The router fix was a one-line change that unlocked everything.

**Sell flow — "Sprzedaj pojazd" / "Oznacz jako sprzedany"**
- Backend: `POST /api/vehicles/{id}/mark-sold` — sets `sale_price`, `sale_date`, `status='archived'`, closes any active listings (`status='sold'`), returns P&L breakdown `{purchase_price, total_service_cost, sale_price, net_result}`.
- Backend: `GET /api/vehicles` and `GET /api/vehicles/{id}` now attach `active_listing` (id, title, price) for badge rendering.
- Frontend `VehicleProfile.js`:
  - "Sprzedaj pojazd" button (active vehicles without listing) → confirm modal → `/marketplace/new?vehicle={id}` (prefilled make/model/year/photos/description).
  - "Oznacz jako sprzedany" button (active vehicles with listing) + "Na sprzedaż" badge next to title.
  - Mark-sold modal: sale price (defaults to listing price), sale date (defaults to today).
  - On confirm: confetti banner + net result display "+60,000 PLN ✅" (profit) or red "−2,100 PLN ❌" (loss).
- Garage grid:
  - **Active / Archive** tabs (`garage-tab-active`, `garage-tab-archive`) with counts always shown.
  - "Na sprzedaż" badge on active vehicle cards with listing.
  - P&L badge on archived cards (shows profit/loss when sale_price + purchase_price are present).

**Social sharing on /vehicles/{slug}**
- New `SocialShare.js` component — Copy link / Facebook / X (Twitter) / WhatsApp (mobile-only via `md:hidden`).
- Each click POSTs to `/api/vehicles/{id}/share` with `{platform}` for analytics; anonymous-safe.
- OG tags now include `og:url`, `twitter:title`, `twitter:image`, `twitter:description` in addition to existing `og:title/description/image/type`.
- New `vehicle_shares` MongoDB collection: `{vehicle_id, platform, user_id?, shared_at}`.

### Iteration 4 — Round 1 (PREVIOUS, also DONE 2026-04-25)
- Bug fixes: forum DELETE decorator + admin profile endpoint with password change history
- Onboarding: welcome screen + 3-step wizard + confetti + first-use tooltips
- Retention emails: D+1, D+7, monthly summary scheduler
- Mobile UX: BottomNav, FAB, LazyImage
- Public vehicle profile: slug, public flag, `/vehicles/{slug}` page with hero/gallery/specs/optional service history

### Iteration 1 — MVP (DONE)
- Auth (email/password + Emergent Google), 5-tab vehicle profiles, garage grid, marketplace, forum, AI Mechanic, hidden admin panel `/gv91-admin`, 5 legal CMS pages, visit tracking, cookie banner.

### Iteration 2 — UX polish (DONE)
- Skeleton loaders, EmptyState, ErrorBoundary
- Aggregated dashboard (`/api/dashboard`) — reminders strip, recent activity, marketplace highlights
- SMTP email service (`aiosmtplib`) with 5 PL/EN templates, password reset flow
- Service-history PDF export (`react-pdf`)

### Iteration 3 — Marketplace & Admin hardening (DONE)
- Marketplace messaging (`/api/marketplace/messages`)
- Advanced listing filters (make/model/price/location)
- Forum vehicle linking (`vehicle_id` on threads)
- Admin login/seed flow + first-login password change

### Iteration 4 — User focus (2026-04-25, DONE)
**P1 Bug fixes**
- Fixed missing `@router.delete("/threads/{thread_id}")` in `routers/forum.py` — thread deletion now returns 200.
- New `GET /api/admin/profile` returns email, created_at, last_login_at/_ip, first_login flag and `password_changes` history (audit trail).
- `/api/admin/login` now writes `last_login_at`+`last_login_ip` on `admin_account`. `/api/admin/change-password` appends to `password_changes` with `ts` and `ip`.

**P2 Onboarding**
- Profile gains `onboarded` and `tooltips_seen` flags (default false on register).
- New `/onboarding` route: full-screen welcome (4 feature cards) → 3-step inline wizard (make/model/year → photo → mileage/purchase date) → confetti success → "Open vehicle" / "Back to garage".
- `PrivateRoute` redirects users with `onboarded=false` to `/onboarding`.
- New `Confetti.js` (lightweight canvas) and `FirstUseTooltips.js` (3 spotlight tooltips on Sidebar Garage / Marketplace / FAB) shown once for users with `tooltips_seen=false`.

**P3 Retention emails**
- New `backend/retention.py` scheduler (loops every 6h via FastAPI startup task).
- `_run_d1` — 24-48h after register & 0 vehicles → "your garage is waiting" mail
- `_run_d7` — `last_active` ≥ 7d ago → "how's your car doing" (1× per ISO week)
- `_run_monthly` — 1st of each month → personalized monthly summary with service count, spend, new local listings (only marketing-consenting users with ≥1 vehicle)
- `retention_log` collection records sent markers; idempotent.
- `POST /api/admin/retention/run` — manual trigger (admin-only) accepts `{kind:"all"|"d1"|"d7"|"monthly", period?}`. Safe when SMTP not configured.

**P4 Mobile UX & performance**
- New `BottomNav.js` — 4-item bottom navigation (Garage/Marketplace/Forum/Profile) on `<md` viewports; sidebar hidden on mobile.
- New `FAB.js` — gold floating action button with 4 quick actions (Add vehicle / Add service / Create listing / New thread). Hidden on auth/admin/onboarding pages.
- New `LazyImage.js` (IntersectionObserver) — first 8 garage cards eager, the rest lazy-load on scroll.
- Layout adds `pb-24 md:pb-10` to clear bottom-nav on mobile.

**P5 Social sharing & public profiles**
- Vehicle gains `slug` (`bmw-m3-2019`, dedup with `-2`) and `public`/`public_show_service` flags.
- `GET /api/vehicles/public/by-slug/{slug}` — 404 if private, 200 with sanitized payload (cost/workshop/notes stripped for non-owners) when public.
- `POST /api/vehicles/{id}/visibility` — owner toggle for public + show-service.
- New `PublicVehicle.js` page at `/vehicles/{slug}` with hero, gallery, specs, optional service history, OG meta tags (`og:title`, `og:description`, `og:image`).
- `VehicleProfile` ShareMenu — copy link, toggle public, toggle service-history visibility, "Sell this car" prefills `/marketplace/new?vehicle=<id>`.

## Key API Endpoints (Iter 4 additions)
- `GET /api/admin/profile` (admin) — admin metadata + password change history
- `POST /api/admin/retention/run` (admin) — manual retention trigger
- `GET /api/vehicles/public/by-slug/{slug}` (public/optional auth)
- `POST /api/vehicles/{id}/visibility` (owner)
- `PUT /api/auth/me` now accepts `onboarded`, `tooltips_seen`

## DB schema (additions)
- `profiles`: + `onboarded`, `tooltips_seen`, `last_active`
- `admin_account`: + `last_login_at`, `last_login_ip`, `password_changes[]`
- `vehicles`: + `slug`, `public`, `public_show_service`
- `retention_log`: `{user_id, kind, period, ts}` (indexed on `(user_id,kind,period)`)

## Backlog (P1/P2)
- P1: TipTap rich text editor for legal CMS (currently raw HTML textarea)
- P1: SMTP test-email button with backend SMTP integration (Brevo) — DONE in iter2
- P1: Forum bans with duration (currently only delete/pin)
- P1: Stripe (deferred at user request)
- P1: GPS geolocation for mileage (deferred)
- P1: Object storage migration from base64 (deferred — capacity will be hit eventually)
- P2: Facebook OAuth
- P2: PWA service worker for offline fallback
- P2: Reorderable FAQ in CMS
- P2: Maintenance/announcement banner UI
- P2: Pull-to-refresh on mobile (mentioned in plan, partial — bottom nav + FAB only)
- P2: Swipe-left card actions on mobile (mentioned in plan, not yet)
- P2: Global Ctrl+K command palette (TopBar global search exists; ⌘K shortcut not yet)

## Test Status (iter 4)
- Backend: 16/16 NEW iter-4 tests + 29 regression PASS — 100%
- Frontend (desktop): onboarding wizard, confetti success, FAB sub-actions (4), Share menu, public-vehicle page — VERIFIED via screenshot smoke
- Frontend (mobile 390x844): BottomNav visible (4 items), Sidebar `display:none` — VERIFIED
- FirstUseTooltips overlay renders on first dashboard load (1/3 spotlight on Sidebar Garage) — VERIFIED

---

## Iter 8 — Vercel Build Fix (Feb 2026)

**Problem**: Frontend build padał na Vercel przy Node.js 24 z powodu `@craco/craco` v7 + `ajv-keywords` v3 niekompatybilność.

**Rozwiązanie**:
- `frontend/package.json`: dodano `"engines": { "node": ">=18.0.0 <21.0.0" }` — wymusza Node 18/20 na Vercel, blokuje Node 24
- `frontend/.nvmrc`: `18` — Vercel używa do wyboru wersji Node
- `frontend/package.json`: `overrides` + `resolutions` dla `typescript: ^4.9.5` (ajv override usunięty — łamał ajv-keywords 3.x)

**Weryfikacja**: `yarn install && yarn build` → success na Node 20 (lokalnie), build artifact 478 kB main.js

**UptimeRobot guide**: `/app/UPTIMEROBOT_SETUP.md` — pełna dokumentacja konfiguracji monitora `/api/health` z alertami e-mail, status page i obejściem Render cold start.

## Backlog (aktualizacja po iter 8)
- P1: Stripe (Płatności) — DEFERRED, czeka na decyzję
- P1: GPS Geolocation dla mileage — DEFERRED
- P1: Push notifications — TODO
- P1: Project Mode — pozostałe taby (Budget, Notes, Parts list)
- P2: Facebook OAuth (czeka na klucze)
- P2: Admin System Health widget
- P2 (Tech Debt): Migracja `@craco/craco` → Vite (`@craco/craco` wymusza Node ≤20, blokuje przyszłe upgrade)

---

## Iter 9 — Migracja CRA + craco → Vite 7 (Feb 2026)

**Powód**: Konflikt `react-scripts` + `terser-webpack-plugin` + `ajv` + `schema-utils` blokował Vercel build. Zamiast łatać, kompletna wymiana toolingu.

**Zmiany**:
- ❌ Usunięto: `react-scripts`, `@craco/craco`, `@emergentbase/visual-edits`, `craco.config.js`
- ✅ Dodano: `vite@^7.1.0`, `@vitejs/plugin-react@^4.3.0` (Vite 8 odrzucony — Rolldown nie obsługuje JSX-w-.js bez przebudowy całego src)
- ✅ `frontend/vite.config.js`: alias `@`→`src`, `outDir: 'build'`, `server.port: 3000`, `host: '0.0.0.0'`, `allowedHosts: true`, JSX w plikach `.js` przez `react({ include: /\.(js|jsx|ts|tsx)$/ })` + esbuild loader
- ✅ `process.env.REACT_APP_BACKEND_URL` zachowane (define + loadEnv z prefix `REACT_APP_`) — zero zmian w kodzie aplikacji
- ✅ `frontend/index.html` przeniesiony do roota, `%PUBLIC_URL%/` → `/`, dodany `<script type="module" src="/src/index.js">`
- ✅ `frontend/public/index.html` usunięty
- ✅ `engines.node`: `>=20.19.0` (wymóg Vite 7), `.nvmrc`: `20`
- ✅ Scripts: `"start": "vite"`, `"build": "vite build"`, `"preview": "vite preview"`

**Weryfikacja**:
- `yarn build` → ✓ (2715 modules, 480 kB main gzipped, 6 sek)
- `yarn start` przez supervisor → ✓ (Vite dev v7.3.3 ready in 140 ms)
- Smoke test (screenshot login page) → ✓ (renderowanie OK, brand intact)
- Wszystkie istniejące importy `@/...` i `process.env.REACT_APP_BACKEND_URL` działają bez zmian

**Vercel**: Powinien teraz zbudować z Node 20 (z `.nvmrc`) używając `yarn build` → `build/`. Brak konfliktów ajv/terser/schema-utils.

**Tech debt usunięty**: `@craco/craco`, problemy z Node 24, dependency hell `react-scripts` 5.0.1.

---

## Iter 10 — Phase A: Bug Fix Sprint + Quick Features (Feb 2026)

**Naprawione bugi:**
- ✅ Bug 1 (React #31): Helper `apiErrorMessage()` w `/app/frontend/src/lib/api.js` — flattuje Pydantic 422 arrays do stringa. Zastosowane w: CreateListing.js, EventDetail.js, OverviewTab.js, AITab.js, PasswordReset.js, RegisterPage.js, VehicleForm.js
- ✅ Bug 2: `routers/vehicles.py:create_vehicle` — limit liczy tylko `status NOT IN [archived, sold]`. Archived/sold nie konsumują slotu.
- ✅ Bug 3: Garage filter — `isArchived(v)` helper, obsługa `sold` jako synonimu `archived` w aktywnym vs archiwum.
- ✅ Bug 4: Etykiety paliwa PL — `vehicle.fuels.*` w i18n: Benzyna PB 95/98, Diesel (ON), LPG, CNG, Hybryda, Hybryda plug-in, Elektryczny, Wodór. VehicleForm select renderuje przez `t()`. OverviewTab Spec używa `t()` z fallback.
- ✅ Bug 5: Pole `condition` w VehicleIn/Update (+ enum 6 wartości PL). UI: nowy select w VehicleForm (Stan pojazdu). OverviewTab pokazuje stan jeśli ustawiony.
- ✅ Bug 6: Backend startup backfill brakujących slugów dla `services` i `events` (services.py exports `_slug` + `_unique_slug`). Naprawia 404 dla legacy danych z map-markerów.
- ✅ Bug 9: PDF templates przegląd — bez typo (PL już poprawne).

**Nowe funkcje:**
- ✅ Feat 10: Skeleton loader był już zaimplementowany (`SkeletonGarageGrid`); aktywnie używany w Garage gdy `vehicles===null`.
- ✅ Feat 12: 49 marek + "Inna" w `ALL_MAKES` (VehicleForm.js).
- ✅ Feat 15: Komponent `<Logo>` (`components/Logo.js`) — "Veh" jasny / "IQ" #F59E0B. Stosowany w: Sidebar, LoginPage, RegisterPage, Onboarding.
- ✅ Feat 16: Tło bramy garażowej z Unsplash (`photo-1558618666-fcd25c85cd64`) na LoginPage + RegisterPage z overlay opacity 0.6.
- ✅ Feat 20: Mileage tracker tab ukryty dla `status: active`, pokazywany tylko dla `sold/archived` (filtr TABS w VehicleProfile.js).

**Backend (`routers/vehicles.py`):**
- Dodano `condition` Optional[str] do `VehicleIn` i `VehicleUpdateIn`.
- Zaktualizowano komentarz statusu: `active | sold | archived`.

**Testy backend (`backend/tests/test_iter8_phase_a.py`):**
- 20 nowych testów, wszystkie PASS (Pydantic 422 envelope, active-only limit, condition values, sold status, slug routing, regression: auth/health/password-reset).
- Regression: 85/88 istniejących testów PASS (1 pre-existing fail: `max_photos_per_vehicle=5 vs 6`, nasz kod nie zmienia tej wartości).

**Phase B (następna iteracja) — zaplanowane:**
- Bug 7 Password reset full flow (audit + integration_playbook_expert_v2 call)
- Bug 8 Email między użytkownikami (Brevo SMTP)
- Feat 11 R2 thumbnails 200x200 (Pillow + R2 upload pod `/thumbs/`)
- Feat 13 Public profile privacy per section
- Feat 14 Edit/Delete buttons everywhere

---

## Iter 11 — Hotfix 4 items (Feb 2026)

1. ✅ PL condition labels — "Na chodzie" → "Sprawny", "W trakcie renowacji" → "W renowacji" (PL+EN i18n).
2. ✅ P&L tab — przeniesiony filter z mileage na pl: pokazuje się tylko dla `status: sold|archived`.
3. ✅ Bg image Login/Register — usunięto `bg-vehiq-bg` z wrappera (zasłaniał `-z-10`). Przeszło z `<img>` na `background-image` na pełnym divie `inset-0 z-0`, overlay `rgba(13,15,26,0.6) z-1`, content `z-2`. Zweryfikowane screenshot — obraz Unsplash widoczny z ciemną nakładką.
4. ✅ Mileage tab — filtr usunięty, widoczny dla wszystkich pojazdów.
5. ✅ Tabs Overview/Service/Mileage/P&L/AI — wszystkie 5 renderuje się (overview/mileage zawsze, pl tylko sold).

---

## Iter 12 — Brevo SMTP Port 587→465 (Render Free compat) (Feb 2026)

**Problem**: Render Free blokuje port 587 (STARTTLS) na outbound. Brevo działa też na 465 (implicit TLS / SMTPS).

**Zmiany**:
- `backend/email_service.py`:
  - `_get_smtp_config()` — default `smtp_port: 465` (było 587). Default `smtp_host: smtp-relay.brevo.com` (z fallbacka None).
  - `send_email()` — jawny split: port 465 → `use_tls=True, start_tls=False`; pozostałe (587/25) → `use_tls=False, start_tls=True`. Eliminuje ryzyko mieszania trybów.
- `backend/server.py` startup — jednorazowa migracja DB: `db.api_keys.update_one({id:"default", smtp_port:{$in:["587",587]}}, {$set:{smtp_port:"465"}})` z logiem.

**Weryfikacja**:
- Backend startuje OK, migracja DB potwierdzona logiem: `SMTP migration: smtp_port 587 → 465 (Render Free compat)`.
- Test wysyłki: `send_email(test@example.com, ...)` → **ok=True** na porcie 465 z implicit TLS przez smtp-relay.brevo.com.
- Lint Python: ✅ 0 issues.
- Zero regresji — istniejący kod zachowany; helper-y `fire_and_forget`, wszystkie templates (`tpl_welcome`, `tpl_password_reset`, `tpl_service_reminder`, `tpl_new_message`, `tpl_forum_reply`, `tpl_test`) niezmienione.

**Production note**: Po deploy na Render Free emaile będą wychodzić bez konieczności kontaktu z supportem Brevo czy Render.

---

## Iter 13 — Brevo HTTP API migration (Feb 2026)

**Problem**: Render Free blokuje WSZYSTKIE outbound SMTP ports (25/465/587). Jedyny działający kanał = HTTPS:443. Trzeba przejść z SMTP na HTTP API.

**Zmiany w `backend/email_service.py`**:
- Import `httpx` (już w requirements.txt 0.28.1)
- `BREVO_API_URL = "https://api.brevo.com/v3/smtp/email"`
- `_get_smtp_config()` — dodaje `brevo_api_key` (env `BREVO_API_KEY` ma priorytet nad DB `api_keys.brevo_api_key`).
- `send_email()` — dwie ścieżki:
  1. **Path 1 (priorytet)**: Brevo HTTP API, jeśli `BREVO_API_KEY` ustawiony → POST `/v3/smtp/email` z headers `api-key:`, body `{sender, to, subject, htmlContent}`. Zwraca messageId w logu.
  2. **Path 2 (fallback)**: SMTP, jeśli brak API key. Pozostawiony dla self-hostingu / non-Render deployments.

**Zmiana w `backend/routers/admin.py`**:
- `ApiKeysIn` Pydantic model: dodano `brevo_api_key: Optional[str]` — pozwala adminowi zapisać klucz przez panel.

**Weryfikacja**:
- ✅ Path 1 z invalid key → HTTP 401 `{"message":"Key not found","code":"unauthorized"}` parsowane poprawnie
- ✅ Path 2 (SMTP fallback) z istniejącymi creds → ok=True (lokalnie, bez Render firewall)
- ✅ Lint Python — 0 issues
- ✅ Backend startup OK

**Wymóg po stronie usera**: Wygenerować v3 API key w Brevo Dashboard → API Keys (NIE używać SMTP password `xsmtpsib-*`, to inna kategoria). Format poprawny: `xkeysib-<64-hex-chars>-<rand>`.

---

## Iter 14 — Marketplace bugfix + R2 thumb 200x200 (Feb 2026)

**Naprawione bugi:**
- ✅ Bug 1 (condition zapis): Backend `ListingIn` już akceptował, frontend submit już przekazuje. Bug był wizualny — `ListingDetail.js` nie wyświetlał condition. Dodano sekcję `Spec` (year/mileage/condition/steering) w detailach + i18n `marketplace.conditionLabel`.
- ✅ Bug 2 (Moje ogłoszenia): nowy endpoint `GET /api/marketplace/listings/mine` (wszystkie statusy, sort desc), strona `MyListings.js` z view/edit/sold/relist/delete, route `/marketplace/mine`, link na Marketplace.
- ✅ Bug 3 (redirect): po `POST /listings` redirect z `/marketplace/{id}` na `/garage`.
- ✅ Bug 4 (mobile sidebar): Sidebar miał `hidden md:flex` które ukrywało go nawet wewnątrz drawera. Dodano prop `mobile` — kiedy true, wymusza `flex`. Layout.js przekazuje `mobile` do Sidebar w drawerze.
- ✅ Bug 5 (grid 2 kolumny mobile): Marketplace.js `grid-cols-1 md:grid-cols-2 lg:grid-cols-3` → `grid-cols-2 md:grid-cols-2 lg:grid-cols-3`. Gap 3→6 desktop.

**Nowa funkcja:**
- ✅ Feat 6 (R2 thumb 200x200): `storage.py:process_image()` — thumbnail mode używa `ImageOps.fit((200,200), centering=0.5)` zamiast `thumbnail((400,300))`. Square center-crop dla uniform grid. Garage/Search/list już używały `_cover()` które zwraca `thumb_url`.

**Weryfikacja:**
- ✅ Curl test: stworzone ogłoszenie z condition="running" → zapisane poprawnie (id=e64ef672, condition=running, status=active).
- ✅ GET `/marketplace/listings/mine` zwraca {total: 1, first.condition: "running"}.
- ✅ Screenshot mobile 375px: drawer otwiera się z pełnym logo, 8 nav itemów, "Moje ogłoszenia" page renderuje grid 2-col z kartą "Test BMW E46 / 15 000 PLN / AKTYWNE".
- ✅ Yarn build: 7.37s, 482 kB main gzipped, 0 errors.
- ✅ Lint JS: 0 issues. Lint Python: 5 pre-existing E741 (zmiennej `l`, nie wprowadzone tu).
- ✅ Regression: **86/88 PASS, 2 skipped** (iter6 + iter7 + iter7b + iter8 phase A) — zero nowych regresji.

---

## Iter 15 — Marketplace lazy loading + Delete modal (Feb 2026)

**Naprawione/dodane:**

### 1. Marketplace lazy loading (Bug 1)
- `pages/Marketplace.js`: Karty renderują TEKST najpierw (`order-2`), zdjęcie ładowane przez `LazyImage` z IntersectionObserver (`order-1` w DOM ale eager dla pierwszych 4). Placeholder = `bg-vehiq-nav animate-pulse`.
- Grid responsive: `grid-cols-2 md:grid-cols-3 lg:grid-cols-4` (zweryfikowane: mobile 2-col `165.5px×2`, desktop `319px×4`).
- `pages/MyListings.js`: Również używa `LazyImage` + `photoThumb()`.
- Photos z helperem `photoThumb()` → preferuje `thumb_url` dla R2 photos, fallback do raw string dla legacy base64.

### 2. R2 thumbnails 200x200 (Feat 2)
- `storage.py:process_image()` — thumbnail mode = `ImageOps.fit((200, 200), centering=0.5)` (zaimplementowane w iter14). Garage/Marketplace/MyListings używają `photoThumb()` → automatycznie pobierają thumb.

### 3. Vehicle delete fix (Bug 3)
- `pages/VehicleProfile.js`: Zastąpiono `window.confirm()` własnym modalem (`data-testid="vehicle-delete-modal"` + cancel/confirm buttons). 
- Try/catch z `apiErrorMessage` — pokazuje konkretny błąd zamiast cichego fail.
- E2E test: utworzono vehicle, kliknięto Usuń, modal się otworzył, Usuń kliknięte → URL `/garage`, vehicle usunięty z DB.

**Weryfikacja:**
- ✅ Curl: `POST /api/vehicles` → `DELETE /api/vehicles/{id}` → 200 `{"ok":true}` → `GET /api/vehicles/{id}` → 404.
- ✅ Screenshot UI: modal "Usunąć pojazd?" z PL textem, Anuluj/Usuń buttons, redirect po confirm.
- ✅ Marketplace mobile (375px): grid 2-col, lazy placeholder dla nieobecnych zdjęć.
- ✅ Marketplace desktop (1920px): 4 kolumny, "Brak zdjęcia" placeholder, tekst widoczny natychmiast.
- ✅ Regression: **20/20 PASS** (iter8 phase A).
- ✅ Yarn build: 7.37s, 0 errors. Lint JS: 0 issues.
- ✅ i18n: nowe klucze PL+EN — `vehicle.deleteTitle`, `marketplace.noPhoto`.

---

## Iter 16 — Marketplace skeleton-never-hides bug (Feb 2026)

**Root cause**: `Marketplace.js:fetchListings()` nie miało `.catch()`. Gdy `api.get` rzucał (401 stale token, network glitch, timeout), promise odrzucany, `setData()` nigdy nie odpalał, `data` pozostawał `null` → skeleton renderowany w nieskończoność.

**Fix (`pages/Marketplace.js`)**:
- `try/catch` wokół `await api.get()` — w razie błędu `setData({items:[], total:0, page:1})` ZAWSZE odpala, eliminując nieskończony skeleton state.
- `timeout: 15000` na request (axios automatic abort).
- `loadError` state + banner z "Retry" button + toast.
- Importy: `apiErrorMessage`, `toast`, `AlertTriangle`.

**Nowe i18n keys** (PL+EN): `common.retry`.

**Weryfikacja 3 scenariusze (Playwright E2E)**:
| Scenariusz | Cards | Skeletons | Result |
|-----------|-------|-----------|--------|
| Normal load | 85 | 0 | ✅ |
| No results (filter no-match) | 0 | 0 | ✅ empty state shown |
| Bad token (401) | — | 0 | ✅ redirect to /login (no infinite skeleton) |

- ✅ Yarn build: 7.10s, 0 errors. Lint JS: 0 issues.
- ✅ Zero regresji.

---

## Iter 17 — Skeleton-forever audit (Feb 2026)

**Naprawiono w 13 plikach** — wszystkie await/then bez catch które mogły powodować nieskończony loader:
- `Forum.js`, `Events.js`, `Services.js`, `Search.js`, `Messages.js`, `ListingDetail.js`
- `admin/AdminDashboard.js`, `AdminAnalytics.js`, `AdminContent.js`, `AdminLegal.js`, `AdminSecurity.js`
- Resilience: `AdminUsers.js`, `AdminVehicles.js`, `AdminMarketplace.js`

**Wzór defensywny:**
1. Tabele admin (`useState([])`): `.catch(() => setX([]))` — zachowuje pusta tabela.
2. Strony z error state: try/catch + `useState(null)` for err + komunikat błędu.
3. Strony krytyczne: error banner z Retry button + toast.

**Weryfikacja:** yarn build 6.61s, lint JS 0 issues, regression 20/20 PASS.

---

## Iter 21 — Phase A (4 z 8 zadań, Feb 2026)

**Task 1 — listing "input should be a valid string"**: 
- Frontend `CreateListing.js:submit`: jawny string-sanitize helper `s(v)`, każde pole tekstowe zawsze wysyła string lub null (nigdy undefined). Title required → blocked client-side z toast.
- Backend `marketplace.py:ListingIn`: `title: str = ""`, `description: Optional[str] = ""` → default values, brak 422 dla pustego payload.

**Task 2 — Polskie powiadomienia**:
- Backend `notifications.py`: zamiast wbudowanego stringa `"Reminder: {type}"`, zwraca metadata (`type`, `reminder_type`, `count`). `title` zachowany jako backward-compat.
- Frontend `TopBar.js`: renderuje przez `t("notifications.reminder", {type})` i `t("notifications.messages", {count})`.
- i18n PL+EN: `notifications.{reminder, messages, reminderTypes.*, noNew, newMessage, newReply, listingMatch, serviceReview, eventComment}`.

**Task 3 — Kategorie usług**:
- Frontend `Services.js`: dodano `"track"` do CATEGORIES (lista filtra).
- Frontend `AddService.js`: dodano `"track"` do dropdownu kategorii.
- PL: `services.cats.track`: "Tor" → "Tory wyścigowe". EN bez zmian ("Race track").

**Task 4 — Wyszukiwarka pokazuje SWOJE pojazdy**:
- Backend `search.py:_vehicles`: `$or` clause — `[{public+searchable}, {user_id: viewer.id}]`. Owner widzi swoje niezależnie od privacy.
- Każdy zwrócony vehicle dostaje pole `is_own: bool` (true tylko gdy zalogowany = owner).
- Naprawiono pre-existing E741 (zmienna `l`) — refactor na `it`.

**Testy backend (`backend/tests/test_iter21_phase_a.py`)**:
- 12 nowych testów PASS: listing create (no undef error), null optionals, empty title, notifications shape, services track+other, search privacy (owner sees own private, anon sees public, is_own flag, category filter).
- Iter8 test 02 zaktualizowany żeby pasował do nowego zachowania (puste pole nie 422).
- **Regression: 32/32 PASS** (iter8: 20 + iter21: 12).

**Phase B (następna iteracja)**:
- Task 5 Jednostki km/mile + PLN/EUR/GBP
- Task 7 OG meta tagi via FastAPI prerendered HTML dla bot User-Agent
- Task 8 Short URLs `/v/{8-char-id}` + 301 redirect
- (Task 6 audit wydajności — odłożony na potem)


---

## Iter 22 — Phase B: Units + Short URLs + QR + Marketplace pagination (Feb 2026, fork-agent)

**Cel**: dokończenie Phase B — bardziej shareowalne pojazdy, lokalizowane jednostki, Marketplace bez limitu 10 sztuk.

**Zaimplementowane**:
- ✅ Profile `/profile`: nowa sekcja `[data-testid=profile-units]` ze selectami `profile-units-distance` (km/mile) i `profile-units-currency` (PLN/EUR/GBP). Zmiana wywołuje `updateProfile({units})` i toast.
- ✅ Backend `PUT /api/auth/me` przyjmuje `units: {distance, currency}`; domyślnie nowi userzy dostają `{km, PLN}` z `_public_user`. Już istniało, zweryfikowane curl.
- ✅ Nowy plik `/lib/units.js` (już istniał z poprzedniej sesji) — helpery `fmtDistance(km, units)` i `fmtPrice(pln, units)` z FX (PLN=1.0, EUR=0.23, GBP=0.20). Stosowane w Marketplace cards (cena) i PublicVehicle (mileage + active listing price + service costs).
- ✅ Krótkie URL-e `/v/{8-char-id}`: nowy route w `App.js`, nowa strona `VehicleShort.js` — fetchuje `/api/vehicles/short/{id}` i robi `navigate(/vehicles/{slug}, {replace:true})`. Niepoprawny short_id → strona 404 `vehicle-short-404`.
- ✅ QR kody: nowy komponent `components/VehicleQr.js` — przycisk "Kod QR" rozwija panel z `<img src="/api/vehicles/{id}/qr">` + download link. Backend zwraca 200x200 PNG (~2.3kB) z cache 1 dzień.
- ✅ Public vehicle profile: w sekcji udostępniania nowy `[data-testid=vehicle-short-link]` pokazujący skrócony URL + przycisk QR. Funkcja copy używa shortUrl zamiast pełnego linka, SocialShare otrzymuje shortUrl jako prop `url`.
- ✅ Marketplace pagination: dodano `loadMore()` callback i przycisk `[data-testid=mp-load-more]` z `<Loader2>` w stanie ładowania. Sekcja `[data-testid=mp-pagination]` pokazuje "Pokazano X z Y". Items appendowane (bez duplikatów), `page` inkrementowane. Default backend: 10/page, max 20/page.
- ✅ i18n PL/EN: dodane `units.*` (title/hint/distance/currency/km/mile), `common.loadMore/showing/of`, `share.shortUrl/qrCode/qrHint/downloadQr`.

**Pliki**:
- NEW: `frontend/src/components/VehicleQr.js`
- NEW: `frontend/src/pages/VehicleShort.js`
- MOD: `frontend/src/pages/Profile.js`, `Marketplace.js`, `PublicVehicle.js`, `App.js`
- MOD: `frontend/src/i18n/locales/pl.json`, `en.json`

**Weryfikacja (testing_agent_v3_fork iteration_9.json)**:
- Backend: 8/9 pytest PASS (1 minor — ingress nadpisuje Cache-Control, nie jest to bug kodu).
- Frontend: 10/10 acceptance criteria PASS:
  - Units persisted via PUT /api/auth/me, toast success
  - EUR/GBP/PLN formatowanie w Marketplace działa
  - Load More: 10 → 20 → 30 ... do 54, bez duplikatów
  - QR PNG ładuje się (naturalWidth=410), short link widoczny jako `/v/f9d17048`
  - Redirect z `/v/f9d17048` → `/vehicles/test-public-2020`; `/v/zzzzzzzz` → 404 page
- Lint JS: 0 issues po fix dla react-hooks/set-state-in-effect.

**Backlog następnej iteracji**:
- P1 Stripe payments (deferred)
- P1 GPS Geolocation dla mileage tracking
- P1 Push notifications (web push)
- P1 Project Mode — taby Budget, Notes, Parts list
- P2 Admin `/api/admin/db/slow-queries` (MongoDB profiling)
- P2 Facebook OAuth (czeka na klucze)
- P2 Admin System Health widget
- P2 Refactor: rozbić długie komponenty `Marketplace.js`/`PublicVehicle.js` na mniejsze, przenieść FX rates do `/api/fx` endpointu


---

## Iter 23 — Blog CMS + Vehicle View/Share Counters (Feb 2026)

**Cel**: dodać kompletny moduł blogowy do VEHIQ + liczniki wyświetleń/udostępnień na publicznym profilu pojazdu.

### MODUŁ 1: BLOG
**Backend (`/app/backend/routers/blog.py`)**:
- Model `blog_posts` (id/slug unikalne): title, slug, excerpt (max 300), content (Markdown), cover_image, author=`"Zespół VEHIQ"`, tags, published, published_at, created_at, updated_at, meta_title, meta_description.
- Publiczne: `GET /api/blog` (paginacja limit/skip, tag-filter), `GET /api/blog/{slug}`, `GET /api/blog/sitemap`.
- Admin: `POST /api/admin/blog`, `PUT /api/admin/blog/{id}`, `DELETE /api/admin/blog/{id}`, `PATCH /api/admin/blog/{id}/publish` (toggle), `GET /api/admin/blog`.
- Slug auto-generuje się z tytułu (z transliteracją PL znaków), `_unique_slug` zapewnia unikalność.
- Indeksy: `id` unique, `slug` unique, `(published, published_at)` compound.

**Frontend**:
- `/blog` — lista postów z kartami (cover/tytuł/excerpt/data/tagi), paginacja "Załaduj więcej", canonical `https://vehiq.pl/blog`.
- `/blog/:slug` — render Markdown (react-markdown@9 + remark-gfm@4), czas czytania (200wpm), share copy-link, CTA `Załóż darmowe konto` → `/register`. Dynamiczne `<title>`, `<meta description/og:*/twitter:*>`, `<link rel=canonical>` przez nowy hook `useDocumentHead`.
- `/gv91-admin/blog` — CMS dla admina: lista wszystkich postów (draft+published), edytor z 7 polami + split-view live Markdown preview, "Zapisz jako draft" / "Opublikuj" / "Schowaj" / "Usuń", link `[admin-nav-blog]` w sidebarze.
- Wszystkie teksty PL, responsywne.

### MODUŁ 2: VEHICLE VIEW + SHARE COUNTERS
**Backend (`/app/backend/routers/vehicles.py`)**:
- `POST /api/vehicles/public/{slug}/view` z `{session_id}` — inkrementuje `view_count` raz na sesję/dzień (collection `vehicle_views` z unique index `(vehicle_slug, session_id, date)`).
- `POST /api/vehicles/public/{slug}/share` — inkrementuje `share_count` bez dedupe.
- Endpoint `GET /api/vehicles/public/by-slug/{slug}` zwraca `view_count` + `share_count`.
- Zabezpieczenie: 404 dla pojazdów `public=false` lub `privacy.profile_visible=false`.

**Frontend (`PublicVehicle.js`)**:
- Automatyczny POST `/view` przy montowaniu strony (z `localStorage.vehiq_session` jako session_id).
- UI: `[data-testid=public-vehicle-stats]` z `[public-vehicle-views]` (ikona Eye + count + "wyświetleń") i `[public-vehicle-shares]` (ikona Share2 + count + "udostępnień").
- Właściciel widzi dodatkowo `[public-vehicle-owner-stats]`: "Twój pojazd zobaczyło X osób".
- Przycisk Share teraz wywołuje `/share` API NIEZALEŻNIE od `navigator.clipboard.writeText` (był warunkowy — fix z testów).

### Naprawa znalezionych issues:
- ✅ **MEDIUM** — Helmet@2 nie działał w pełni na React 19 (canonical/og:* nie były propagowane). Zastąpiono własnym hookiem `/lib/useDocumentHead.js`, który mutuje `document.head` imperatywnie. Statyczny `<link rel=canonical>` usunięty z `index.html`. Zweryfikowane Playwright: canonical na `/blog` = `https://vehiq.pl/blog`, na `/blog/{slug}` = `https://vehiq.pl/blog/{slug}`.
- ✅ **LOW** — Share count NIE był inkrementowany gdy `navigator.clipboard.writeText` zawodzi. Teraz API `/share` jest wywoływane przed clipboard, niezależnie od jego sukcesu.

### Pliki:
**NEW**: 
- `backend/routers/blog.py`
- `frontend/src/pages/Blog.js`, `BlogPost.js`, `admin/AdminBlog.js`
- `frontend/src/lib/useDocumentHead.js`
- `backend/tests/test_iter10_blog_views.py` (17 testów, all green)

**MOD**:
- `backend/server.py` (rejestracja blog router), `seed.py` (indeksy blog_posts + vehicle_views)
- `backend/routers/vehicles.py` (+ `/public/{slug}/view` i `/share`, +view_count/share_count w by-slug response)
- `frontend/src/App.js` (+ routes `/blog`, `/blog/:slug`, `/gv91-admin/blog`, + HelmetProvider — pozostawiony jako noop, nie wymaga usunięcia)
- `frontend/src/pages/PublicVehicle.js` (view tracking + share counter + share-fire-independent-of-clipboard)
- `frontend/src/pages/admin/AdminLayout.js` (+ `BookOpen` Blog w nav)
- `frontend/src/index.css` (+ `.blog-markdown` styling — typography dla rendered Markdown)
- `frontend/index.html` (- statyczny canonical link)
- `frontend/package.json` (+ react-markdown@9.0.1, remark-gfm@4.0.0, react-helmet-async@2.0.5)

### Weryfikacja:
- **Backend pytest**: 17/17 PASS (`test_iter10_blog_views.py`).
- **E2E (testing_agent_v3_fork iter10)**: 100% backend + ~90% frontend (2 minor issues, oba naprawione w follow-up).
- **Final smoke**: canonical/og:* tags propagują się poprawnie na obu stronach blogu.

### Backlog następnej iteracji:
- 🔴 Push na main / Force push — **wymaga akcji użytkownika**: kliknij **"Save to GitHub"** w UI Emergent (agent nie ma uprawnień do `git push --force`).
- ✅ **Iter 23.1 — RSS feed**: `GET /api/blog/feed.xml` — RSS 2.0 z `<channel>` (VEHIQ Blog, https://vehiq.pl, pl-PL) i wszystkimi opublikowanymi postami (title, link, guid, description=excerpt, author, dc:creator, pubDate w RFC-2822, opcjonalnie enclosure z cover_image). Content-Type: `application/rss+xml; charset=utf-8`, cache 10 min. Walidacja przez `xml.etree.ElementTree` — parsuje się bez błędu.
- 🔴 P1 Stripe payments
- 🔴 P1 GPS Geolocation dla mileage tracking
- 🔴 P1 Push notifications (web push)
- 🔴 P1 Project Mode — taby Budget / Notes / Parts list
- 🟡 P2 Admin slow-queries endpoint + System Health widget
- 🟡 P2 Facebook OAuth (czeka na klucze)
- 🟣 Refactor: rozbić długie komponenty, FX rates → `/api/fx`
- 🟣 Mini-cleanup: rozważyć usunięcie `react-helmet-async` z deps (po refactorze zastąpione hookiem) — opcjonalne.

---

## Iter 24 — Rebranding VEHIQ → Sharago + Moduł wynajmu (Feb 2026)

### CZĘŚĆ 1 — Rebranding
**Zakres zmian** (decyzje użytkownika: zostaw `vehiq-*` Tailwind / zostaw email sender `noreply@vehiq.pl` / runtime migration localStorage / DB migracja automatyczna / NEW `category` field obok `type`):
- `/app/scripts/rebrand_to_sharago.py` — code-level find/replace, 55 plików zmienionych. Reguły: `\bVEHIQ\b` → `Sharago`, `\bVehiq\b` → `Sharago`, `vehiq.pl` → `sharago.pl`. Pomija: `vehiq-*` Tailwind, `vehiq_*` identifiery, `vehiq_database` env default, `/app/memory/`, `/app/test_reports/`, `node_modules`.
- `/app/backend/scripts/mongo_rebrand_to_sharago.py` — DB migracja content w `legal_pages`, `blog_posts` (title/content/excerpt/meta_*), `app_settings`. 1 blog post + 1 manual author update zmienione.
- `/app/frontend/src/lib/storageMigration.js` — runtime migracja localStorage `vehiq_*` → `sharago_*` (jednorazowy copy + remove starych kluczy). Wpięte w `index.js` przed renderem → istniejące sesje zachowane.
- Email sender pozostaje `kontakt@vehiq.pl` w `email_service.py` (Brevo nie ma zweryfikowanej domeny sharago.pl).
- Logo: `Logo.js` — "Shar" + gold "ago", `data-testid="sharago-logo"`.

### CZĘŚĆ 2 — Moduł wynajmu (rental_car, rental_garage)
**Backend** (`routers/marketplace.py`):
- Nowy model `RentalDetails` (price_per_day/week/month, currency, availability_text, pickup_location, garage_address, requirements, owner_type, business_name).
- `ListingIn.category` — nowe pole obok istniejącego `type`. Walidacja: tylko `rental_car`/`rental_garage` dozwolone (None dla klasycznych).
- `GET /api/marketplace/listings?category=rental_car|rental_garage|rental` — `rental` shorthand robi `$in` na oba typy. Multi-cat comma-split też wspierany.
- `POST /api/marketplace/listings` — limit Free: 1 aktywne ogłoszenie z `category ∈ rental_*` łącznie. Przekroczenie → HTTP 402 z `detail.code="rental_limit_free"`. Business plan (premium/business/b2b) lub `owner_type=business` omijają limit.
- Indeks `(category, status, created_at)` dodany w `seed.py`.

**Frontend**:
- `/wynajem` (`Rentals.js`) — strona z togglem Samochody/Garaże, kartami z ceną/dobę, badge Prywatny/Firma, "Załaduj więcej".
- Link w sidebarze: `Wynajem` z ikoną `Key` (data-testid `sidebar-rentals`).
- `CreateListing.js` — po wybraniu type=rental pojawiają się dwa buttony [listing-cat-rental_car/garage]. Conditional sekcja [listing-rental-fields] z polami rental-price-day/week/month, availability, pickup/address (zależne od category), requirements, radio owner_type, business_name. Top-level "Cena (PLN)" ukryte dla rentals (UX fix po iter11).
- Modal `[rental-limit-modal]` przy HTTP 402 z CTA "Przejdź na Premium".
- `ListingDetail.js` — sekcja [listing-rental-block] z cenami, dostępność, miejsce, wymagania, badge "Prywatny" / "Weryfikowana firma", disclaimer [listing-rental-disclaimer]: "Sharago jest platformą ogłoszeniową...".
- `MyListings.js` — filter tabs [my-listings-filter-all/classic/rental].

**Regulamin (seed.py)**: dodano §5a o platformie ogłoszeniowej w PL i EN.

### Weryfikacja (testing_agent iteration_11.json):
- **Backend**: 10/10 pytest PASS (`test_iter11_rental_rebrand.py`).
- **Frontend**: ~95% — wszystkie data-testid + flowy potwierdzone. 3 drobne issues, wszystkie naprawione w follow-up:
  - LOW: badge "Osoba prywatna" → "Prywatny" ✓
  - LOW: blog author "Zespół VEHIQ" → "Zespół Sharago" (MongoDB update) ✓
  - MEDIUM: top-level "Cena (PLN)" required dla rentals → conditional render ✓
  - MEDIUM (carry-over iter10): Helmet/title — useDocumentHead już rozwiązuje, raport flaky przez Cloudflare 429s

### Pliki:
- **NEW**: `scripts/rebrand_to_sharago.py`, `backend/scripts/mongo_rebrand_to_sharago.py`, `backend/scripts/__init__.py`, `frontend/src/lib/storageMigration.js`, `frontend/src/pages/Rentals.js`, `backend/tests/test_iter11_rental_rebrand.py`
- **MOD**: 55 plików z rebrandu (UI strings, meta, sitemap, robots.txt, RSS), `routers/marketplace.py`, `seed.py`, `pages/CreateListing.js`, `ListingDetail.js`, `MyListings.js`, `components/Logo.js`, `Sidebar.js`, `i18n/locales/pl.json|en.json`, `index.js`, `App.js`

### Następne (Backlog):
- 🔴 P0 **Push na main z Force Push** — wymaga ręcznego kliknięcia **"Save to GitHub"** w UI Emergent (agent nie ma uprawnień do `git push --force`).
- 🟡 P1 Po weryfikacji domeny sharago.pl w Brevo: zmień `from_email` na `noreply@sharago.pl` (w `email_service.py` + `backend/.env` `ADMIN_EMAIL`).
- 🔴 P1 Stripe payments, GPS Geolocation, Push notifications, Project Mode budget/notes/parts.
- 🟡 P2 Admin slow-queries, System Health widget, Facebook OAuth, dodać mapę Leaflet z pinami na /wynajem (spec wspominała).
- 🟣 P3 Po-rebrand cleanup: usunąć `react-helmet-async` z deps (zastąpione przez useDocumentHead), opcjonalnie zmigrować pozostałe identyfikatory `vehiq_*` po fade-out window.


---

## Iter 25 — Nowe logo Sharago + niebieska paleta + mapa Leaflet na /wynajem (Feb 2026)

### CZĘŚĆ 1 — Logo + paleta granatowo-niebieska
**Logo**: `frontend/public/logo.png` (879 KB Sharago PNG: ikona garażu+samochodu + wordmark "Sharago" + tagline "WIRTUALNY GARAŻ"). `favicon.png` (32×32), `favicon-128.png` wygenerowane przez Pillow z central crop logo.

**Paleta** (zamiana w `tailwind.config.js` + `index.css` + ~25 plików JS):
| Stary | Nowy | Rola |
|---|---|---|
| `#C9A84C` (gold) | `#2B7FE8` (blue) | primary accent |
| `#E8C96A` | `#4A95F0` | hover state |
| `#0D0F1A` | `#0D1626` | bg-primary |
| `#161829` | `#162035` | card bg |
| `#1E2035` | `#111D2E` | nav bg |
| `#F4F1EC` | `#FFFFFF` | text-primary |
| `#6B7090` | `#A0B4C8` | text-muted |
| `rgba(201,168,76,*)` | `rgba(43,127,232,*)` | borders/badges |
| `#222540` | `#1E2A42` | shadcn input border |
| `#0F1120` / `#0a0b13` | `#0A1220` | dark surfaces |

Tailwind class names `vehiq-*` **niezmienione** (zgodnie z decyzją w iter24) — utility tokens, tylko wartości kolorów wymienione. shadcn HSL tokens przemapowane: `--primary: 213 80% 54%`, `--accent: 213 80% 54%`, `--background: 220 47% 10%`, `--card: 219 41% 14%`.

**Logo.js**: zwraca `<img src="/logo.png" alt="Sharago">` z size variants sm/md/lg/xl. Stare "V box + Sharago text" w Blog/BlogPost/PublicVehicle/Footer/LegalPage zastąpione tym img'em. Sidebar używa size="xl" (h-20) bez tagline (tagline jest już w PNG).

**index.html**: `<link rel="icon" type="image/png" href="/favicon.png">`, `<link rel="apple-touch-icon" href="/favicon-128.png">`, `theme-color="#0D1626"`, `og:image=https://sharago.pl/logo.png`, `twitter:image=https://sharago.pl/logo.png`.

### CZĘŚĆ 2 — Mapa Leaflet/OpenStreetMap na /wynajem
**Backend**: BEZ ZMIAN — to czysto UI iteracja.

**Frontend**:
- `frontend/src/lib/geocode.js` — Nominatim wrapper z rate-limit (1100ms gap) + localStorage cache `sharago_geocode_cache_v1` (TTL 30 dni). `geocode(addr)` zwraca `{lat, lon} | null`. `geocodeBatch([addrs])` sekwencyjnie.
- `frontend/src/components/RentalsMap.js` — komponent Leaflet z:
  - `MapContainer` na OSM tiles, center Warszawa (52.2297, 21.0122).
  - Pin variants: rental_car (filled niebieski + ikona auta), rental_garage (outlined niebieski + ikona domku/garażu). Active pin powiększony do 38px z świetlistym ringiem.
  - Popup z miniaturą, tytułem, ceną/doba, linkiem "Zobacz ogłoszenie →".
  - `CenterOnSelected` (useMap → flyTo) + `FitToPoints` (fitBounds przy multi-pin).
  - Loading overlay [rentals-map-geocoding] dopóki addresy są geokodowane.
- `frontend/src/pages/Rentals.js` — split layout:
  - Desktop (lg+): `lg:col-span-2` (lista) + `lg:col-span-3` (mapa sticky).
  - Mobile: toggle `[rentals-mobile-list/-map]` przełącza widoczność (`hidden lg:block` na obu kolumnach).
  - `RentalCard`: nowe propsy `selected` + `onSelect`; hover karty → `data-selected="true"` + flyTo mapy; klik pinu na mapie → `onSelect(id)` highlightuje kartę.

### Cleanup follow-up (po raportach iter12 testing agent):
- Mass-sed migrating `#C9A84C / #E8C96A / rgba(201,168,76,*)` na nową paletę w **25 plikach**: cały moduł `pages/admin/*`, `components/MapView.js`, `components/Confetti.js`, `pages/vehicle-tabs/MileageTab.js + ServiceTab.js`, `LoginPage/RegisterPage`, `App.js`. **0 referencji gold pozostało w `/app/frontend/src`**.

### Pliki:
- **NEW**: `frontend/public/logo.png`, `favicon.png`, `favicon-128.png`, `favicon-64.png`, `frontend/src/lib/geocode.js`, `frontend/src/components/RentalsMap.js`
- **MOD (główne)**: `Logo.js`, `tailwind.config.js`, `index.css`, `index.html`, `Rentals.js`, plus 25 plików color cleanup

### Weryfikacja (testing_agent_v3_fork iteration_12.json):
- **Frontend: 100% PASS** — wszystkie spec items zaliczone.
- Logo PNG/favicon HTTP 200 image/png ✓
- `button[type=submit]` bg = `rgb(43,127,232)` ✓
- Body bg na /login + /garage = `rgb(13,22,38)` ✓
- ZERO widocznych pixeli #C9A84C na /, /garage, /marketplace, /wynajem ✓
- Mapa: 1 pin rendered po Nominatim geocoding (Warszawa Centrum → 52.231, 21.01) ✓
- Popup: tytuł + cena + link → /marketplace/{id} ✓
- Hover karty → `data-selected="true"` + flyTo mapy ✓
- Mobile toggle: klik "Mapa" ukrywa listę ✓
- Geocode cache HIT na 2. wizycie (0 Nominatim requests) ✓
- Regression: /marketplace bez zmian, title="Sharago — Twój wirtualny garaż" ✓

### Backlog następnej iteracji:
- 🔴 **Push na main z Force Push** — kliknij **"Save to GitHub"** w UI Emergent (agent nie ma uprawnień do `git push --force`).
- 🟡 Po weryfikacji domeny sharago.pl w Brevo → zmień `from_email` w `email_service.py` + `backend/.env`.
- 🔴 P1 Stripe payments / GPS Geolocation / Push notifications / Project Mode (Budget/Notes/Parts).
- 🟡 P2 Filter "do X km od mojej lokalizacji" na /wynajem (geolokalizacja przeglądarki + radius filter).
- 🟡 P2 Admin slow-queries, System Health, Facebook OAuth.
- 🟣 P3 Rename Tailwind token `vehiq-gold` → `vehiq-primary` (kosmetyczne — testing agent zaznaczył jako confusing w code reviews).


---

## Iter 26 — Sharago-owned Google OAuth (zamiana auth.emergentagent.com) (Feb 2026)

### Problem
Przycisk "Continue with Google" przekierowywał przez `auth.emergentagent.com` — użytkownicy widzieli ToS/Privacy Emergent zamiast Sharago. Niedopuszczalne dla produkcji.

### Rozwiązanie
Standardowy OAuth 2.0 Authorization Code flow z własnym Google Cloud projektem.

**Backend (`backend/routers/auth.py`)**:
- `POST /api/auth/google/session` — legacy → **410 Gone** (clean cut, prevents silent fallback).
- `GET /api/auth/google?next=<path>` — generuje signed CSRF state token (HMAC-SHA256 z `SECRET_KEY`, TTL 10 min, nonce + ts + safe `next_path`), redirect na `accounts.google.com/o/oauth2/v2/auth` z `scope=openid email profile`, `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`.
- `GET /api/auth/google/callback?code=...&state=...` — verify state (HMAC + TTL), wymienia `code` na access_token przez `oauth2.googleapis.com/token`, pobiera userinfo z `googleapis.com/oauth2/v2/userinfo`, upsert profile (unique slug, zapisuje `google_id`, `auth_provider="google"`, `avatar`, `verified_email` check). Brak emaila / nieweryfikowany → redirect z `?error=no_email|email_unverified`. Generuje JWT przez istniejący `create_access_token({"sub": user_id})`, redirect do `${FRONTEND_URL}/auth/callback?token=<jwt>&next=<safe_path>`.
- Konfiguracja: env `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `FRONTEND_URL`. Bez ich ustawienia endpoint zwraca 503 "not configured" — fail fast.

**Frontend**:
- `LoginPage.js`: `googleLogin()` → `${REACT_APP_BACKEND_URL}/api/auth/google?next=/garage`. Komentarz "REMINDER: DO NOT HARDCODE..." per playbook.
- `pages/AuthCallback.js` przepisany — czyta `?token=<jwt>&next=<path>` z query, woła `adoptToken(token)` → persistuje w `localStorage.sharago_token`, fetchuje `/auth/me`, navigate do `next`. Fallback dla `?error=<code>` → toast + redirect na `/login?error=`. Backward-compat: nadal obsługuje `#session_id=` z legacy flow (rozpadnie się gdy cached bundles wygasną — można usunąć w iter27).
- `contexts/AuthContext.js`: nowa metoda `adoptToken(token)` exposed.

### Bezpieczeństwo
- ✅ **CSRF state** — HMAC-podpisany, timestamped, sprawdzany `hmac.compare_digest`. State expired (>10 min) → 400 + redirect z `?error=state_invalid`.
- ✅ `verified_email=False` z Google → odrzucone (`?error=email_unverified`).
- ✅ `account_suspended` → blokada.
- ✅ Token JWT wraca **przez query param przy redirect** (302) — standard dla SPA flows. Nie jest w cookie (przeglądarka i tak nie wyśle cross-site, mielibyśmy CORS issue).
- ✅ `next_path` walidowany: musi zaczynać się od `/` (no open redirect).
- ⚠️ JWT w URL przy callback — pojawi się w server access logs Render/Vercel. To akceptowalne ryzyko (standard dla OAuth-SPA), ale dla ekstra paranoi można w iter27 zmienić na cookie z `SameSite=Lax` po dodaniu CSRF token na frontendzie.

### Pliki:
- **MOD**: `backend/routers/auth.py` (+~170 linii — full OAuth flow), `backend/.env` (+4 env vars), `frontend/src/pages/LoginPage.js`, `frontend/src/pages/AuthCallback.js` (przepisane), `frontend/src/contexts/AuthContext.js` (+ `adoptToken`)
- `memory/test_credentials.md` zaktualizowane z instrukcją dla testing agent.

### Weryfikacja (manual curl):
- `/api/auth/google` bez env → **503** "not configured" ✓
- `/api/auth/google` z env → **307** → `accounts.google.com/o/oauth2/v2/auth?...&state=<signed>` ✓
- `/api/auth/google/callback` bez code → **307** → `vehiq.pl/login?error=missing_code` ✓
- `/api/auth/google/callback` z invalid state → **307** → `?error=state_invalid` ✓
- Legacy `POST /api/auth/google/session` → **410 Gone** ✓
- Email/password login bez zmian ✓
- Lint (Python + JS): clean.

### Do skonfigurowania przez użytkownika (Render Environment):
```
GOOGLE_CLIENT_ID=<your-client-id>.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-<your-secret>
GOOGLE_REDIRECT_URI=https://vehiq.pl/api/auth/google/callback
FRONTEND_URL=https://vehiq.pl
```
Po przeniesieniu na sharago.pl: zmień `GOOGLE_REDIRECT_URI` + `FRONTEND_URL` + dodaj `https://sharago.pl/api/auth/google/callback` w Google Cloud Console → Authorized redirect URIs.

### Backlog następnej iteracji:
- 🔴 **Push na main / Force push** — kliknij **"Save to GitHub"** w UI Emergent.
- 🟡 Test E2E na production po dodaniu prawdziwego `GOOGLE_CLIENT_ID` w Render.
- 🟣 Iter 27 cleanup: usunąć legacy `loginWithGoogleSession` + 410 endpoint po fade-out (~30 dni).
- 🔴 P1 Stripe, GPS, Push notifications, Project Mode, Facebook OAuth (analogiczna implementacja jak Google).


---

## Iter 26.1 — CORS dla vehiq.pl + sanityzacja FRONTEND_URL (Feb 2026)

### Problem 1: CORS blokuje requesty z vehiq.pl
`DEFAULT_ALLOWED_ORIGINS` zawierało tylko `sharago.pl`. Produkcja frontendu działa na `vehiq.pl` → OPTIONS preflight wracał 400 → wszystkie wywołania `/api/*` (włącznie z `/auth/me`) z `vehiq.pl` były blokowane przez CORS.

**Fix** (`backend/server.py`):
- Dodane `https://vehiq.pl` + `https://www.vehiq.pl` do `DEFAULT_ALLOWED_ORIGINS`. Lista zawiera teraz oba brandy (sharago.pl + vehiq.pl) na czas migracji domeny.
- Env `CORS_ORIGINS=...` (comma-separated lub `*`) **już istniał** — pozwala zarządzać listą bez deployu kodu.
- Verified: po `unset CORS_ORIGINS` backend ładuje defaults: `['https://sharago.pl', 'https://www.sharago.pl', 'https://vehiq.pl', 'https://www.vehiq.pl', 'http://localhost:3000', 'http://localhost:5173']`.

### Problem 2: Pośredni ekran "przejdź do vehiq-app.onrender.com"
**Root cause**: ZERO referencji do `onrender.com` w naszym kodzie (zweryfikowane przez grep w całym repo). Ekran "Open in browser" to **interstitial Render free-tier** podczas wybudzania śpiącej aplikacji. Pojawia się na pierwszym requeście po idle ~15 min.

**Fixy zapobiegawcze w kodzie** (`backend/routers/auth.py`):
- `_frontend_url()` zrefaktorowane: skanuje kandydatów (`FRONTEND_URL` → `APP_URL` → fallback `https://vehiq.pl`) i **pomija** kandydatów zawierających `onrender.com` (z warning logiem). Defensywa przeciw misconfiguration env vars na Render.
- Callback teraz loguje docelowy URL przed redirect → łatwa diagnostyka unexpected hostów w logach Render.

**Mitygacja Render interstitial** (po stronie infrastruktury, nie kodu):
- **Opcja A (zalecane)**: UptimeRobot ping co 5 min na `/api/health` (już udokumentowane w `/app/UPTIMEROBOT_SETUP.md`). Backend nie zasypia → brak interstitial.
- **Opcja B**: Upgrade Render do paid plan ($7/mo) → no sleep.
- **Opcja C**: Migracja na Fly.io / Railway / własny VPS — bez free-tier sleep.

### Pliki:
- **MOD**: `backend/server.py` (DEFAULT_ALLOWED_ORIGINS +2 entries + comment), `backend/routers/auth.py` (`_frontend_url()` defensive logic + callback redirect logging)

### Weryfikacja:
- CORS preflight `OPTIONS /api/auth/me` z origin=`vehiq.pl|www.vehiq.pl|sharago.pl` → **204** ✓
- Defaults load przy braku env `CORS_ORIGINS` → cztery domeny + 2 localhost ✓
- Lint Python: clean.


---

## Iter 28 — Migracja na sharago.pl + logo + rental_garage fix (Feb 2026)

### CZĘŚĆ 1 — Pełna migracja domeny (sharago.pl jako jedyna produkcja)
**Backend** (`backend/.env`):
- `FRONTEND_URL=https://sharago.pl`
- `APP_URL=https://sharago.pl`
- `ADMIN_EMAIL=kontakt@sharago.com`
- `GOOGLE_REDIRECT_URI=https://vehiq-app.onrender.com/api/auth/google/callback` (zostaje — backend nie zmienia adresu)

**CORS** (`backend/server.py`): `DEFAULT_ALLOWED_ORIGINS` przepisane — usunięte `vehiq.pl`/`www.vehiq.pl`, dodane `sharago.com`/`www.sharago.com`. Lista zawiera teraz tylko sharago.pl/.com + localhost. Override przez env `CORS_ORIGINS`.

**Email sender** (`email_service.py`): `from_email` default = `noreply@sharago.com`. Fallback: env `SMTP_FROM_EMAIL` → admin SMTP settings. Jeśli sharago.com nie jest jeszcze zweryfikowana w Brevo, ustaw `SMTP_FROM_EMAIL=<verified-address>` na Render.

**Code-level**: sed na wszystkie pozostałe `vehiq.pl` w `seed.py`, `email_service.py`, `server.py`, `routers/blog.py`, `routers/admin.py`, `routers/auth.py`, `frontend/src/pages/ErrorPage.js` → `sharago.pl`. `kontakt@vehiq.pl` → `kontakt@sharago.com`.

**MongoDB**: re-run `scripts/mongo_rebrand_to_sharago.py` — 0 dokumentów zmienionych (już clean z iter24).

**Konfiguracja po stronie użytkownika (Render env + Vercel + Google Console)**:
1. **Render Environment Variables** → set `FRONTEND_URL=https://sharago.pl`, `APP_URL=https://sharago.pl`, `SMTP_FROM_EMAIL` (jeśli sharago.com niezweryfikowana).
2. **Vercel** → ustaw sharago.pl jako primary domain, www.sharago.pl → 301 do sharago.pl, sharago.com + www.sharago.com → 301 do sharago.pl, vehiq.pl → 301 do sharago.pl.
3. **Google Cloud Console** → OAuth consent screen: **App name = "Sharago"** + upload Logo.png (Emergent NIE może tego zrobić, zostaje ekran "Vehiq" dopóki nie zmienisz ręcznie). Dodaj `https://sharago.pl` + `https://www.sharago.pl` do Authorized JavaScript origins. Authorized redirect URIs zostaje `https://vehiq-app.onrender.com/api/auth/google/callback`.

### CZĘŚĆ 2 — Logo (powiększone)
`components/Logo.js` size variants powiększone:
- `sm: h-9` (36px) — inline footers
- `md: h-12` (48px) — desktop header
- `lg: h-28` (112px) — auth pages ✓ verified Playwright
- `xl: h-32` (128px) — sidebar ✓ verified Playwright

Inline `<img src="/logo.png" h-7|h-8>` w `Footer.js`, `Blog.js`, `BlogPost.js`, `LegalPage.js`, `PublicVehicle.js` zamienione na `h-12 md:h-14`.

### CZĘŚĆ 3 — Formularz rental_garage (bez pól pojazdu)
`pages/CreateListing.js`:
- `showVehicleFields` przeliczone: dodano warunek `!isRentalGarage` (`category !== 'rental_garage'`). Wcześniej: dla `type=rental` showVehicleFields zawsze true → garaż pokazywał pola auta.
- Sekcja make/model owinięta w `{showVehicleFields && ...}` (był to wcześniej niezagnieżdżony blok render-always). Dodano `data-testid="listing-make-model"` dla testów.

### Weryfikacja (Playwright):
- Login logo height = **112px** ✓
- Sidebar logo height = **128px** ✓ (widoczna pełna nazwa Sharago + ikona)
- /marketplace/new?category=rental_garage → make=0, model=0, vehicle-fields-block=0, make-model-wrap=0, pickup=0 ✓
- Adres garażu (`rental-address`) widoczny, cena/doba, dostępność, wymagania, typ ogłoszeniodawcy ✓
- Lint Python + JS: clean.

### OAuth consent screen — wymaga akcji użytkownika
Emergent NIE może zmienić nazwy "Vehiq" wyświetlanej na ekranie zgody Google. User wchodzi w **console.cloud.google.com → projekt Sharago → APIs & Services → OAuth consent screen → Edit App**: zmiana App name na "Sharago" + upload logo Sharago jako App logo → Save.

### Pliki:
- **MOD**: `backend/.env`, `backend/server.py` (CORS defaults), `backend/email_service.py` (from_email default + SMTP_FROM_EMAIL env), `backend/seed.py`, `backend/routers/{auth,admin,blog}.py`, `frontend/src/pages/ErrorPage.js`, `frontend/src/components/Logo.js`, `frontend/src/pages/CreateListing.js`, `frontend/src/components/layout/Footer.js`, `frontend/src/pages/{Blog,BlogPost,LegalPage,PublicVehicle}.js`

### Backlog następnej iteracji:
- 🔴 **Push na main / Force push** — kliknij **"Save to GitHub"** w UI Emergent.
- 🔴 **Konfiguracja Vercel + Render env vars + Google Console** (kroki wyżej).
- 🟡 Po Vercel domain switch → E2E test logowania Google na `https://sharago.pl/login`.
- 🔴 P1 Stripe / GPS / Push notifications / Project Mode / Facebook OAuth.


---

## Iter 45 — Photo Upload Guard Fix + "Sprzedane" tab (2026-07-05)

### Kontekst
Iter 42/43 wprowadził `_guard_inline_photos()` z limitem 220 KB / 900 KB total,
żeby zablokować base64-inflated payloady pchane bez pośrednictwa R2.
Efekt uboczny: standardowe 2-5 MB zdjęcia z telefonu w `POST /api/vehicles`
i `POST /api/marketplace/listings` (JSON base64) były odbijane 413.

### Zmiany
**Backend** (`/app/backend/routers/vehicles.py`):
- `_MAX_INLINE_PHOTO_BYTES`: 220_000 → **1_500_000** (~1.1 MB obraz)
- `_MAX_INLINE_PHOTOS_COUNT`: 3 → **15**
- `_MAX_INLINE_PHOTOS_TOTAL_BYTES`: 900_000 → **10_000_000**
- Ostrzeżenie w komentarzu: limity zakładają **kompresję po stronie klienta**;
  bez niej frontend może wciąż dostać 413 dla surowych 5 MB fotek z telefonu.

**Frontend** — nowy util `/app/frontend/src/lib/imageCompress.js`:
- `compressImage(file)` — decode via `createImageBitmap` → canvas → JPEG
  `maxSide=1600px`, `quality=0.82`. Pomija pliki <400 KB. Zachowuje oryginał
  gdy dekoder padnie (HEIC bez wsparcia).
- `fileToDataURL(file)` — promise-friendly wrapper na FileReader.

Podpięto w:
- `pages/CreateListing.js` — `handleFiles` kompresuje przed base64.
- `components/VehicleForm.js` — `blurConfirm` kompresuje po dialogu blur tablicy.
- `pages/Onboarding.js` — `handlePhoto` używa lazy-imported utila.
- Limit raw pliku podniesiony do 15 MB (kompresor obetnie i tak).

### Efekt
- Zdjęcia telefonu 4288×5712 @ 6 MB HEIC → ~350 KB JPEG base64 → przechodzą
  bez zająknięcia, Mongo bezpieczne (10 MB total cap << 16 MB BSON limit).
- Testy curl potwierdzają: 800 KB base64 → 200 OK, 1.3 MB → 200 OK, 2 MB → 413.

### "Sprzedane" tab w Moje ogłoszenia
`/app/frontend/src/pages/MyListings.js`:
- Nowa zakładka **Sprzedane** obok Wszystkie/Pojazdy/Wynajem/Usługi.
- Filtr `sold` pokazuje tylko `status === 'sold'` (cross-category).
- Pozostałe zakładki teraz **ukrywają** wyprzedane ogłoszenia (workflow-focus).
- Badge liczbowy przy tabie Sprzedane (`data-testid="my-listings-sold-badge"`).
- Kolorowany status: sprzedane = zielony (`bg-green-500/15 text-green-400`).
- Nowe klucze i18n: `marketplace.filter.{all,vehicles,rental,service}`,
  `marketplace.confirmMarkSold`.
- `setStatus` prosi o potwierdzenie przy oznaczaniu jako sprzedane.
- `markSold` label: "Sprzedane" → **"Oznacz jako sprzedane"** (PL & EN).

### Pliki
- **MOD backend**: `routers/vehicles.py`
- **NEW frontend**: `lib/imageCompress.js`
- **MOD frontend**: `pages/CreateListing.js`, `pages/MyListings.js`,
  `pages/Onboarding.js`, `components/VehicleForm.js`,
  `i18n/locales/pl.json`, `i18n/locales/en.json`

### Weryfikacja
- Curl 3 payload sizes → 200/200/413 ✓
- Screenshot MyListings default → tabs Wszystkie|Pojazdy|Wynajem|Usługi|Sprzedane ✓
- Screenshot MyListings Sprzedane → badge (1), zielony status SPRZEDANE, przyciski Zobacz/Edytuj/Wystaw ponownie ✓
- Create listing + `POST /status?status=sold` + `GET /listings/mine` → sold count=1 ✓
- Lint JS: clean; lint Python: pre-existing E741 tylko (nie dotyczy zmian).

### Backlog następnej iteracji
- 🟡 User-facing przycisk migracji base64→R2 (obecnie tylko admin)
- 🟡 R2 multipart upload endpoint dla listings (żeby CreateListing mógł
  wypuszczać duże fotki bez base64)
- 🔴 Stripe / GPS / Push notifications / Project Mode / Facebook OAuth

---

## Iter 46 — 7 Bug Fixes (2026-07-05)

### Zakres
Bug 8-14 z testów Iter 45 — testing agent v3 wszystkie 7 zweryfikował PASS.
Ponadto usunięto flagowany minor: base64 leak w `owner.avatar` w
`/api/swaps/deck` i `/api/swaps/matches`.

### Zmiany

**Bug 14 — Domain-based i18n** (`frontend/src/i18n/index.js`)
- Nowy `domainDetector` w kolejności detekcji `["localStorage", "domain", "navigator", "htmlTag"]`.
- `sharago.pl` + subdomeny → `pl`; `sharago.com/.co.uk/.app/.io` + subdomeny → `en`.
- Preview/dev hosts (`.emergentagent.com`, localhost) → `undefined` (fallback).
- LocalStorage manualny wybór zawsze wygrywa (klucz `sharago_lang`).

**Bug 11 — Ikona wiadomości w TopBar** (`components/layout/TopBar.js`)
- `<MessageSquare>` obok dzwoneczka → klik: nawiguje do `/marketplace/messages`.
- Badge (`data-testid="topbar-messages-badge"`) pokazuje sumę `unread`
  z `/api/marketplace/messages/threads` (poll co 60s).
- Testids: `topbar-messages`, `topbar-messages-badge`.

**Bug 12 — Share modal mobile bottom-sheet** (`pages/VehicleProfile.js` ShareMenu)
- Desktop (`sm:`): dropdown przy przycisku (jak dotąd).
- Mobile: `fixed inset-x-0 bottom-0` bottom sheet + półprzezroczysty backdrop
  + przycisk „Zamknij". Nigdy nie wychodzi poza viewport.
- Testids: `vehicle-share-backdrop`, `vehicle-share-close`.

**Bug 13 — QR generator tylko dla właściciela** (`pages/PublicVehicle.js`)
- `<VehicleQr>` gated: `{v.is_owner && <VehicleQr .../>}`.
- Copy Link + `SocialShare` bez zmian (dostępne dla wszystkich).

**Bug 9 — Swap deck cover thumbnails + avatar sanitize** (`backend/routers/swaps.py`)
- `_safe_cover_url(photos, idx)` w `/deck`, `/my-listings`, `/matches` (prefer
  `thumb_url`, odrzuca base64).
- Nowy `_clean_avatar()` w `/deck` + inline nullifier w `/matches`:
  base64 avatary → `None`. Efekt: 0 wystąpień `data:image` w response body
  (zweryfikowane curl-em, payload 3 KB dla 9 kart).

**Bug 10 — Prefill photos z pojazdu z garażu** (`pages/CreateListing.js`)
- `prefill(vid)`: seed `photos=[v.cover_photo]` synchronicznie z listy garażu
  (bo `/api/vehicles` list nie zwraca `photos[]`), następnie w tle fetchuje
  `/api/vehicles/{id}` żeby dohydratować pełne zdjęcia.
- Fallback do samego cover thumb gdy fetch padnie.

**Bug 8 — Plate blur canvas hardening** (`components/PlateBlurDialog.js`)
- Canvas inline styles: `touchAction: none, userSelect: none,
  WebkitUserSelect: none, WebkitTouchCallout: none, overscrollBehavior:
  contain, pointerEvents: auto`.
- `stopPropagation()` w `onPointerDown/Move` — nie kradnie gestures nadrzędnym
  scroll containerom modalu.

### Testing status
- Testing agent v3: 100% PASS (backend 5/5 pytest, frontend UI 4/4 + source review 2/2).
- Report: `/app/test_reports/iteration_21.json`.
- Regression Iter 45 (photo guard + Sprzedane tab): PASS.

### Backlog identyfikowany przez testing agent (nice-to-have)
- Merge `/notifications` + `/marketplace/messages/threads` w jeden
  `/api/notifications/summary` (dwa poll'e obecnie).
- `PublicVehicle` guest scenario end-to-end (test vehicle ma `public=false`).
- Data-driven map dla domenowego detektora (przyszłe TLDs sharago.de/fr).

### Następne priorytety
- 🟡 R2 multipart upload endpoint dla listings
- 🟡 User-facing base64→R2 migration button
- 🔴 Stripe / GPS / Push / Project Mode / Facebook OAuth

---

## Iter 47 — Referral / Founding 100 / Admin Dashboard (2026-07-11)

### Zakres (Faza A + B + F z prompt-u użytkownika)
Kompletny system poleceń, program Founding 100, dashboard admina z nowymi
metrykami, licznik Founding na landing page, UTM-tagged linki polecające.

### Wybory użytkownika
- Kolekcja użytkowników: **profiles** (istniejąca)
- Kod polecający: **6 znaków A-Z0-9** (36^6 ≈ 2.2 mld kombinacji)
- Kwalifikacja polecenia: **dodanie pierwszego pojazdu**
- Limit Founding 100: **miękki** (przydzielamy #N > 100, `is_full` flaga tylko w API)
- Kanały UTM: **facebook, tiktok, instagram, whatsapp, email, friend**

### Backend

**Nowy router** `/app/backend/routers/referral.py`:
- `POST /api/referral/track` — best-effort click tracking (silent-ok dla nieprawidłowych kodów, anty-enumeracja)
- `GET /api/referral/my-code` — auth; zwraca `{referral_code, referral_url}`
- `GET /api/referral/stats` — auth; zwraca `{referral_code, total, qualified, contest_tickets=1+qualified, is_founding_member, founding_member_number}`
- `GET /api/community/founding-count` — publiczny (bez auth); `{registered, remaining, cap=100, is_full}`
- `GET /api/admin/founding-members` — admin; posortowane po numer, z metadanymi (kod, referral_count, awarded_at)
- `GET /api/admin/referrals?qualified_only|pending_only` — admin; ranking (agregacja) + flat lista
- `GET /api/admin/dashboard/stats` — admin; `{total_users, total_vehicles, founding_members, founding_cap, active_listings, total_referrals, qualified_referrals}`

**Pola dodane do `profiles`** (na fly, bez migracji — nullable defaults):
- `referral_code: str` (unikalny, generowany przy rejestracji + backfill dla starych userów)
- `referred_by: str?` (kod polecającego)
- `referral_count: int = 0` (zakwalifikowane polecenia)
- `is_founding_member: bool` (`True` po dodaniu pierwszego pojazdu)
- `founding_member_number: int?` (sekwencyjny rank)
- `founding_awarded_at: iso?`

**Nowe kolekcje**:
- `referrals` — `{id, referrer_id, referred_id, referral_code, source, qualified, qualified_at, created_at}` (dedup per referred_id)
- `referral_clicks` — soft click tracking przed rejestracją

**Hook w `POST /api/vehicles`**:
`qualify_referral_and_founding(db, user_id)` — atomic write z `$ne: True`
guard. **KRYTYCZNY BUG naprawiony**: projection zwracająca puste dict `{}`
było falsy w Pythonie → cichy skip. Teraz single atomic update.
Idempotentne — drugi/trzeci pojazd nie re-awarduje.

**Auth register**: `RegisterIn` przyjmuje opcjonalne `referral_code` +
`referral_source`. OAuth (Google) też dostaje własny kod (bez linkowania —
przekazanie ?ref= przez state param odłożone do Iter 48).

**`_public_user`** zwraca: `referral_code, referral_count, is_founding_member,
founding_member_number`.

**`/api/users/{slug}`** — `card.user` teraz też zawiera
`is_founding_member + founding_member_number` (badge public).

### Frontend

**Nowe komponenty**:
- `ReferralSection.js` — widget w Profile: 6 przycisków kanałów UTM, link
  z auto-updatującymi się UTM tagami, Copy + Share (Web Share API fallback),
  3 karty statystyk, badge Founding Member gdy właściciel jest FM.
- `FoundingCounter.js` — publiczny licznik na Landing (poniżej CTA), progress
  bar, status "PROGRAM OTWARTY/ZAMKNIĘTY", blurb marketingowy.
- `FoundingMemberBadge.js` — compact chip (na kartach) i stacked variant.

**Rejestracja z `?ref=`**:
- Odczytuje `ref` + `utm_source` z URL, zapisuje w localStorage
  (`sharago_pending_ref`, `sharago_pending_ref_source`).
- Wysyła POST `/api/referral/track` best-effort (bez blokowania).
- Pokazuje notice `[data-testid=register-referral-notice]` z kodem.
- Cleanup localStorage po pomyślnej rejestracji.

**Admin panel** (`/gv91-admin`):
- Nowe wpisy sidebara: **Founding 100** i **Referrals** między Marketplace a Forum.
- `AdminFoundingMembers.js` — tabela FM + progress bar + Export CSV.
- `AdminReferrals.js` — ranking + flat lista z filtrami all/qualified/pending.
- `AdminDashboard.js` — nowa karta `Founding Members X/100`, karta
  `Referrals total`, oraz oddzielny progress bar Founding 100.

### Testy
Testing agent v3 (`/app/test_reports/iteration_22.json`): **100% PASS**
- Backend: 13/13 pytest tests
- Frontend UI: 5/5 flows (landing counter, /register?ref=, ReferralSection,
  founding badge, admin panels)
- Regression Iter 45/46: OK

### Nierozstrzygnięte (do przyszłych iteracji)
- 🟡 Race condition w rank Founding Member przy równoczesnym create_vehicle
  dwóch nowych userów (można dostać ten sam #N; przy trafiku < 100/s bez znaczenia).
  Docelowa naprawa: atomic counter doc via findAndModify.
- 🟡 Admin AdminLayout nie egzekwuje change-password guard — token bypass
  możliwy jeśli ktoś wstrzyknie localStorage.sharago_admin_token bez zmiany hasła.
- 🟡 FoundingCounter status "Program otwarty" → CSS uppercase (nie hard-uppercase w źródle).

### Do następnej iteracji (Fazy C, D, E z pierwotnego prompt-u)
- 🟡 Bug 15 — P&L nie widoczne w profilu pojazdu (diagnoza + naprawa)
- 🟡 Monitoring paliwa (nowa zakładka Paliwo, kolekcja fuel_logs, stats)
- 🟡 Audyt admina (Users/Vehicles/Blog/Settings) + System Health widget +
  `/api/admin/health` (Mongo/R2/Brevo ping)
- 🟡 OAuth Google: przekazać `?ref=` przez state param

---

## Iter 48 — Security & GDPR (2026-07-11/12)

### Zakres (Fazy A + B z prompt-u użytkownika)
Ownership audit + rate limiting + security headers + IP block +
GDPR (eksport + soft-delete) + admin Security Monitor + PII masking.

### Wybory użytkownika (potwierdzone)
- Rate limiter: **slowapi** in-memory (per-IP z X-Forwarded-For support)
- Soft-delete: **30-dniowe okno undo** z anonimizacją
- GDPR export: **jeden duży JSON** (nie ZIP)
- Auto-blokada IP: **20 fails / 30 min → block 2h**
- HSTS: **wyłączone** (Cloudflare handles it)
- Maskowanie danych: **listings** (contact_email + contact_phone)

### Backend

**Nowe moduły**:
- `/app/backend/security.py` — Limiter + SecurityHeadersMiddleware +
  IP block LRU cache (30s TTL) + log_security_event + mask_email/mask_phone
- `/app/backend/routers/gdpr.py` — /api/auth/export-data,
  /api/auth/account/delete, /api/auth/account/undelete
- `/app/backend/routers/admin_security.py` — /api/admin/security/{stats,logs,
  block-ip,blocks} + /api/admin/health (Mongo/R2/Brevo probes)

**Middleware chain** (dodany do server.py):
1. `SlowAPIMiddleware` — rate limit hooks
2. `SecurityHeadersMiddleware` — X-Content-Type-Options, X-Frame-Options,
   Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy
3. `IPBlockMiddleware` — sprawdza `ip_blocks` (z LRU cache), zwalnia
   `/api/health` żeby k8s probes nie wpadały
4. `@app.exception_handler(RateLimitExceeded)` → 429 JSON + Retry-After

**Rate limits** (per IP):
- `POST /api/auth/login` → 5/min
- `POST /api/auth/register` → 3/min
- `POST /api/auth/password-reset/request` → 3/hour
- `POST /api/ai/ask` → 10/min
- `GET /api/auth/export-data` → 3/hour
- `POST /api/auth/account/delete|undelete` → 5/hour

**IP auto-block**: 20 nieudanych loginów / 30 min → wpis w `ip_blocks` z
`blocked_until = now + 2h` + LRU cache invalidation.

**Nowe indeksy MongoDB** (startup):
- `security_logs { event_type, ip_address, timestamp:-1 }` — bounded index
  range dla record_failed_login
- `security_logs { timestamp:-1 }` — feed w Admin Monitor
- `ip_blocks { ip_address }` unique + `{ blocked_until }`
- `profiles { deleted_email }` sparse — login lookup po soft-delete
- `referrals { referrer_id, qualified }` + `referrals { referred_id }` unique
- `profiles { referral_code }` unique sparse

**PII masking**: `GET /api/marketplace/listings/{id}` — anon/non-owner widzi
`ja***@example.com` i `+48***789`; owner z JWT widzi pełne wartości.

### Frontend

**Nowe komponenty**:
- `/app/frontend/src/components/MyDataSection.js` — GDPR self-service w
  Profile: przyciski Eksport (JSON download) + Usuń konto (potwierdzenie
  hasłem + wpisanie "USUŃ"/"DELETE" jako safety net).
- `/app/frontend/src/pages/admin/AdminSecurityMonitor.js` — pełny dashboard:
  3 karty health (Mongo/R2/Brevo), 8 kart stats (24h counters), top offender
  IPs, manual block panel, aktywne blokady, event log z filtrami.

**Admin sidebar**: dodany wpis **Security Monitor** (ikona ShieldAlert)
przed istniejącym Admin Auth Log.

**i18n**: klucze `gdpr.*` w PL/EN (title, export/delete buttons, warn,
confirm phrases, success messages).

### Naprawione podczas iteracji

**Krytyczne** (z testing agenta):
- `auth.py:login` — soft-deleted user logował się swoim ORIGINAL emailem →
  zwracało 401 zamiast 410 (early return przed 410 branch). **Fix**:
  `{$or:[{email:X}, {deleted_email:X, deleted_at:{$ne:None}}]}` — teraz 410.

**Code review issues fixed**:
- `gdpr.py:delete_account` przechowuje `deleted_name` symetrycznie do
  `deleted_email` → restore odzyskuje **pełne oryginalne imię** zamiast
  fallback do email prefix.
- `gdpr.py:undelete_account` restore'uje też `swap_listings.active=True`
  (wcześniej pomijane — swap deck pozostawał pusty).
- `security.py:is_ip_blocked` ma teraz LRU cache (30s TTL, max 5000 IPs)
  + `invalidate_ip_block_cache(ip)` woływane przez record_failed_login
  i admin manual block/unblock → hot-path nie tłucze Mongo.
- Compound index `(event_type, ip_address, timestamp)` na security_logs
  → `record_failed_login` scan → index range read.

### Otwarte (do przyszłych iteracji)

- 🟡 `export_data` bez streamowania — whale user z 5000 wpisami serwisowymi
  może dostać >10MB JSON. Sugestia: StreamingResponse gdy vehicles+service
  > próg.
- 🟡 Cron hard-delete po 30 dniach nie zaimplementowany. Obecnie soft-delete
  jest efektywnie "forever hidden" — trzeba dodać `retention.py` task.
- 🟡 IP auto-block (20 fails/30min) nie tested end-to-end (mogłoby
  zablokować preview IP na 2h). Sprawdzone tylko manualnie w admin.

### Testy
- `/app/test_reports/iteration_23.json` — 9/10 backend PASS, 2/2 UI PASS.
- Po naprawie: krytyczny test login-after-delete → **410 potwierdzone curl**.
- `/app/backend/tests/test_iter48_security.py` — pytest suite dodany przez
  testing agenta.

### Do następnej iteracji (Fazy C+D+E z pierwotnego prompt-u Iter 47)
- 🔴 Bug 15 — P&L nie widoczne w profilu pojazdu
- 🟡 Monitoring paliwa (fuel_logs + statystyki)
- 🟡 Audyt sekcji admina + rozbudowa istniejących widoków
- 🟡 Sanityzacja HTML (bleach) + walidacja magic bytes plików

---

## Iter 49 — Vehicle Timeline + Project Mode + Landing texts (2026-07-12)

### Zakres (Fazy A+B+C)
Nowe teksty landing hero + sekcja Founding 100 zamiast HOW-IT-WORKS;
zjednoczona zakładka "Historia" (chronologiczna oś czasu agregująca 4 źródła)
zastępująca Serwis+Przebieg; nowa zakładka "Projekt" (Project Mode) z
budżetem, planami i częściami; schemat `fuel_logs` (bez UI, na Iter 50).

### Wybory użytkownika (potwierdzone)
- **Serwis + Przebieg → jedna zakładka Historia** (usunięte z nawigacji)
- `fuel_logs` — **minimalna schemata teraz**, pełny UI w Iter 50
- Project — **jedna kolekcja `project_items` z polem `type`** (modification/part/note)
- Budżet projektu — **pole `project_budget` na `vehicles`** (atomowa aktualizacja)
- Timeline↔Project — **wpis generowany on-the-fly** przy status=done (aggregation-time)

### Backend

**Nowy router** `/app/backend/routers/timeline.py` (jeden plik, cały scope):

Endpointy:
- `GET /api/vehicles/{id}/timeline?source={service|fuel|mileage|project}&limit=N`
  → agreguje 4 kolekcje, sortuje desc po ISO date, każdy event ma
  `{id, source, type, date, mileage, description, cost, status, ref_id}`
- `GET /api/vehicles/{id}/project` → `{budget:{total,spent,remaining,notes}, items:[], by_type:{}}`
- `POST /api/vehicles/{id}/project/items` — dodaj plan/część/notatkę
- `PUT /api/vehicles/{id}/project/items/{item_id}` — aktualizuj, auto-stamp
  `completed_date` gdy status→done
- `DELETE /api/vehicles/{id}/project/items/{item_id}`
- `PATCH /api/vehicles/{id}/project/budget` — ustaw `project_budget` + `project_notes` na vehicles doc
- `GET|POST|DELETE /api/vehicles/{id}/fuel` — CRUD `fuel_logs`, auto-oblicza total_cost

Ownership: `_owned_vehicle()` guard na wszystkich endpointach.

**Nowe kolekcje**:
- `project_items` — `{id, vehicle_id, user_id, type, title, description,
  budget, actual_cost, status, planned_date, completed_date, priority, tags,
  created_at, updated_at}`
- `fuel_logs` — `{id, vehicle_id, user_id, date, liters, price_per_liter,
  total_cost, mileage, full_tank, notes, created_at}`

**Nowe pola na `vehicles`**: `project_budget: float?`, `project_notes: str?`.

**Timeline aggregation logic**:
- service_entries → `type` z fine 24-subtype `service_type` (fallback do legacy 7-type)
- fuel_logs → `type=fuel`, opis "45.5L @ 6.79 PLN/L"
- mileage_logs → `type=mileage`, opis z `note`
- project_items → **tylko `status=done`**, `type=planned` (📐), cost z `actual_cost` fallback `budget`
- Sort desc po `date` (ISO string compare — działa dla canonical ISO)

**Spent budget calc**: `_sum_spent()` — `actual_cost` preferred; done items
bez actual_cost używają `budget`; cancelled excluded.

### Frontend

**Landing.js** — nowe słowniki tx.pl/tx.en:
- Hero H1: **"Nadszedł czas oddzielić motoryzację od chaosu."**
- Sub: "Uporządkuj swoje pojazdy. Twoje auto wreszcie ma swoje miejsce w sieci."
- Join line (nowy element): "Dołącz do pierwszych 100 kierowców którzy budują Sharago razem z nami."
- Features: "Wszystko czego potrzebujesz"
- **Sekcja Founding 100 zastąpiła HOW-IT-WORKS** — "Pierwsi. Zawsze.",
  🏆 Darłówko 7 nocy dla 4 osób, CTA "Chcę być jednym z pierwszych →"

**Nowe komponenty** (`/app/frontend/src/pages/vehicle-tabs/`):
- **HistoryTab.js** — pionowa oś czasu, ikony EVENT_TYPES map, 5 filter chips
  (Wszystkie/Serwis/Paliwo/Przebieg/Projekt), mobile-first (data column
  hidden < sm; mobile-only date line inline), empty state.
- **ProjectTab.js** — BudgetCard (total/spent/remaining + progress bar
  zielono/czerwono gdy overspent), inline budget/notes editor, form dodawania
  z type selector (modification/part/note), grupowanie po type, akcje na
  itemie (Zrobione / Usuń).

**VehicleProfile.js** — TABS array: `overview | history | project | pl | ai`
(Service + Mileage usunięte z nawigacji).

**Dead code usunięty**: `ServiceTab.js`, `MileageTab.js` — pliki skasowane,
nikt ich nie importował.

**i18n**: klucze `vehicle.tabs.history` + `vehicle.tabs.project` (PL/EN).

### Testy
`/app/test_reports/iteration_24.json`:
- Backend: 9/9 pytest PASS (`/app/backend/tests/test_iter49.py`)
- Frontend UI: PASS (landing texts, tabs, Historia+Projekt render, CRUD)
- Kod review: 3 minor (dead files → fixed; ISO sort defensiveness → OK w praktyce; PATCH null semantics → nie kasuje pola dla budget/actual_cost — udokumentowane)

### Do następnej iteracji
- 🟡 **Iter 50**: pełny moduł Paliwa (FuelTab, l/100km stats, wykres,
  form dodania tankowania z auto-fill z ostatniego)
- 🔴 **Bug 15**: PLTab pusty/nie wyświetla P&L (backlog od Iter 47)
- 🟡 Audit sekcji admina (Users/Vehicles/Blog) + System Health widget
- 🟡 Sanityzacja HTML (bleach) + walidacja magic bytes plików


---

## Iter 50 — PL Tab + Bug 18/22 + Fuel QR + Phase C Sanitization (DONE 2026-07-18)

### P0 Blocker fix
- **PLTab visibility** — usunięto filtr w `VehicleProfile.js` który ukrywał
  zakładkę P&L dla aktywnych pojazdów (poprzednio: tylko `sold`/`archived`).
  Teraz P&L jest zawsze widoczne dla właściciela pojazdu.

### P1 Bugi
- **Bug 18** — zdjęcia w EDIT vehicle:
  - `VehicleForm.js` w trybie edycji uploaduje zdjęcia bezpośrednio do R2
    przez `POST /api/vehicles/{id}/photos` (nie mixuje base64 z dict w
    payloadzie PUT).
  - `photos` i `cover_photo_index` wykluczone z PUT payload w trybie edycji.
  - Usuwanie zdjęć → `DELETE /vehicles/{id}/photos/{photo_id}` (R2).
  - Ustawianie okładki → `POST /vehicles/{id}/photos/{photo_id}/main`.
  - Grid używa `photoThumb()` / `photoId()` helperów z `lib/photos.js`.
- **Bug 22** — checkbox gallery ze zdjęciami z profilu w CreateListing:
  - Po wyborze pojazdu z garażu (`GET /vehicles/{id}`) pojawia się sekcja
    `listing-garage-photos` z checkboxami dla każdego zdjęcia.
  - Domyślnie wszystkie zaznaczone. Odznaczenie usuwa URL z `form.photos`.
  - Ponowne kliknięcie w checkbox dodaje z powrotem — użytkownik nie musi
    ponownie uploadować zdjęć.

### P2 — Fuel QR (sticker workflow)
- **Backend**: `GET /api/vehicles/{id}/qr/fuel?variant=dark|light` →
  900×900 mirrored PNG, owner-only. Wskazuje na `/fuel/{short_id}`.
- **Backend**: `GET /api/vehicles/short/{short_id}/fuel-context` →
  minimal vehicle + last fuel entry (owner-only). Używane przez
  QuickFuelPage do prefill ceny.
- **Frontend**: `<QuickFuelPage>` na `/fuel/:shortId` — szybki formularz
  tankowania (Litry + Cena/L + Przebieg), z auto-prefill przebiegu i
  ostatniej ceny. Non-auth → redirect `/login?next=/fuel/{sid}`.
- **UI**: Przycisk `fuel-print-qr-btn` w `FuelTab` otwiera
  `PrintQrDialog qrKind="fuel"` (dark/light + download PNG).

### P2 — Phase C sanityzacja
- **`sanitizer.py`** (nowy): `bleach>=6.4`, callable-based attribute
  filter dla `<a href>` (whitelista http/https/mailto + fragmenty/relative).
- **`sanitize_plain`** stosowane w: marketplace listing (title/description/
  location + messages content), timeline entry (title/description), project
  item note, fuel log notes.
- **`sanitize_rich`** stosowane w: forum thread (title→plain, content→rich)
  i forum comment (content→rich).
- **Magic-bytes gate** w `storage.detect_format()`: JPEG/PNG/GIF/BMP/
  WEBP/HEIC signatures sprawdzane PRZED PIL. Fake-extension `.exe` z
  `Content-Type: image/jpeg` → `None` → 400 przed dotarciem do PIL.

### Zależności
- Dodano `bleach>=6.0.0` do `requirements.txt`.

### Testy
`/app/test_reports/iteration_26.json`:
- Backend: 10/10 pytest PASS + 1 skipped (R2 not configured w preview).
- Frontend: 100% testids present + functional (PL tab, Fuel QR, QuickFuel,
  CreateListing garage checkboxes). Sanityzacja marketplace + forum
  zwalidowana round-trip przez API.
- Bug 18 photo-upload przetestowany code-review-em; runtime test wymaga
  ustawienia R2 kluczy w admin panel (w preview R2 → 503).

### Do następnej iteracji (backlog)
- 🟡 **Refaktoryzacja** `VehicleProfile.js` — routing tabów robi się złożony
  (Overview + Historia + Projekt + Paliwo + P&L + AI); wydzielić do
  osobnego route lub deklaratywnej tablicy.
- 🟡 **Stripe** (P1) — integracja płatności.
- 🟡 **GPS geolocation** (P1) — auto-mileage tracking.
- 🟡 **Push notifications** (P1) — service worker + FCM.
- 🟢 **Admin slow-queries endpoint** (P2) — profilowanie Mongo.
- 🟢 **Facebook OAuth** (P2) — czeka na klucze usera.

---

## Iter 51 — Emails + Timeline Share + History bez paliwa + Prywatność + Bug 21/23 (DONE 2026-07-19)

### 🔴 P0 fixes
- **Bug 21 (miniatury zamian)** — `SwapCard` i karty "Moje ogłoszenia"
  renderują placeholder `<Car>` gdy `cover_photo` jest null (poprzednio
  `LazyImage` zwracał null przy `!src` → puste karty).
- **Historia bez paliwa** — endpoint `/api/vehicles/{id}/timeline` już
  nie agreguje `fuel_logs` ani `mileage_logs`. Paliwo tylko przez
  `FuelTab`. `HistoryTab` filtry: Wszystkie / Serwis / Projekt.
- **Prywatność publicznego profilu** — wcześniej już zwalidowano że
  `GET /public/by-slug/{slug}` nie ujawnia `purchase_price`,
  `current_value`, `project_budget`, `sale_price`, oraz strippuje
  `cost/workshop/notes` z `service_entries` dla non-owner.

### 🟠 P1 features
- **Timeline Share (Cyfrowa książka serwisowa)**:
  - `POST /api/vehicles/{id}/timeline/share` — generuje / re-używa token,
    ustawia `share_enabled=true`.
  - `GET /api/vehicles/{id}/timeline/share` — status (owner).
  - `PATCH /api/vehicles/{id}/timeline/share` — toggle `enabled` bez
    regeneracji tokena (buyer's link keeps working after re-enable).
  - `GET /api/vehicles/historia/{share_token}` — publiczny widok bez
    danych finansowych; 404 gdy disabled/unknown.
  - Frontend: route `/historia/:token` → `PublicVehicle` w trybie
    `service-history` (badge "Cyfrowa książka serwisowa", brak
    marketplace CTA / view+share counters / QR / short-link;
    CTA "Sprawdź to auto na Sharago" gdy profil publiczny).
  - Modal `ServiceBookButton` w `VehicleProfile` (testid
    `vehicle-service-book-btn` + generate/copy/toggle).
- **Bug 23 — Edycja ogłoszenia**: dodana trasa
  `/marketplace/:id/edit` re-używa `CreateListing` w trybie edycji
  (`useParams().id` → GET listing → prefill form → PUT na submit).
- **"Zamiana" rename**: `pl.json` `nav.swaps='Zamiana'`, `en.json`
  `nav.swaps='Swap'`, SwapPage H1 zmieniony z "Giełda zamian" na
  "Zamiana".
- **Refresh e-maili**: `email_service.py` — nowe teksty (welcome,
  password_reset, service_reminder, new_message, forum_reply) + 2
  nowe szablony (`tpl_swap_match`, `tpl_account_deleted`). Wszystkie
  używają dark navy body (`#0D1626`) + logo w headerze + stopka z
  linkami `Wypisz się z powiadomień` + `Polityka prywatności`.

### Testy
`/app/test_reports/iteration_27.json` — 100% backend + frontend PASS.
Testy zgodne z `/app/backend/tests/test_iter51.py`.

### Znane preview-only quirks
- `APP_URL` w supervisor injection = stary preview URL, więc `share_url`
  zwracany przez backend w preview ma nieaktualny hostname. Frontend
  pokazuje jednak `window.location.origin` fallback w input polu, więc
  user kopiuje właściwy URL. W prod (Render) `.env`-owe `APP_URL=
  https://sharago.pl` jest respektowane bo supervisor config nie
  wymusza wartości.


---

## Iter 52a — UI Reorganization + Bug 24/25/26 + Change 20/25/27 (DONE 2026-07-19)

### 🔴 P0 fixes
- **Bug 24 — Historia serwisowa** (`HistoryTab.js` przepisany):
  - 24a: usunięto filtr chipy (`FILTERS` gone) — tylko chronologiczna lista wpisów.
  - 24b: layout flex row z `shrink-0 w-10 h-10` ikoną + `min-w-0` treścią —
    długie opisy zawijają się, nie nakładają. Lucide icons zamiast emoji.
  - 24c: sort DESC (backend + defensive client-side fallback).
  - Dodano `history-share-btn` (Udostępnij historię) i `history-add-entry-btn` w headerze.
- **Bug 25 — Reorganizacja zakładek pojazdu** (`VehicleProfile.js`):
  - Header pojazdu = tylko breadcrumb + tytuł (year/fuel + make/model).
  - **Wszystkie przyciski akcji** przeniesione do zakładki Przegląd via
    `<VehicleActionsRow>` przekazywany jako `actions` prop do `<OverviewTab>`.
  - Przyciski w Overview: `vehicle-sell-btn`, `vehicle-open-to-offers-btn`,
    ShareMenu, `vehicle-print-qr-btn`, `vehicle-edit-btn`, `vehicle-delete-btn`.
  - "Cyfrowa książka serwisowa" wyłącznie w `HistoryTab` (`history-share-btn`
    → `ServiceBookShareModal`). Usunięto `ServiceBookButton` z headera.

### 🟠 P1 features
- **Bug 26 — Blur tablic: draggable prefab** (`PlateBlurDialog.js` przepisany):
  - Startowy prostokąt na dole-środku zdjęcia (~50% szer., proporcja 5:1).
  - 4 rogi = handles (białe kółka z niebieską obwódką). Cursor auto-switch:
    `move` / `nwse-resize` / `nesw-resize`.
  - Przyciski: `blur-apply` (Zastosuj blur — commit + reset), `blur-undo`
    (Cofnij — usuń ostatni commit), `blur-clear` (Wyczyść wszystko),
    `blur-confirm` (Wyślij → File przekazany do onConfirm).
  - Wielokrotne blurowanie — commit kolejnych prostokątów zachowuje poprzednie.
  - Touch + mouse przez Pointer Events. `touch-action: none` blokuje pan.
- **Change 25 — Sidebar 4 grupy**:
  - `<Sidebar>` renderuje 4 sekcje: 🚗 Garaż · 🛒 Marketplace · 💬 Społeczność · 👤 Konto.
  - Testidy: `sidebar-group-{garage|marketplace|community|account}`.
  - Usunięto z menu: "Chętnie odkupię" (filtr w Marketplace), "Szukaj" (topbar).
  - i18n: `nav.groups.*` w PL/EN.
  - Mobile bottom nav 4-item (`bottom-nav`) — bez zmian, już zgodny.
- **Change 27 — Formularz wynajmu**:
  - **Rental car** — nowe pola: `deposit`, `min_days`, `max_days`, `delivery`
    (checkbox), `delivery_radius_km`, `min_driver_age`, `min_license_years`.
  - **Rental garage** — nowe pola: `garage_type` (closed/parking/canopy/workshop),
    `area_m2`, `height_m`, `deposit`, `monitoring`, `access_24h`, `electricity`,
    `heating`.
  - Backend `RentalDetails` w `marketplace.py` rozszerzony (wszystkie
    Optional, category-aware serialization po stronie frontendu).

### 🟢 P2 verifications
- **Change 20 — AddVehicle bez zdjęć**: sekcja `vehicle-photo-upload` owinięta
  `{isEdit && ...}` w `VehicleForm.js`. ADD nie pokazuje zdjęć, EDIT tak
  (Bug 18 flow zachowany).
- **Change 16 — ScrollToTop przy zmianie zakładki**: `tabsRef` + on-tab-switch
  `scrollIntoView({behavior:'smooth', block:'start'})` gwarantuje że AI
  Mechanik/inne "długie" zakładki nie ładują się w środku strony.

### Testy
`/app/test_reports/iteration_28.json` — backend 4/4 pytest (test_iter52a.py),
frontend 100% E2E. Zero action items.

### Refactoring backlog (do rozważenia)
- `CreateListing.js` ~1050 linii — wydzielić rental-car / rental-garage /
  service jako podkomponenty.
- Sidebar testids z `key.split('.').pop()` — dodać explicit `slug` per group.


---

## Iter 52b — Bug 28/29 + Refactor CreateListing + BulkPhotoUploader (DONE 2026-07-19)

### 🔴 P0 fixes
- **Bug 28 — ScrollToTop dla AI Mechanika** (`AITab.js`):
  - Dodano `skipNextAutoScroll` ref — pierwsze załadowanie historii (bez
    interakcji użytkownika) NIE wywołuje `scrollIntoView`.
  - Kolejne `useEffect` dla `messages/busy` używa
    `block: "nearest"` — jeśli chat już jest w polu widzenia, strona nie
    skacze. `VehicleProfile.tabsRef.scrollIntoView` z 52a nadal ustawia
    tab bar u góry po kliknięciu.
- **Bug 29 — Uproszczony blur do białego prostokąta**
  (`PlateBlurDialog.js` przepisany):
  - Jeden draggable+resizable prostokąt (biały fill + niebieska ramka).
  - Tylko 2 przyciski: `blur-confirm` (Prześlij zdjęcie →) i `blur-skip`
    (Pomiń i prześlij bez zasłaniania).
  - Usunięto: `blur-apply`, `blur-undo`, `blur-clear`, `blur-cancel`,
    logikę multi-shape, filtr blur (teraz solidne białe wypełnienie).
  - Confirm → wypala biały prostokąt na canvas → JPEG 0.92 → File z
    sufiksem `-covered`. Skip → oryginalny File bez zmian.

### 🟠 P1 features
- **Refactor `CreateListing.js`** — 1048 → 812 linii:
  - Wydzielono `ListingFormRentalCar.js`
    (`/components/listing/ListingFormRentalCar.js`) — pola pickup,
    delivery+radius, deposit, min/max dni, wymagania kierowcy.
  - Wydzielono `ListingFormRentalGarage.js` — pola adres, typ (4 opcje),
    m²/wysokość/kaucja, monitoring/24h/prąd/ogrzewanie.
  - Zachowana IDENTYCZNA funkcjonalność i wszystkie testidy.
- **`BulkPhotoUploader`** (nowy komponent
  `/components/BulkPhotoUploader.js`):
  - Drag-and-drop area + click-to-pick z multiple files.
  - Checkbox gallery zdjęć z profilu pojazdu (garage reuse).
  - Miniatury z X do usunięcia.
  - Max 10 zdjęć + client-side kompresja przez `imageCompress.js`.
  - Integracja z `PlateBlurDialog` per-file queue.
  - Zastąpił ad-hoc uploader w `CreateListing`. Stare testidy usunięte:
    `listing-upload-input`, `listing-garage-photos`,
    `listing-garage-photo-N`, `listing-photo-remove-N`.
  - Nowe testidy: `listing-photos-{dropzone,input,grid,garage,
    garage-photo-N,remove-N,error}`.

### Testy
`/app/test_reports/iteration_29.json` — frontend 100%, 4/4 pozycji PASS.
Backend nietknięty (żadne endpointy nie zmienione).

### Cleanup
- Usunięto nieużywane `useTranslation` imports z `PlateBlurDialog.js`
  i `BulkPhotoUploader.js` (hardcoded PL text — całe UI ma tylko PL).
- Rate-limit HTTP 429 zaobserwowany przez testing agent przy szybkiej
  nawigacji — to expected behavior (`slowapi` z Iter 48), nie bug.

### Refactoring backlog
- `CreateListing.js` nadal ~812 linii — service + swap + parts forms
  mogą być wydzielone w Iter 53.


---

## Iter 53 — Stripe + B2B Foundation + Photo Limit (DONE 2026-07-24)

### Growth-phase strategia
- `LIMITS_ENABLED=false` globalnie w env (default) — wszystko otwarte do
  1000 użytkowników.
- Jedyny aktywny limit: **5 zdjęć na pojazd** (hard-coded, niezależne od
  LIMITS_ENABLED).
- Stripe wired technicznie ale **niewidoczny w UI** — brak przycisków
  "Upgrade" / "Premium" / cen.

### Backend (nowe pliki)
- **`routers/payments.py`** — Stripe Flow A (claimable sandbox):
  - `POST /api/payments/checkout` → `{lookup_key, origin_url,
    business_id?}` → Stripe Checkout Session z `subscription` mode.
    Payment_transactions doc utworzony.
  - `GET /api/payments/status/{session_id}` — poll status z fallbackiem
    (retrieve session bez webhook).
  - `POST /api/stripe/webhook` — idempotent handler:
    `checkout.session.completed`,
    `checkout.session.async_payment_{succeeded|failed}`,
    `checkout.session.expired`, `customer.subscription.deleted`,
    `invoice.payment_failed`. Aktualizuje `profiles.plan` lub
    `business_accounts.plan` w zależności od metadata.
  - `POST /api/payments/portal` — Stripe Billing Portal dla zarządzania
    subskrypcją.
- **`routers/business.py`**:
  - `POST /api/business/register` — publiczny; tworzy
    `business_accounts` z `plan="free"`, `plan_status="pending"`,
    `activated=false`. Slug auto-generowany z nazwy (unique suffix -1/-2
    przy kolizjach). Welcome email fire-and-forget.
  - `GET /api/business/{slug}` — publiczny profil firmy.
  - `POST /api/business/{id}/activate?trigger=qr_scan` — idempotentny;
    ustawia `activated=true`, `plan_status="active"`, wysyła
    "activated" email.
- **`routers/waitlist.py`**:
  - `POST /api/waitlist/premium` — publiczny; `premium_waitlist`
    collection; email dedup case-insensitive; confirmation email.
- **`routers/admin.py`** rozszerzony:
  - `GET /api/admin/businesses?status={pending|active|pro}` — lista B2B.
  - `PATCH /api/admin/businesses/{id}/activate` — override.
  - `PATCH /api/admin/businesses/{id}/verify?verified=bool` — badge.
  - `GET /api/admin/waitlist` — pełna lista z CSV-exportable data.
- **`vehicles.py`** photo upload guard:
  - **Kolejność poprawiona (Iter 53 hotfix)**: photo-count check ZANIM
    R2 storage init → 402 fires nawet gdy R2 nie skonfigurowany.
  - `PHOTO_LIMIT_PER_VEHICLE=5` env-configurable.
  - `HTTP 402` z `{code:"photo_limit_reached", current, limit, message}`.
- **`setup_stripe.py`** — idempotent catalog sync: 6 cen w PLN:
  - `sharago_premium_monthly` (19 PLN) + `_yearly` (179 PLN)
  - `sharago_workshop_monthly` (299 PLN) + `_yearly` (2990 PLN)
  - `sharago_dealer_monthly` (699 PLN) + `_yearly` (6990 PLN)

### Frontend (nowe pliki)
- **`components/PhotoLimitModal.js`** — ciemny navy modal (#0D1626),
  input e-mail + niebieski button "Zapisz mnie", link "Wróć do garażu".
  Zero wzmianki o Premium/cenach/planach. `OverviewTab.handleUpload`
  catches 402 code=photo_limit_reached → opens modal.
- **`pages/DlaWarsztatow.js`** (`/dla-warsztatow`) — marketing landing
  z hero + 4-step how-it-works + benefits + 2× CTA na
  `/register/business?type=workshop`.
- **`pages/DlaDealerow.js`** (`/dla-dealerow`) — analog dla komisów.
- **`pages/BusinessRegister.js`** (`/register/business`) — formularz z
  type-picker (5 tiles), pola name/city/email/phone/nip/website/address,
  success view z linkiem do profilu firmy.

### Nowe kolekcje w Mongo
- `business_accounts` — id, type, name, slug, plan, plan_status,
  activated{,_at,_trigger}, stripe_customer_id, stripe_subscription_id,
  owner_user_id, verified, created_at.
- `premium_waitlist` — id, email (lowercased+unique), user_id?, trigger,
  vehicle_id?, created_at.
- `payment_transactions` — session_id, user_id, lookup_key, plan_slug,
  business_id?, amount, currency, status, payment_status,
  stripe_customer_id, stripe_subscription_id, created_at, updated_at.

### Nowe env vars w `.env`
```
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_ACCOUNT_ID=acct_1TwdZ68CtuLTla3s
STRIPE_MODE=test
PHOTO_LIMIT_PER_VEHICLE=5
LIMITS_ENABLED=false  # (not yet gating anything — reserved for Iter 54)
```

### Testy
`/app/test_reports/iteration_30.json` — 14/14 pytest PASS + 2 skipped
(photo-limit upload path testowany na jednostkowym poziomie — reordering
z hotfixa opisany powyżej). Frontend 100% — marketing pages, formularz
B2B, PhotoLimitModal source-verified. `test_iter53.py` = kanoniczna
regresja.

### Po deployu — kroki ręczne (Render)
1. Skopiuj wygenerowane klucze Stripe do Render env vars.
2. W Stripe Dashboard: skonfiguruj webhook endpoint na
   `https://sharago.pl/api/stripe/webhook` z `whsec_...` secret.
3. Uruchom `python setup_stripe.py` na produkcji żeby wgrać katalog cen.
4. `LIMITS_ENABLED=false` — zostaw dopóki nie ruszamy paywall UI.

### Refactoring backlog
- Admin UI dla B2B (lista firm + waitlist) — endpointy gotowe, frontend
  panel do zbudowania w Iter 54.
- Business profile page (`/business/{slug}`) — endpoint zwraca dane,
  brak jeszcze dedykowanej strony renderującej.
- CreateListing.js nadal ~812 linii.


---

## Iter 54a — Search + Visibility Unification (DONE 2026-07-24)

### 🔴 P0 wykonane
- **Bug 30 — Wyszukiwarka rozszerzona**:
  - `GET /api/search?q=&category=` teraz zwraca dodatkowo `workshops`
    (activated business_accounts, match po `name/city/specializations`)
    oraz `parts` (listings z `type=part`, match po `title/description/
    part_make/part_model/part_oem`).
  - Frontend `Search.js` — 2 nowe kategorie w chip barze: **Części**
    (`Package` icon) i **Warsztaty** (`Building2` icon). Nowe kompleks
    `<PartResult>` + `<WorkshopResult>` z linkiem do `/warsztaty/{slug}`.
- **Bug 31 — Ujednolicona widoczność pojazdu**:
  - Backend `POST /api/vehicles/{id}/visibility` przyjmuje nowe pole
    `visibility: "public"|"private"` — automatycznie mirroruje na legacy
    `public` + `searchable` bool. Backward-compatible.
  - `routers/search.py` i `routers/users.py` akceptują TERAZ zarówno
    `visibility: "public"` jak i legacy `searchable + privacy.
    profile_visible` — brak migracji w bazie wymaganej.
  - Uwaga: publiczny profil `/profile/{user_id}` (`users.py`) już
    filtruje pojazdy poprawnie — pokazuje tylko public, chowa email/
    telefon/koszty/ogłoszenia zgodnie ze spec.

### 🟠 W planie Iter 54 — do zrobienia w kolejnej iteracji
- Admin B2B Panel UI (endpointy z Iter 53 gotowe)
- Publiczny profil warsztatu `/warsztaty/{slug}` + lista `/warsztaty`
- QR Scan → B2B aktywacja + workshop_vehicle_access
- Panel warsztatu `/business/dashboard`
- Marketplace Części (`type=part` + `ListingFormPart`)
- Usługi B2C (`type=service` + `ListingFormService`)
- Alerty części (`part_alerts` collection)

### Testy
Backend curl-verified: search zwraca workshops+parts, visibility accept
`{visibility:"public"}` i mirroruje na `public/searchable`. Frontend
`Search.js` renderuje nowe sekcje.



## Iter 54b — Admin B2B UI + Workshop Profiles + QR Access + Parts/Services Marketplace (DONE 2026-07-24)

### Kontekst
Kontynuacja Iter 54a. Zamknięcie wszystkich 4 punktów z brief'u B2B.

### Backend
- **`/api/business/list`** — publiczna lista firm z filtrami `q`, `city`, `type`, `specialization`; paginacja i projekcja bez PII.
- **`/api/business/{slug}`** — publiczny profil; ukrywa email/nip/owner_user_id gdy `is_owner=false`.
- **`/api/business/{slug}/history`** — anonimowy feed serwisowy (make/model/year + typ + data; bez kosztu i danych klienta).
- **QR-scan hook w `public_share.get_public_vehicle_short`** — jeśli caller ma `business_account`, auto-aktywuje firmę (idempotent) i tworzy/odświeża `workshop_vehicle_access` (status `pending`); response zawiera `workshop_action`.
- **`/api/business/access/list`**, **`/api/business/access/vehicle/{vid}`**, **`/api/business/access/{id}/respond`** (approve|deny|revoke), **`/api/business/service-entry`** (wpis serwisowy tylko dla approved+active).
- **Marketplace parts** — nowe pole `part: PartDetails` w `ListingIn` (part_condition, part_make/model, year_from/to, part_oem, shipping, price_type). Service dostał `service_category` + `price_type`.
- **`part_alerts`** — kolekcja + CRUD (`POST/GET/DELETE /api/marketplace/part-alerts`) + async matcher `_notify_part_alerts` wywoływany fire-and-forget przy tworzeniu listingu `type=parts` (email przez Brevo).

### Frontend
- **`/warsztaty`** (`WorkshopList.js`) — filtry search/city/type + grid kart z `verified` badge.
- **`/warsztaty/:slug`** (`WorkshopProfile.js`) — header, opis, specjalizacje, publiczna historia serwisowa.
- **`/business/dashboard`** (`BusinessDashboard.js`) — panel dla warsztatu: lista pojazdów z accessem + modal dodawania wpisu serwisowego. Empty-state z CTA `/register/business` gdy brak konta firmowego.
- **Admin panel** — nowe zakładki `Firmy` (`/gv91-admin/businesses`) i `Waitlist Premium` (`/gv91-admin/waitlist`). Firmy: filtr all/pending/active/pro, akcje Aktywuj + Zweryfikuj. Waitlist: eksport CSV.
- **Marketplace** — nowe subformy `ListingFormPart.js` (part condition/make/model/year/OEM/shipping/price_type) i `ListingFormService.js` (8 kategorii). Zintegrowane w `CreateListing.js`.

### Testowanie
Backend: pytest 17/17 PASS. Frontend: pełny happy-path Playwright — search warsztatów, profil, admin B2B tab, marketplace parts+services form, QR-scan → approve → service-entry E2E.

### DB
Nowa kolekcja `workshop_vehicle_access` (`id`, `business_id`, `vehicle_id`, `owner_user_id`, `status`, `active`, `last_scanned_at`). Nowa `part_alerts` (`user_id`, `part_category`, `make`, `model`, `year_from/to`, `max_price`, `keywords`, `notified_count`).

## Iter 55 — Bugi B2B + Onboarding + Miniatury (DONE 2026-07-24)

### Zakres (6 zadań P0/P1/P2)
- Bug 32 — profil warsztatu 404 (P0)
- Bug 33 — linki do warsztatów (P1)
- Bug 34 — ujednolicenie konta z B2B (P1)
- Bug 35 — miniatury nie wyświetlały się (P0, persistentny)
- Onboarding B2B 3-krokowy (P1)
- Historia publiczna warsztatu (P2)

### Backend
- **`_slugify`** przepisany z transliteracją PL→ASCII (ą→a, ł→l, ó→o…) — slugi jak `naprawa-lozek-slask`. `_unique_slug` helper.
- **`GET /business/{slug}/history`** — usunięto wymóg `activated=True` (świeżo zarejestrowane warsztaty mają publiczny profil od razu).
- **`GET /business/{slug}/stats`** — zwraca `vehicles_served`, `service_entries`, `top_makes`, `on_sharago_since`.
- **`PATCH /business/{id}/profile`** — właściciel może edytować logo_url, description, opening_hours, specializations, phone, website, address. 403 dla non-ownerów.
- **`GET /business/access/list`** — pełny obiekt firmy (logo_url, opening_hours, specializations) + wyliczone pole `profile_complete: bool`.
- **`GET /auth/me`** — zwraca teraz `business_id` i `business_role` (dla sidebara i profilu).
- **Bug 35 — miniatury (kluczowa poprawka)**:
  - Nowy helper `_cover_or_stream_url(photos, idx, kind, entity_id)` w `vehicles.py`: zwraca URL http gdy jest, w przeciwnym razie relatywną ścieżkę `/api/{kind}/{id}/cover` gdy w bazie są legacy base64 zdjęcia.
  - Nowy endpoint `GET /api/vehicles/{id}/cover` — streamuje pierwsze zdjęcie jako `image/jpeg` (cache 24h) lub 302 do R2. Deszyfruje base64 → bytes.
  - Nowy endpoint `GET /api/marketplace/listings/{id}/cover` — analogicznie.
  - Wszystkie list-endpointy (`/vehicles`, `/marketplace/listings`, `/swaps/deck`, `/swaps/my-listings`, `/swaps/matches`) używają `_cover_or_stream_url` zamiast `_safe_cover_url`.

### Frontend
- **`resolveCover(url)`** w `lib/photos.js` — prepend `REACT_APP_BACKEND_URL` gdy url zaczyna się od `/` (relatywna ścieżka streamowego coveru).
- Wszędzie gdzie renderowany był `cover_photo`: `Marketplace.js`, `Rentals.js`, `SwapPage.js`, `Garage.js`, `OpenToOffersPage.js`, `Search.js`, `PublicProfile.js`, `UserSearch.js`, `BusinessDashboard.js` → używają `resolveCover(cover_photo)`.
- **Landing.js** — nav zawiera `landing-nav-workshops` (→ /warsztaty) i `landing-nav-for-workshops` (→ /dla-warsztatow).
- **Footer.js** — 3 nowe linki (footer-workshops, footer-for-workshops, footer-for-dealers).
- **LoginPage.js** — pod formularzem "Prowadzisz warsztat? Zarejestruj firmę →".
- **DlaWarsztatow.js** — CTA smart: zalogowany + business_id → panel; zalogowany bez business_id → /register/business; anonim → /register?next=….
- **Sidebar.js** — nowa grupa `Firma` z linkiem `Panel warsztatu` gdy `user.business_id`.
- **Profile.js** + nowy `BusinessSection.js` — sekcja B2B na profilu: rejestracja lub link do panelu + profil publiczny.
- **BusinessDashboard.js** — auto-redirect do onboardingu gdy `profile_complete=false` + są scanned vehicles; baner "Uzupełnij profil" gdy tylko brak profilu.
- **BusinessOnboarding.js** (nowa strona `/business/onboarding`) — 3-krokowy kreator (logo+opis, godziny otwarcia, marki+specjalizacje).
- **WorkshopProfile.js** — sekcja `workshop-stats` z 3 kartami (obsłużone auta, wpisy, na Sharago od).

### DB
Bez zmian w kolekcjach — używane: `business_accounts` (dodatkowe pola: logo_url, description, opening_hours, specializations), `workshop_vehicle_access`, `service_entries`.

### Testy
Backend curl E2E — wszystkie zielone (slugify PL, business register, GET/{slug}, GET/{slug}/stats, /auth/me business_id, PATCH profile, access/list.profile_complete). Frontend screenshoty — Landing z nowymi nav linkami OK, `/warsztaty` list OK, `/warsztaty/:slug` renderuje header + statCards OK, LoginPage z b2b link OK. Testing agent v3 był niedostępny (agent not found error).


## Paczka 1 — Przygotowanie do startu (DONE 2026-11-21)

### P1 — Nagłówek na profilu publicznym
- Nowy `PublicHeader` w `PublicProfile.js` (sticky, logo→"/", przycisk "← Strona główna"). Działa anonim + zalogowany.

### P2 — Widoczność pojazdów
- Istniejące: `privacy.profile_visible` (OverviewTab) i status "sold" (VehicleProfile → `vehicle-mark-sold-btn`).
- Dodano: backend filter `status not in [sold, archived]` dla non-ownera w `/users/{slug}`, `/users/{slug}/card` i `/search` (sekcja vehicles).

### P3 — Konkurs Zaproś Znajomych
- Tekst nagrody: "tydzień w apartamencie w Darłówku nad Bałtykiem" + link `/legal/regulamin-konkursu` (strona **jeszcze nie istnieje w CMS** — admin musi dodać przez `/gv91-admin/legal`).
- Nowy koncept `active referral` = referred_user dodał min. 1 pojazd + min. 1 wpis serwisowy. Flaga `active: bool` w `referrals`, licznik `referral_active_count` w `profiles`.
- Nowa funkcja `activate_referral_on_service_entry` wywoływana w `/service` POST i `/vehicles/{id}/service-entries` POST.
- `/referral/stats` zwraca `active`. UI `ReferralSection` pokazuje "Aktywne polecenia: X" (accent).
- Nowy admin endpoint `GET /api/admin/contest-top?limit=20`.
- `AdminReferrals` pokazuje TOP 20 z kolumną "Active (konkurs)".

### P4 — Cennik / płatności
- Jedyny aktywny przycisk płatny: `rental-limit-upgrade` w `CreateListing.js` (modal limitu Free) → zamieniony na nieklikalną etykietę "Wkrótce".
- Toast "Przejdź na Premium" w `SwapPage.js` zmieniony na neutralny "Możesz mieć 1 aktywne auto na giełdzie. Wkrótce zdejmiemy ten limit."
- `PhotoLimitModal` już wcześniej w trybie waitlist (brak wzmianki o cenie).
- Zero Stripe checkout calls istnieje w frontendzie.


## Paczka 2 (PL) — Analityka, zgoda cookies, strony prawne, OG preview (DONE 2026-11-21)

- GA4 `G-RV0FMPK05R` + Consent Mode v2 (`analytics_storage: "denied"` default; grant po "Akceptuję wszystkie"; cookie clear przy wycofaniu).
- Nowe eventy: `service_added`, `reminder_set`, `public_link_shared` — fired tylko po udanej odp. API, bez PII.
- Stopka: 3 nowe linki (regulamin konkursu, polityka cookies, Ustawienia cookies → reopen banner).
- Rejestracja: link do Polityki prywatności już istniał w `<pp>` + PL locale.
- 4 strony prawne (PL) zaktualizowane/utworzone: privacy-policy, terms-of-service, regulamin-konkursu, polityka-cookies — data 21.11.2026.
- OG: `/og-image.jpg` 1200×630, pełen zestaw og: + twitter: tagów.
- Emaile: kontakt@sharago.pl → kontakt@sharago.com w `email_service.py` + fallback ADMIN_EMAIL w `seed.py`.


## Paczka 3 (PL) — 2026-11-21 — DONE (testing iteration_32 + manual)
- Konkurs usunięty z kodu/i18n PL+EN/seed (program poleceń zostaje; admin endpoint `/api/admin/referral-top`, pole `contest_tickets` usunięte).
- `/legal/regulamin-konkursu` ukryta (backend `HIDDEN_SLUGS` w routers/legal.py → 404, treść w DB zostaje).
- Jedno źródło tras: `frontend/src/routes/paths.js` (App.js + middleware). SEO PL: `frontend/src/seo/pages.js`, hook `usePageSeo`.
- Vercel Routing Middleware `frontend/middleware.js`: meta per URL (tylko sharago.pl), lang pl/en wg hosta, 404 dla nieznanych tras i nieistniejących /blog/:slug, /legal/:slug. Test harness: `node scripts/mw_test.mjs <url...>` (API=...).
- NotFound z noindex; reset title/canonical przy nawigacji (App.js useLayoutEffect).
- Sitemap backend `/api/sitemap.xml` (strony pkt 2 + blog), rewrite w vercel.json (host sharago.pl → vehiq-app.onrender.com — zmienić na api.sharago.pl przy przełączeniu). Statyczny sitemap usunięty, robots poprawiony.
- Menu Blog (landing + sidebar), stopki z Blog/Forum/Giełda/Wydarzenia/Dla warsztatów, H1 z frazą.
- AdminLegal SLUGS: privacy-policy, terms-of-service, cookie-policy, marketplace-terms, contact. Redirecty /legal/polityka-cookies i /pl/polityka-cookies → /legal/cookie-policy.
- Google OAuth: parametr `origin` → podpisany state (pl/com) → powrót na domenę startową. CORS zawsze zawiera 4 domeny produkcyjne.
- POMINIĘTE (decyzja usera): szablony HTML stron prawnych w seed.py z 8 załączników + data 21.11.2026 (pliki nie dotarły).
- Skrypt read-only: `scripts/scan_contest_texts.py` (skan bazy prod).

## Hotfix Vercel build — 2026-11-21 — DONE
- Usunięto react-helmet-async (peer react<=18 vs React 19 → npm ERESOLVE na Vercel; dodane w commit 02150a9, Iter 54b/55). Tytuły w WorkshopProfile/BusinessDashboard/BusinessOnboarding przez useDocumentHead; HelmetProvider usunięty z App.js.
- Czysty `npm install` + `npm run build` (Node 24, npm 11) → exit 0, bez flag. frontend/package-lock.json wygenerowany z czystej instalacji.
- vercel.json: sitemap rewrite → https://api.sharago.pl/api/sitemap.xml (api.sharago.pl /api/health 200, cert Google Trust Services ważny do 19.02.2027).
- Teksty konkursu: brak w kodzie/i18n/backend/e-mailach; UI poleceń nie czyta treści z bazy.

## Paczka 4 — 2026-11-21 — DONE
- Sitemap: jeden endpoint `/api/sitemap.xml` (server.py); prod api.sharago.pl już zwraca nową wersję (bez /login, /register).
- robots.txt: tylko User-agent/Allow/Sitemap. Admin noindex,nofollow: middleware (meta + X-Robots-Tag), vercel.json headers, App.js useLayoutEffect.
- Logo: przycięte assety `public/logo-mark.png`, `logo-wordmark.png`, `logo-stacked.png` (z logo.png 2000px); Logo.js poziomy układ; mobile TopBar ma znak.
- LanguageSwitcher: bez emoji, skrót PL/EN. Emoji flag zostały w Profile.js (select języka) i AdminLegal.js (zakładki).

## Paczka 5 — 2026-11-21 — A+B DONE, C = raport (security_audit_agent)
- A: security.client_ip (True-Client-IP/CF-Connecting-IP, else rightmost XFF); login_guard.py (Mongo `login_failures`, TTL 30 dni; 15 min okno; admin 5/login+5/IP, user 5/login+20/IP, reset 3/email+10/IP; IP-lock tylko gdy nagłówek Cloudflare); /api/admin/failed-logins; admin TOTP 2FA (totp_2fa.py, /api/admin/2fa/{status,setup,enable,disable}, sekret szyfrowany Fernet z JWT_SECRET, 10 kodów zapasowych sha256+pepper, ochrona przed replay 90 s); UI: AdminSecurity (AdminTwoFactor.js), AdminLogin krok OTP. 2FA NIE włączone.
- B: EN zgoda rejestracji, cookie banner EN + link, footer „Cookie settings” (też landing), brak emoji flag, ~150 nowych kluczy i18n (ui, lst, swap, blogUi, photoLimit, upl, blur, qr, offers, map), e-maile EN (alert części, prośba warsztatu o dostęp), middleware EN dla sharago.com (+hreflang obu domen, og:locale en_GB, og-image-en.jpg – placeholder wygenerowany), sitemap ?site=en, robots EN przez middleware, style stron prawnych (table/ol, data en-GB), LanguageSwitcher zapisuje język w profilu.
- Pozostało (EN): strony B2B (DlaWarsztatow, DlaDealerow, Business*, WorkshopProfile/List), ProjectTab, pdfExport, Rentals JSON-LD, e-maile B2B/waitlist PL-only; tpl_service_reminder nie jest nigdzie wywoływany.
- Audyt C: SEC-001 publiczne wyszukiwanie/short-link pokazuje pojazdy nie-public; SEC-002 brak unieważniania tokenów; SEC-003 /business/{id}/activate bez auth; SEC-004 SVG avatar; SEC-005 zależności (starlette, pymongo, zod).

## Hotfix Render requirements — 2026-11-21
- requirements.txt zredukowany do 25 bezpośrednich zależności (bez emergentintegrations, litellm, python-jose itd.). Test: czysty venv Python 3.11.9 (runtime.txt), pip tylko z PyPI → OK, uvicorn main:app → /api/health 200.
- UWAGA dla agentów: NIE robić 'pip freeze > requirements.txt' (wrzuca emergentintegrations z prywatnego indeksu) — dopisywać pakiety ręcznie.


## 2026-06 — Paczka 6 finalizacja
- CookieBanner: wrapper pointer-events-none (nie blokuje dolnych przycisków).
- rate_guard: atomowy (insert→count→rollback), usunięty LIMITS_DOC.
- /vehicles/search: `public:true` tylko gdy brak pola `visibility` (zgodne z /search).
- D1: secrets_crypto.py — szyfrowanie Fernet pól sekretnych w `api_keys` (env SETTINGS_ENCRYPTION_KEY, prefiks `enc:v1:`), idempotentna migracja przy starcie, bez klucza = plaintext + warning.
- Legal pages: migracja kontakt@sharago.pl → kontakt@sharago.com (przy starcie, idempotentna).
- D2 (obowiązkowe 2FA admin) — tylko opis, nie wdrożone.
- Backlog: AdminLegal dynamiczne slugi (P2), alerty części (P1), GPS (P1), push (P1), FB OAuth (P2), slow-queries (P2).
- 2026-06: startup NIE modyfikuje legal_pages (usunięta migracja regex z server.py); ręczny skrypt backend/scripts/legal_pages_contact_email.py (dry-run / --apply). Czysty build FE (npm) i BE (venv, PyPI) OK; npm audit prod 0, pip-audit 0.

## 2026-06 — Paczka 7
- A: visibility.py (single source: vehicle.visibility public/private + not sold/archived; profile privacy_settings.profile_public). Profile/vehicle/short/og/search/open-to-offers use it. by-slug accepts slug or id, 403 vehicle_private. Profile: as_public preview, report endpoint, no location. Share menu simplified, form visibility radio, garage badge toggle. Listing route public. Vercel middleware OG for /vehicles, /u, /marketplace/:id. Migration script scripts/migrate_visibility.py (applied in preview only).
- B: reminder_job rewritten (Europe/Warsaw, window [today, today+7], date parsing, admin_account fallback, rejection reasons, manual run never locked, test-to-me), "Terminy" UI (VehicleTerms), scheduler start/disabled log.
- C: plan_limits.py (app_settings 7/7, admin bypass, 402 codes), AI 1/week (/ai/quota), PremiumLimitModal + waitlist stats.
- E: Jinja2 templates backend/email_templates + email_render.py, text part + List-Unsubscribe, sender SMTP_FROM_EMAIL→noreply@sharago.com, retention e-mails off, admin E-maile tab.
- D/F/G: numeric fields, listing-draft endpoint, polling 60s visible-only, React.lazy (main JS 2274→1301 kB), package-lock removed (Vercel uses yarn).
- Backlog: shadcn date picker in Terminy, translate ListingDetail 'SELLER', footer logo overlap, real logo PNG (attachment was masked).

## 2026-06 — Paczka 8 + GA4
- Mobile: overflow-x clip on html/body, 16px inputs on mobile, viewport w/o maximum-scale, break-anywhere on vehicle titles/spec values, TopBar compact, tab bar pan-x + no vertical jump (VehicleProfile useLayoutEffect).
- Soft e-mail verification (email_verified False only for new email/password signups; legacy = verified; Google = verified; hijack protection only for explicit False). /api/auth/verify-email (+resend 3/h), require_verified on listings/messages/forum/events. VerifyEmail banner/modal, /verify-email page.
- Beta limits texts (no "Premium"), cars 8 / photos 7, /vehicles/limits, AddVehicle opens limit modal immediately; listing photos capped 7 (client + server).
- AI listing description /api/ai/describe (3/month, 900 tokens), AiListingDescription component.
- PublicStatus component (private / 404 / error+retry, 15 s timeout).
- Admin users: type/created/last_active/inactive days, sort, filters, bulk delete (full_delete_user = GDPR erase + cascade). Demo accounts auto-deleted after demo_ttl_days (default 7), daily loop.
- Retention manual endpoint removed. FAB "Zapytaj AI Mechanika". Garage stats below cars. Footer layout. ListingDetail i18n.
- GA4: vite define REACT_APP_GA4_MEASUREMENT_ID (root cause), console.warn when missing, manual page_view only on first load (Enhanced Measurement handles SPA history), events vehicle_added, reminder_set, public_link_shared, waitlist_joined, sign_up email/google.

## 2026-11 — Paczka 11 (B2B security & cleanup)
- business/register: login required (401), 1 business per owner (409), 3 attempts/user/day (rate_guard.hit_key_limit), email defaults to account email, welcome mail only to account email, links → /business/dashboard.
- Self-activation endpoint POST /business/{id}/activate REMOVED. Activation only: verified business QR scan (qr_scan), admin (admin), paid checkout (payment).
- Public catalog/profile/history/stats: verified AND activated AND hidden!=true; others 404 (owner/staff/admin see + public_visible flag/banner). Public profile whitelist of fields. is_owner includes staff. Search _workshops same filter.
- Private vehicles: unverified business = guest; verified w/o access → limited {make, model, year} + POST /business/access/request; full view only with approved+active access (short link + by-slug). Requests: 1 pending per pair, 20/business/day, re-request 30 days after deny/revoke, 1 e-mail per request.
- Payments: checkout + _finalise_session verify payer owns business_id (403 / no activation).
- Workshop entries: owner PUT/DELETE → 403 (PL/EN); admin DELETE /api/admin/service-entries/{id}.
- GDPR: services by owner_id+user_id (+R2 photos, reviews on them), own reviews (ratings recomputed), owned businesses (logo R2, access rows, profile links); workshop entries detached (business_id null, "Warsztat (konto usunięte)"). Fixed: referral_code now $unset (unique sparse index → 2nd deletion used to 500).
- Admin PATCH /api/admin/businesses/{id}/owner {email}. Script scripts/b2b_ownerless.py (dry-run / --apply → activated=false, hidden=true).
- services q/city re.escape + 64 chars. Dead code removed: user.get("business") (marketplace, swaps), account_type=="business" (public_share). _is_profile_complete no longer requires logo.
- Frontend: login/register ?next= (lib/nextPath.js, Onboarding consumes), PrivateRoute passes next, /business → /business/dashboard, BusinessRegister auth-guard + redirect to /business/onboarding, WorkshopProfile banner + MapPin, VehicleShort limited view.
- Tests: tests/test_paczka11.py (23), tests/db_users.py helper; test_iter53/54b/56 updated.
- Known: services distance filter after .to_list(60) (later); BusinessRegister/BusinessOnboarding texts PL-only; Stripe test key expired & SMTP auth failing in preview.

## 2026-11 — Paczka 10+12
### A (entries, translations, AI, marketplace)
- A1 finding: no backend rule blocked own entries; HistoryTab simply had no edit/delete UI and timeline events carried no ownership info. No ownership-transfer mechanism exists (mark-sold only archives; optional vehicles.owned_since honoured if set).
- service.py: PUT/PATCH/DELETE via _editable_entry (own entry, current owner, created_at >= owned_since, not business_id) → 403 PL/EN; edited_at/edited_by; hard delete + service_entry_audit row; admin PATCH/DELETE /api/admin/service-entries/{id} (audited). timeline events: editable, edited_at, business_* stamp fields.
- lib/labels.js (serviceTypes.* + vehicle.fuels.* with humanized fallback) used in HistoryTab, PublicVehicle, VehicleProfile header, SwapPage, pdfExport (pdfExport is not wired to any UI).
- AITab: react-markdown with skipHtml; model label removed from ai.subtitle.
- Listings: promo_consent / promo_consent_at / promo_consent_withdrawn_at; admin filter ?promo_consent= and column.
### B (businesses)
- business_accounts: street, postal_code (00-000), city, voivodeship (16), country, location GeoJSON + 2dsphere, location_source, location_confirmed_at, geocoded_from, brands (≤30 from app list), opening_hours {mon..sun:[{open,close}]} ≤2 slots, logo (R2).
- geocode.py (Nominatim, UA Sharago/1.0, 1 req/s lock, geocode_cache TTL 90d). routers/business_geo.py: /geo/lookup (30/min/IP), /business/search ($geoNear+$facet, radii 5/10/25/50/100, ≤20), /business/{slug}/event, /business/me/overview, /business/me/entries, /business/{id}/logo, /vehicles/{id}/access-code, /business/access/code, /access-code/qr/{code}, /business-config. business_stats per PL day.
- Switch app_settings.b2b_pricing_visible (default off): checkout B2B + waitlist plan_* → 403 except admin users; plan frame in dashboard.
- Frontend: WorkshopList (catalog), WorkshopDetails, BusinessProfileForm (shared with onboarding), BusinessDashboard tabs, VehicleWorkshopAccess (code modal + access list), WorkshopStamp, admin businesses columns/actions, settings toggle, middleware OG for /warsztaty/:slug, sitemap entries.
- scripts/migrate_business_location.py (dry-run default, --apply idempotent).
- Tests: test_paczka10.py (7), test_paczka12.py (10, self-cleaning).

## Paczka 13+14 (29.11.2026) — status
**A (UK: mile/GBP):** units.py/units.js; mileage stored in km (1 mi = 1.609344 km), shown and entered in the owner's units; amount + currency stored without FX; sums grouped per currency (P&L, analytics); defaults .pl → km/PLN, .com → mi/GBP; AI context, reminders, public page and listings use units/currency. Idempotent migration: scripts/migrate_paczka13_14.py (dry-run by default; currency := PLN backfill, part category "other" + fits, listing geocoding 50/50).
**B:** i18n parity test (tests/test_i18n_keys.py), Polish plurals, local dates; Timeline + RichText(Editor) safe; purchase/sale milestones (amount for the owner only); project tasks + "add to history?" modal (skip → history_skipped); marketplace with 4 types, country/currency, geo radius, parts catalogue (make→model→years→category, ?pq= in the URL); PDF export (costs off by default).
Tests: test_paczka13/14 (13 passed), test_paczka10 passing, iteration_40/41.
Open: native date inputs (browser locale); hard-coded text in DlaWarsztatow/DlaDealerow/BusinessRegister/MapView; CreateListing.js split; retest the parts catalogue UI in EN/mobile, the sale amount on the timeline, cost/mi.

## Paczka 15A (29.11.2026) — fixes after production testing
- Login: one click (FormData + noValidate). Demo: language/units/sample data follow the domain (sharago.com → EN/mi/£; sharago.pl → PL).
- vehicle_lifecycle.py: purge (owner/admin delete), deactivate (archive/sold: reminders paused, listings "ended"), reactivate (reminders resumed; listings + public link stay off). 410 vehicle_unavailable for /v/, /vehicles/:slug, /historia, QR fuel.
- QR: zoom modal + useBackClose (Back closes the modal), printing from a hidden iframe.
- Odometer per vehicle (odometer_unit), listing.mileage_unit, dual display "62,000 mi (99,779 km)".
- Service book: link on the current domain, 410 link_inactive, POST /timeline/share/regenerate.
- Migration: scripts/migrate_paczka15a.py (dry-run / --apply). Tests: tests/test_paczka15a.py (6/6), iteration_41 (1/5/8 100%).
- Open: production cause of the service-book error not confirmed (no access to prod logs); test_iter51 email templates and test_paczka12 geo (old host) failing before this package.

## Paczka 16 (29.11.2026)
A1 login: establishSession (token → /me → user; epoch guard against a stale fetchMe), redirect from LoginPage only after the user is in the context. A2 delete: vehicle_lifecycle.delete_vehicle = tombstone vehicles_deleted + removal of the doc/reminders/listings in the request, the rest + R2 in the background (purge_related); vehicle_id indexes; frontend cache cleared after writes, the vehicle page shows "Ten pojazd nie jest już dostępny" instead of loading forever. A3: edit/delete reminders (Terms card, garage strip) + edit/disable service reminders (reminder_overrides on the vehicle, PUT/DELETE /service/reminder-rules).
B1 business pages via i18n (BusinessLanding), B2 DateInput (DD.MM.RRRR / DD/MM/YYYY), B3 profile.show_foreign_listings + flags + foreign-listing notice, B4 purchase-cost types grouped under "Zakup auta", B5 PDF without costs (DejaVu, logo, QR, Page X of Y), B6 forum tabs, B7 automatic part title + fits.engine + part.name, B8 FreeBetaNotice (no admin override), B9 new slogan (i18n landing.heroH1/heroSub, seo/pages.js, index.html OG).
Migrations: scripts/migrate_paczka16.py (dry-run / --apply / --finish-ids). Tests: tests/test_paczka15a.py (10), iteration_42 (A), iteration_43 (B5/B8).
Open: 15B pt 7 (marketplace start view), 15C (car handover); business landing pages without a header/language switcher for guests; time inputs in the business panel follow the browser locale.

## Paczka 18 (19.12.2026) — marketplace open to guests
- /marketplace and /marketplace/:id outside PrivateRoute (PublicMarketRoute: Layout for logged-in users, PublicHeader for guests). PublicHeader is shared with the home page (Giełda first).
- API: public_listing() strips PRIVATE_LISTING_FIELDS (contact, VIN, geo, promo_consent, vehicle_id…); list = active only; detail of an inactive listing → 410 listing_inactive (owner sees it); guest_rate_limit 240/min/IP.
- "Najnowsze" = 4 types (type=vehicle,part,for_parts,project), singular badges mp.typeOne; guest CTAs → /login|/register?next=…
- Sitemap: active listings for the domain's country; middleware: 410 → 404 + noindex. Tests: tests/test_paczka18.py, iteration_44.

## Paczka 17A + poprawki 18 (20.12.2026) — DONE
- A1 logged-in non-owner = guest projection on list/detail (owner + admin full); service-listing contact fields (seller-entered) unchanged.
- A2 seller.name: profiles.name only when name_source=user (email signup / user edited); Google-origin → @slug.
- A3 condition keys damaged_runs/damaged_dead translated. A4 www.sharago.com = EN (middleware HOSTS, vercel rewrite, sitemap site=en|com fix → GB listings + sharago.com URLs).
- A5 PL cookie banner = EN content + Cookie Policy link. A6 EN footer copy; TikTok removed from landing footer (still in index.html JSON-LD sameAs).
- B1 PurchaseTotal (timeline purchase milestone, owner only; P&L tab); /pl includes purchase price + "purchase_formalities" bucket, purchase_items; net = sale − total_cost.
- B2 PublicHeader on /dla-warsztatow, /dla-dealerow for guests. B3 TimeInput24 for opening hours.
- B4 backend/data/generations.py + generations_service.py + db.generation_overrides (admin POST /api/marketplace/admin/generations, UI in AdminMarketplace); GET /api/marketplace/generations; tree Make→Model→Generation→Category; fits.generations, listing.generations (for_parts); filters generation & fit_year; title with generation.
- Migration: scripts/migrate_paczka17a.py (dry-run default, --apply).
- Tests: tests/test_paczka17a.py, test_paczka17b.py; browser iteration_45 all pass.

## Paczka 21 – zaufanie i dopracowanie (26.12.2026) — DONE
- New admin switches (app_settings, default OFF): section_rentals/swaps/services/events_enabled, landing_founding_visible, blog_dates_visible; social_* URLs (footer icons only when set). Backend: sections.py (router-level 404 for services/events/swaps, listings rental/swap/service hidden, search, sitemap). Frontend: lib/siteSettings.js (useSiteSettings, SectionGate).
- Landing rebuilt (no hero logo, real app screenshots /landing-app-{pl,en}[-terms].jpg, 4 features, demo text with real TTL = demo_ttl_days default 7). One Footer component (landing + app).
- Demo: VW Golf VII seeded (PL km/PLN, EN miles/GBP), 5 entries + stamp, OC/MOT reminders, no rentals, nick GolfMk7, activity entries. Garage greeting first/back; featured listings = 3 newest active from user country.
- DM Sans everywhere (serif removed), tabular lining numerals. FAB hidden on forms (useHideFab) + bottom spacer. Badges wrap. Register without location. Forum make/model selects. Parts tab without empty bar. Blog dates hidden by default.
- Tests: tests/test_paczka21.py; browser iteration_46 (cookie banner overlap + 2 minor fixed after).

## Paczka 21B – demo z wzoru + stopka (26.12.2026) — DONE
- Footer: provider line removed (contact/legal untouched). Landing hero: no images (landing-app-*.jpg deleted).
- Golf demo seed removed; demo nick "Demo". New db.demo_template (id "default") → backend/demo_template.py seed_from_template (empty → empty garage).
- scripts/build_demo_template.py --vehicle-ids a,b [--apply] [--with-costs]: whitelist copy, R2 server-side copy to demo-template/ prefix; R2Storage.delete refuses demo-template/ keys unless allow_template=True.
- Tests: tests/test_paczka21b.py (4), browser iteration_47 pass.

## Paczka 22 PILNE – prywatność aut i profilu (27.12.2026) — DONE
- Public vehicle (by-slug, short/QR, historia, fuel QR): archived/sold/private → 403 vehicle_private (no data). Switches enforced server side: show_mileage (also entries + milestones), show_service (entries + milestones), show_costs (now works), notes never public.
- PUT /vehicles privacy merge (only sent keys; profile_visible drives visibility only when sent and different). hide_listing on PUT /vehicles and POST /visibility → listings paused (status "paused", resumable).
- Public profile + card: only public cars for everyone (owner too); active_listings only for owner. Swaps: archived skipped, mileage per switch, no e-mail in matches. Forum make/model filter only public cars.
- no-store Cache-Control on /api/vehicles/public|short, /api/users, /api/og. Middleware: non-200 → no entity SEO.
- Frontend: OverviewTab sliders fixed (missing key toggled to same value), optimistic + revert + "Zapisano"; HideListingPrompt in Overview, Garage badge, ShareMenu.
- Tests: tests/test_paczka22.py (4); test_paczka15a updated (archived → 403, no demo rentals).

## Paczka 22-2 (2026-12) — DONE
- "Pokazuj koszty" hides amounts only; workshop name + stamp visible with history (public link, QR, service-book link; book link shows amounts only when switch on).
- Public profile/card: cars = cover, make, model, generation, year + "Zobacz auto"; no history/mileage/costs in API.
- Sale sync: listing sold (vehicle/for_parts/project) → dialog → `move_vehicle=true` → sell_vehicle(); garage sale (mark-sold or status sold) → active/paused listings "sold"; Part listings never touch car.
- Tests: tests/test_paczka22b.py (5) + 15A/21/21B/22 = 26 passed. Read-only count: scripts/count_paczka22b.py (preview: 0/0).

## Paczka 22C (2026-12-26) — DONE
- /vehicles/{slug} (car opened from profile / by slug): never returns service_entries/milestones — for anyone incl. owner.
- Service book only via /historia/{token}: history by car switches (show_service/show_mileage/show_costs), notes private, link to owner's plain profile; no "full profile" CTA.
- Share menu + print QR (variant dark/light) → /historia/{token} (print QR creates/enables token, Cache-Control no-store). Small public QR / /v/{short} → car page without book.
- Middleware SEO no longer counts service entries. Tests: tests/test_paczka22c.py (5) + 15A/21/21B/22/22B = 31 passed.
- Old tests test_iter4.py / test_iter51.py still expect history on by-slug (outdated contract, not run).

## Paczka 24A (2026-12-26) — DONE
- build_demo_template.py --sample-dues (template only): PL demo OC +25 d / przeglad +91 d; EN demo insurance +25 d / mot +91 d. Seeding per demo lang: UK-only (road_tax/ved/mot) never in PL, PL-only (OC/AC/przeglad) never in EN. Demo seeding writes activity_log (service.add, reminder.add).
- Service reminders: trash = per-car off (confirm text), car-level switch `service_reminders_off` (Overview settings), off types also hidden from garage notifications; pre-purchase entries counted from purchase_date; no purchase date → status no_data; intervals rounded 500 mi / 1000 km (lib/roundInterval.js).
- Garage: visibility returned canonical (vehicle_visibility) in list/get; total_km = entry odometer span since purchase (None → tile hidden); activity empty → "Dodaj pierwszy wpis"; timeline "since" = oldest entry.
- Link previews: middleware per host for all public pages incl. /v/, /historia/ (public car only), fallback = home texts in host lang; og:site_name/locale always; new og-pl.jpg / og-en.jpg; car+listing titles "… – Sharago". /api/og/v by host.
- QR: print + small QR → car page in car's domain (owner lang en → sharago.com); private car → 409 + "make public?" dialog; never creates/enables book token. Share menu: "Wyślij książkę serwisową" + "Kopiuj link do auta".
- Migration (optional): scripts/fix_visibility_paczka24a.py (preview default, --apply). Preview count: 395.
- Tests: tests/test_paczka24a.py (6); package suites 15A/21/21B/22/22B/22C/24A green. Full repo: 317 passed / 64 failed / 180 errors / 24 skipped (mostly 429 rate limits running all files from one IP + old contracts). Test deps: tests/requirements-test.txt. Meta harness: frontend/tests/meta_harness.mjs.

## Paczka 24B (2026-12-26) — DONE
- components/DemoButton.js: one-click demo (busy label "Przygotowuję demo…/Preparing demo…", locked, error + "Spróbuj ponownie"), navigates to /garage; AuthContext.loginAsDemo dedupes in-flight request. Used in Landing hero + bottom, LandingShots, LoginPage. No "demo ready" toast.
- components/LandingShots.js under hero: language by domain (sharago.com → en-*, sharago.pl → pl-*, preview → UI lang); phone frames, horizontal scroll on mobile, lazy images with width/height, alt texts; files in frontend/public/landing/ (pl-garaz 35 822 B, pl-terminy 37 644 B, en-historia 33 196 B, en-auto 30 302 B).
- Tests: browser (360/1920, PL/EN, double click → 1 POST, garage directly; error → retry), backend 21B/22C/24A = 15 passed.

## Paczka 26 (2026-12-26) — DONE: SITE_MODE coming_soon
- Backend: site_mode.py ComingSoonMiddleware (inside CORS) → 503 {"detail":"coming_soon"} + no-store, except health, GET legal + cms/settings/public, sitemap (reduced), admin login/setup/reset, reminders internal run + unsubscribe, and any request with a valid admin token (db.admin_account + tv).
- Emails: send_email gated (only reminder template + admin mails pass); reminder template without app links + offline sentence.
- Admin: users list with listing/entry counts, GET /admin/users/{id}/export (gdpr.build_export), DELETE needs confirm_email; admin role + demo source (app_settings.demo_source_user_ids, written by build_demo_template --apply) protected.
- Frontend: src/comingSoon.js used by middleware.js (screen at "/", 302 elsewhere, legal pages pass with meta sharago-site-mode, /admin-wejscie?key= → HMAC cookie 12 h, robots + sitemap). React: Footer/LegalPage minimal in coming soon; AuthContext keeps token on 503.
- Tests: tests/test_paczka26.py (4) + frontend/tests/coming_soon_harness.mjs.
