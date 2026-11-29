# Here are your Instructions

## Zasada: tłumaczenia, waluty i jednostki (od Paczki 14)

Każda nowa funkcja od razu z tłumaczeniem PL/EN i formatowaniem walut/jednostek:

- Teksty widoczne dla użytkownika tylko przez `t("…")` (`frontend/src/i18n/locales/pl.json` + `en.json`); bez tekstów na sztywno i bez surowych kluczy (`oil_change`, `petrol_95`) — etykiety typów/paliw przez `lib/labels.js`.
- Przebieg zawsze zapisywany w km; wyświetlanie i pola formularzy przez `useUnits()` z `lib/units.js` (`dist`, `toKm`, `fromKm`; 1 mi = 1.609344 km).
- Kwoty zapisywane jako `amount + currency` (PLN/GBP/EUR) bez przeliczania kursów; pole kwoty = `MoneyInput` / `CurrencySelect`; sumy tylko w jednej walucie (`totals_by_currency`).
- Daty/liczby: `U.date`, `U.num`, `U.money` (PL: 29.11.2026, 1 250 zł, 20 000 km; EN: 29/11/2026, £1,250, 12,400 mi).
- Test `backend/tests/test_i18n_keys.py` pilnuje, by PL i EN miały te same klucze i by każdy użyty `t("…")` istniał.
