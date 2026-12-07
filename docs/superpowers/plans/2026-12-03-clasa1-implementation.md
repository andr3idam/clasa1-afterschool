# Clasa 1 — implementation plan

> **Historical document, translated to English.** This is the plan as written on 2026-12-03. The code was later
> translated to English (schema v9), so table, column, function and route-file names below use the **current**
> English names where the thing still exists. The Romanian UI text, URL paths (`/azi`, `/facturi`, ...), view file
> names and the config keys' old Romanian spellings are described in `AGENTS.md`. Test file names are the ones
> planned at the time; the current test layout is in `test/` (see `AGENTS.md`).

> **For agentic workers:** native execution (implementation in-session), TDD on `calc.js` and on the critical routes.

**Goal:** a web app with daily attendance, meal orders and monthly invoicing for an afterschool class.

**Architecture:** Express 4 + better-sqlite3 + server-rendered EJS, no build step, mounted under the sub-path `/clasa1`. HMAC-signed stateless session, CSRF derived from the sid, in-memory login rate-limit.

**Tech Stack:** Node 22, express, ejs, better-sqlite3, bcryptjs, node:test + supertest.

**Spec:** `docs/superpowers/specs/2026-12-03-clasa1-afterschool-design.md`

## Global Constraints

- Fixed rates in `config.json` (`afterschoolDayRate`, `mealPriceDay`), RON, 2 decimals.
- Default: an active child = present, no order. Only the exception is written.
- A day with `school=0` is not billed at all.
- An order on an absent day is not billed.
- Relative links and assets + `<base href="/clasa1/">`; `BASE_PATH` from env.
- Buttons ≥ 48×48 px, `touch-action: manipulation`, no horizontal scroll.
- No external frontend libraries, no build step.

## Review Focus

1. An order marked on an absent day → not billed, but a warning appears in the UI.
2. Closed month + attendance edit → the invoice does not change; only "redeschide luna" (reopen the month) regenerates it.
3. A second parent of the same child (mother/father) → at most 2 approved accounts.
4. Partial payments and negative corrections → the balance does not become negative without an explicit reason.
5. A parent trying to open another child → 403, not 404 with data.

---

### Task 1: project skeleton + DB + migrations
Files: `package.json`, `src/db.js`, `src/config.js`, `test/db.test.js`
- [ ] test: `openDb(':memory:')` creates the tables; `PRAGMA user_version` = 1
- [ ] implement an idempotent migration (`CREATE TABLE IF NOT EXISTS`)
- [ ] commit

### Task 2: `calc.js` (pure function)
Files: `src/calc.js`, `test/calc.test.js`
- [ ] tests: day off ignored; absent with order → 0 portions; rounding to 2 decimals; empty list → 0; warning `absencesWithMeal`
- [ ] implement `calculateInvoice(days, dayRate, mealPrice)` and `balance(total, payments)`
- [ ] commit

### Task 3: auth (hash, session, csrf, rate-limit)
Files: `src/auth.js`, `test/auth.test.js`
- [ ] tests: hash/verify, invalid signature rejected, expiry, the limiter blocks the 11th attempt
- [ ] implement
- [ ] commit

### Task 4: app factory + login + parent registration
Files: `src/app.js`, `src/routes/auth.js`, `views/login.ejs`, `views/inregistrare.ejs`, `test/auth-flow.test.js`
- [ ] tests: teacher seed on first start; wrong login → 401; registration with a wrong code → 400; an account with state `pending` sees no data
- [ ] implement
- [ ] commit

### Task 5: "Azi" screen + toggle API + menu + day off
Files: `src/routes/today.js`, `views/azi.ejs`, `public/azi.js`, `test/today.test.js`
- [ ] tests: the absent toggle persists; bulk "toți prezenți"; a day off is excluded from the calculation; the menu is saved
- [ ] implement
- [ ] commit

### Task 6: "Luna" + month closing + invoices
Files: `src/routes/invoices.js`, `views/luna.ejs`, `views/facturi.ejs`, `views/print.ejs`, `test/invoices.test.js`
- [ ] tests: closing is idempotent; the right invoice on a full scenario; editing after closing does not change the total
- [ ] implement
- [ ] commit

### Task 7: payments (cash teacher / transfer collector)
Files: `src/routes/payments.js`, `views/plati.ejs`, `test/payments.test.js`
- [ ] tests: partial payment → the right balance; negative correction; a parent cannot record a payment (403)
- [ ] implement
- [ ] commit

### Task 8: children & accounts (approval, password reset, collector)
Files: `src/routes/children.js`, `views/copii.ejs`, `test/children.test.js`
- [ ] tests: approval activates the account; the 3rd parent is refused; password reset invalidates the old one
- [ ] implement
- [ ] commit

### Task 9: parent + collector screens
Files: `src/routes/parent.js`, `views/parinte.ejs`, `views/clasa.ejs`, `test/parent.test.js`
- [ ] tests: the parent sees only their child (403 on another id); the collector sees the whole class; a non-collector gets 403
- [ ] implement
- [ ] commit

### Task 10: mobile-first CSS + offline-tolerant JS
Files: `public/app.css`, `views/partial/{head,nav,foot}.ejs`
- [ ] 48px targets, sticky bar, no horizontal scroll, retry on error
- [ ] commit

### Task 11: container + deploy
Files: `Dockerfile`, `docker-compose.yml`, `config/config.example.json`, `README.md`
- [ ] local build, `docker run` test, health `GET /clasa1/healthz`
- [ ] Dockhand stack `clasa1` on app01 (port 8099), Caddy route `/clasa1`
- [ ] external check `curl -I https://myflix.go.ro/clasa1/`, login from a phone
- [ ] commit + homelab docs
