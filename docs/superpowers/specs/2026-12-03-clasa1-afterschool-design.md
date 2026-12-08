# Clasa 1 — afterschool attendance & meals · design spec

Date: 2026-12-03
Author: Hermes (with Andrei)
Status: approved verbally, awaiting file review

> **Historical design document, translated to English.** The code was later translated to English (schema v9),
> so table, column, function and file names below use the **current** English names (for example `children`,
> `users`, `days`, `attendance`, `months`, `invoices`, `payments`; `calculateInvoice`, `defaultSchoolFor`,
> `applyCalendar`). The UI text and screen names ("Azi", "Luna", "Plăți", "Închide luna", ...), URL paths, CSS/HTML
> identifiers, cookie names and the teacher username `invatatoare` intentionally stay Romanian and are quoted as in
> the app. This is the original design: later changes (English lessons, provisional invoices, sliding sessions,
> themes, ...) are described in `AGENTS.md`, which is the current source of truth.

## 1. Purpose

A small web application for a single class (class 1) at an afterschool, solving three things:

1. **Daily attendance** — the teacher records who is present, from her phone, in a few seconds.
2. **Food orders** — the teacher ticks who orders on that day; the day's menu can be written once, as free text.
3. **Monthly amounts** — at the end of the month, for each child: present days × afterschool rate + portions × meal price. The parent sees the amount; the teacher and the collector parent track who has paid.

Success = the teacher finishes a day's attendance + orders in **under 60 seconds, with one hand, on a phone**, without reading instructions; and at the end of the month the figures come out right without any calculations on paper.

## 2. Users and roles

| Role | Who | Can |
|---|---|---|
| **Teacher** (admin; stored role `teacher`) | the class teacher | everything: days, attendance, orders, menu, children, accounts, invoices, payments, month settings |
| **Parent** (stored role `parent`) | one per child | read-only: the child's days, totals, history, payment state |
| **Collector parent** (`users.collector = 1`) | a parent marked by the teacher | like the parent + a report on the whole class for the current/past month (who owes what, what was paid cash, what he received by transfer) |

There is no "catering" or "afterschool" role. There is no visibility between parents.

## 3. Business rules

- **Fixed rates, in config** (not editable from the UI): `afterschoolDayRate`, `mealPriceDay`. They change only by editing `config.json` + restarting the container.
- **School day** (`days.school = true`): a present child is billed `afterschoolDayRate`; if `meal_order = true`, `mealPriceDay` is added.
- **Day off** (`school = false`), whether noted by the teacher or from the **school calendar** (holidays + legal holidays): nothing is billed, regardless of the ticks. The calendar days are locked (they cannot be noted by mistake) and can be unlocked explicitly if a program was held after all.
- **Absent**: afterschool is not billed. An order on a day when the child is absent is ignored in the calculation (and flagged in the UI as inconsistent).
- **Default**: every active child starts on every school day as **present**, **without an order**. The teacher taps only the exceptions (absent, respectively order).
- **The monthly invoice** is generated at "Închide luna" and frozen: later attendance changes no longer change a closed month (reopening is an explicit action, with confirmation, and regenerates the unpaid invoices).
- **The total** = `days_present × afterschoolDayRate + portions × mealPriceDay`, rounded to 2 decimals, in RON.
- **Payments**: individual payments are recorded on the invoice (amount, method `cash` | `transfer`, **category** `teacher` | `meal`, who recorded it, when). The child's total has two independent parts — afterschool (to the teacher) and meal (to the caterer, through the collector) — and `balance = total − Σ payments` is computed **per category**; the grand total is their sum. This also covers "part cash to the teacher, part transfer to the collector", and partial payments.
  - The teacher records **cash on afterschool** (only that — the meal is not collected in cash).
  - The collector parent records **transfer on the meal** (only that — afterschool is given in cash to the teacher).
  - Each sees what the other recorded (history, with author and time) — they cannot delete the other's records, only add a correction (a negative amount) with a reason.

## 4. Data model (SQLite)

```
settings (config.json)
  afterschoolDayRate, mealPriceDay, classroomName, classroomCode,
  teacher: {username, initialPassword}   # seeded at first start, only if the users table is empty

children(id, name, active, created_at)

users(id, username UNIQUE, password_hash, name, role, child_id NULL, collector 0/1,
      state, created_at)            # role: 'teacher' | 'parent'; state: 'active' | 'pending' | 'disabled'

days(date PRIMARY KEY 'YYYY-MM-DD', school 0/1, menu TEXT NULL, recorded_by, recorded_at)

attendance(child_id, date, present 0/1, meal_order 0/1, PRIMARY KEY(child_id, date))
  # absent row => default (present=1, meal_order=0)

months(month PK 'YYYY-MM', closed 0/1, closed_at, closed_by)

invoices(id, month, child_id, days_present, portions, total_afterschool, total_food, total,
         generated_at, UNIQUE(month, child_id))

payments(id, invoice_id, amount, method, reason, marked_by, marked_at)
```

(The original design listed `payments` without a `category` column and `invoices` without `provisional`,
`english_lessons`, `total_english`, and `users` without `temporary_password`, `session_version`; those were added
by later migrations, see `AGENTS.md`. The `category` column is described in section 3.)

Indexes: `attendance(date)`, `invoices(month)`, `payments(invoice_id)`.

The calculation lives in a single pure function:

```
calculateInvoice(days[], dayRate, mealPrice) -> {daysPresent, portions, totalAfterschool, totalFood, total}
```

Only days with `school = true` enter the calculation; `meal_order` is counted only if `present = true`.

## 5. Screens

### 5.1 Teacher — "Azi" (Today; the main screen, 90% of use)

Designed for a phone, one hand:

- Compact header: the date (today), the weekday, `◀` `▶` buttons for the previous/next days, a **"Liberă"** button (marks the day as without program, with confirmation).
- Under the header: a **"meniu"** field (one line, optional) with autosave on blur.
- A vertical list, one row per child, height ≥ 56 px:
  - the child's name (left),
  - a big **Prezent/Absent** button (green/grey) — one tap toggles it,
  - a big **Comandă** button (orange when active) — one tap toggles it, visually disabled if absent.
- The bottom bar (sticky): `Toți prezenți` · `Toți absenți` · the day's counter (`22 prezenți · 14 porții`).
- **Instant saving** on every tap (fetch, no Save button); if the request fails, the button reverts and a red banner "Neconectat — reîncerc" appears.
- No horizontal scroll, no modals, no intermediate steps. Buttons have `touch-action: manipulation`, at least 48×48 px, no double-tap zoom.

### 5.2 Teacher — "Luna" (Month)

A compact calendar (7 columns), each day coloured: off / recorded / unrecorded; under the date the number of portions. Tap on a day → opens "Azi" on that date (editable retroactively).

### 5.3 Teacher — "Închide luna" (Close the month)

A big button, a single action on the selected month → generates the invoices and shows the table: child · days · portions · afterschool · meal · **total** · paid · balance. Under the table: a **"Printează raport"** button (a clean A4 page, without menus, for the collector and for the archive) and a "Trimite părinților" button that only displays a text to copy into the WhatsApp group (no messaging integration).

### 5.4 Teacher — "Plăți" (Payments)

The same list of invoices for the selected month, with a **"Cash primit"** button per child → asks for the amount (prefilled with the balance) → records the payment. It shows what the collector marked as transfer received.

### 5.5 Teacher — "Copii & conturi" (Children & accounts)

- Add a child (one field, one button).
- A list of children with the number of registered parents.
- **Pending** registrations: `username · name · requested child` → **Aprobă** / **Respinge**.
- Per parent: reset the password (shows a temporary password once), mark/unmark **collector**, deactivate the account.
- A deactivated child: disappears from "Azi", stays in the months already closed.

### 5.6 Parent — "Copilul meu" (My child)

- A card on top: the child's name, the current month, the **current total** (big), "până acum" (so far).
- A list of days: date · Prezent/Absent · Comandă · the day's cost.
- A month selector for history; for closed months: total, paid, balance, list of payments.
- Read-only, without any modify button.

### 5.7 Collector parent — "Clasa" (Class)

A table per month: child · total · cash received by the teacher · transfer received by me · balance. Totals at the bottom, a print button. Plus a **"Transfer primit"** button per child (amount prefilled with the balance, method `transfer`).

## 6. Authentication & registration

- Login: **username** + password (no email — decision 2026-12-03: accounts are made on the child's family name), session in a cookie `httpOnly`, `Secure`, `SameSite=Lax`; expiry 30 days for parents, 12 h for the teacher. (Later changed: one sliding session of `sessionDays` days for both roles, see `AGENTS.md`.)
- Passwords: bcrypt (cost 12). Rate limit: 10 attempts / 15 min / IP, then 429.
- CSRF: a per-session token on all POST forms.
- **Parent registration**: class code (from config) → username (prefilled with the child's family name) + password + the parent's name → picks the child → account with state `pending` (cannot see anything) → the teacher approves. A child can have at most 2 approved accounts (mother/father). The teacher can create the account directly, from "Copii & conturi" → "Cont nou pentru un copil", and receives a temporary password to give to the parent.
- Password recovery: no email. "Nu pot intra" → the teacher resets it from "Copii & conturi" and gives the temporary password.
- The teacher's account is created at first start from `config.json` (`teacher.username`, `teacher.initialPassword`); the password is required to be changed at first sign-in.

## 7. Architecture

```
Phone/PC ──HTTPS──> Caddy (<proxy-ct>, public hostname) ──/clasa1/*──> app01:8099 (container "clasa1")
                                                                    Express + better-sqlite3 + EJS
                                                                    DB: docker volume clasa1_data
```

- **Node 22 + Express**, server-rendered **EJS** templates, a single CSS file, ~one small JS file per screen (progressive enhancement: without JS, the normal POST forms still work). (The version actually used is Express 4, as in the plan; see `package.json`.)
- **better-sqlite3** (synchronous, WAL). Numbered migrations applied at startup, idempotent (today in `src/db.js`, keyed on `PRAGMA user_version`; there is no `migrations/` directory).
- **No build step, no bundler, no TS at runtime** — fewer things that break on a home server.
- Structure (as originally planned): `src/app.js`, `src/db.js`, `src/calc.js` (the pure calculation function), `src/auth.js`, `src/routes/`, `views/`, `public/{app.css,*.js}`, `test/`. The route files in the current code are `src/routes/{help,today,children,invoices,parent,payments,auth}.js`.
- Sub-path: all links and assets **relative** (`./`, `../`) and `<base href="/clasa1/">`; `BASE_PATH` from env, default `/clasa1`. No absolute URLs in the HTML.
- Config: `/app/config/config.json` (bind-mount), the rest in env (`SESSION_SECRET`, `BASE_PATH`, `TZ=Europe/Bucharest`).
- Backup: the SQLite file in the volume `clasa1_data`; the container writes a daily `sqlite3 .backup` into `clasa1_data/backups/` (kept 14 days) — plus the daily PBS backup of VM <vm-id>.

## 8. Testing

- **Unit (mandatory, TDD)**: `calc.js` — days off, absent with order, zero portions, rounding, empty month; and `balance = total − payments`, including negative corrections.
- **Integration**: with `node:test` + `supertest` on a temporary SQLite database — login, CSRF, parent approval, isolation (parent A cannot read child B), idempotent month closing, payments.
- **Manual on a real phone** (Andrei/the teacher): a whole timed day of attendance, a test on slow 3G.
- Acceptance criteria: attendance for 25 children in ≤ 60 s; no action that needs more than 2 taps; the "Azi" page under 200 KB total, without external libraries.

## 9. Implementation & operation

1. A new repo `/root/clasa1` (private on GitHub), deployed as a **Dockhand** stack on app01 (`clasa1`), an image built locally (a multi-stage Dockerfile, `node:22-alpine`, a non-root user).
2. A Caddy route in `homelab-stacks/public/caddy/Caddyfile`:
   `handle /clasa1/* { reverse_proxy <app01>:8099 }` + a redirect `/clasa1` → `/clasa1/`.
3. External check: `curl -I https://myflix.go.ro/clasa1/` → 200; parent and teacher login from a phone.
4. Documented in `claude-handoff/INFRASTRUCTURE.md` + a skill/handbook at the end.

## 10. Out of scope (YAGNI)

Email/SMS/WhatsApp notifications, online payments, a menu with variants, Excel export, a native app, multi-class, a catering role, an audited history beyond 24 months, a customizable theme.

## 11. The school calendar (added 2026-12-03)

- `src/calendar.js` holds the official intervals per school year (for Cluj, 2026-2027: autumn holiday 24 Oct – 1 Nov, winter 23 Dec – 10 Jan, mid-year 15–21 Feb, spring 24 Apr – 4 May, summer 19 Jun – 5 Sep, plus the legal holidays during school). Source: Ministry of Education Order no. 3.194/2026 and the county's page.
- The `days` table gains `description` and `source` (`'calendar'` = entered from the calendar, locked; `NULL`/`'manual'` = the teacher's note).
- Resolving "is there a program?" is centralized in `defaultSchoolFor(db, date)` (`src/data.js`): the teacher's note → calendar → weekend → Monday–Friday. This way no holiday day without a row in the database is billed.
- `applyCalendar(db)` (`src/data.js`) runs at startup: it adds the missing days off, refreshes the descriptions, and **never** overwrites a day noted manually (it reports them in the log).
- The API refuses noting on a locked day (409); "Am ținut program azi" unlocks it (`source='manual'`, `school=1`).

## 12. Risks & mitigations

| Risk | Mitigation |
|---|---|
| The teacher gets a day wrong in a hurry | every day is editable retroactively until the month is closed; the day's counter is always visible |
| A parent claims another child | manual approval by the teacher |
| A phone with bad internet in the room | optimistic saving + retry; without JS, the form works with a single POST |
| Rates changed mid-month | the rates are applied when the invoice is generated, for the whole month; if they change, the month is reopened |
| Loss of the database | WAL + daily `.backup` + daily PBS on app01 |
| A wrong sub-path in Caddy | relative links + `<base href>`; an external `curl` test before announcing |
