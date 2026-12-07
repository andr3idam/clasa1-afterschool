# After School 1C Albinuțe — attendance, meals, payments

A web app for one afterschool class. The teacher records attendance and meals every day from her phone; the app computes each child's amount automatically (days × rate + English lessons + portions × price), and parents see their child and the payments.

> The complete guide for whoever continues the work (business rules, production, pitfalls, what is next) is in **[AGENTS.md](AGENTS.md)**.

**Language note.** The code, database schema, config keys and docs are in English. The user interface text, URL paths (`/azi`, `/luna`, `/facturi`, `/plati`, `/copii`, `/parinte`, `/clasa`, `/inregistrare`, `/ajutor`, `/setari`, ...), CSS classes, HTML ids, `data-*` attributes, cookie names (`c1sid`, `c1tema`), environment variables, public file names, view file names and the teacher's username `invatatoare` intentionally stay **Romanian** (the users are Romanian; changing them would break bookmarks, cookies and the UI). Romanian screen and button names are quoted exactly as they appear in the app.

## What it does

- **Azi** (Today): one row per child, big Prezent/Absent and Masă buttons. By default everyone is present, without a meal — you only tap the exception. Bottom bar: Toți prezenți / Toți absenți / Masă toți / Fără masă / Zi liberă. Instant saving, resilient to a weak network (queue on the phone, "Salvat ✓" indicator, a warning when leaving with something unsaved).
- **Luna** (Month): a calendar; every day can be edited retroactively until the month is closed; days off are not billed.
- **Facturi** (Invoices): Afterschool · Engleză · **Învățătoare** (to be collected by the teacher) · Masă · Total. "Închide luna" freezes the amounts (with a confirmation if the month is not over), "Redeschide luna" also works with payments, "Resetează luna" deletes everything in the chosen month (with a written confirmation and a backup copy). Printable A4 report.
- **Plăți** (Payments): a card per child with its state (De încasat / Parțial / ✓ Achitat) and the **Achitat** button (cash to the teacher). The meal is shown for information only — it is paid to the collector parent.
- **WhatsApp summary**: a button on Plăți (and on the class report, for the collector) prepares the month's text — the balances per child, split across the two pockets — and hands it to the phone's share sheet or copies it. Nothing is sent from the app.
- **Parent**: sees only their own child — days, portions, English, the month's total, history. The collector additionally sees the class report and records the meal payments.
- **Copii & conturi** (Children & accounts): the teacher adds children, approves account requests, creates accounts, resets passwords, designates the collector.
- **Parent registration**: first the class code, only then the list of children (names are not visible without the code); the account waits for approval.
- **Themes**: "Albinuțe" (honey, default) and "Clasic" (grey/blue), a switch in every page footer; light/dark mode follows the phone.

## Money rules

- Two destinations, tracked separately:
  - **Teacher** (`Învățătoare`) = afterschool (days × rate) + English (20 lei / lesson, on Wednesdays, for every present child) — **one payment, cash**;
  - **Meal** (`Masă`) = portions × price — paid to the caterer, **by transfer to the collector parent**.
- The server enforces who records what: the teacher only cash on her part, the collector only transfer on the meal. Each part refuses amounts above its own balance.
- **You can collect during the month too** (the current month's invoice is provisional); the payments stay when the month is closed.
- **Corrections**: a negative line with a mandatory reason, never editing the history.
- Invoices are made only between `firstMonth` (config) and the current month.

## School calendar

The days without classes (Cluj, 2026-2027: holidays + public holidays) are in `src/calendar.js`. At startup they become **free, unbilled and locked** days; they are unlocked with "Am ținut program azi". The import never overwrites a day recorded manually.

## Running locally

```bash
cp config/config.example.json config/config.json   # rates, class code, teacher account
npm install
SESSION_SECRET=dev BASE_PATH='' PORT=8099 DB_PATH=./data/clasa1.db npm start
npm test                                            # 200 tests, node:test
```

The teacher account is created once, at first start, from `config.json`; the app asks for a password change at first sign-in.

## Configuration (`config/config.json`, not committed to git)

| Key | Meaning |
|---|---|
| `classroomName` | shown in reports |
| `classroomCode` | the code given to parents at registration (min. 4 characters) |
| `afterschoolDayRate` | lei per present day |
| `mealPriceDay` | lei per portion |
| `englishLessonPrice` / `englishDay` | lei per lesson (default 20; 0 = no English) / the weekday (0 = Sunday ... 3 = Wednesday) |
| `firstMonth` | first month with invoices, `YYYY-MM` (default `2026-09`) |
| `sessionDays` | how long a user stays logged in without coming back, in days (default `30`, for both roles; counted from the last use) |
| `teacher.username` / `teacher.initialPassword` | the admin account, created at first start (default username `invatatoare`) |

The old Romanian keys are still accepted, so an existing `config.json` keeps working (the new key wins when both are present): `numeClasa`, `codClasa`, `tarifAfterschoolZi`, `pretMasaZi`, `pretEnglezaLectie`, `ziEngleza`, `primaLuna`, `zileSesiune`, `invatatoare.utilizator` / `invatatoare.parolaInitiala` / `invatatoare.email`. The mapping is in `src/config.js`.

Environment variables: `PORT`, `BASE_PATH` (e.g. `/clasa1`), `DB_PATH`, `CONFIG_PATH`, `SESSION_SECRET`, `TZ`.

**`SESSION_SECRET` is mandatory**: the app does not start without it, it rejects the default value that used to be in the code, and with `NODE_ENV=production` it requires at least 32 characters (`openssl rand -hex 32`). It signs the session cookie — with a known secret, anyone can forge a teacher session.

## Data & backup

SQLite in `data/clasa1.db` (WAL). At startup and daily a copy is made in `data/backups/` (14 days); resetting a month first writes a JSON copy of the deleted data (`reset-<month>-<ts>.json`, with the new English column names). The database is also part of the VM's daily backup (PBS → offsite).

**Schema v9.** Tables are `children`, `users`, `days`, `attendance`, `months`, `invoices`, `payments`, with English column names and English stored values (`users.role` = `teacher` / `parent`, `users.state` = `active` / `pending` / `disabled`, `payments.category` = `teacher` / `meal`). A database created before v9 (Romanian names) is migrated automatically when opened:

- the old migrations (v2..v8) run first, on the legacy Romanian names;
- then one transaction renames the tables, columns, indexes and stored values to the v9 names (idempotent: each step is skipped when already done; it rolls back if the foreign-key check changes);
- for a file database, a copy made before the rename is written to `<dbdir>/backups/pre-v9-<ts>.db` (`<dbdir>` = the directory of the database file, e.g. `data/`), so production can be rolled back;
- stale-DEFAULT note: `ALTER` cannot change column DEFAULTs, so a migrated database keeps the old `'parinte'` / `'activ'` / `'invatatoare'` defaults on `users.role`, `users.state` and `payments.category`. The app always passes these values explicitly, so the stale defaults are never used.

## Structure

```
src/app.js        Express factory (session, CSRF, themes, static version, routes)
src/calc.js       pure money functions (including English)
src/data.js       queries, month calculation, close/reopen/reset
src/summary.js    the WhatsApp summary text
src/auth.js       bcrypt, versioned session token, CSRF, rate-limit
src/calendar.js   the school calendar
src/routes/       help, today, children, invoices, parent, payments, auth
views/            server-rendered EJS (no build step; file names stay Romanian)
public/           CSS (two themes), small JS without libraries, offline queue, icons
scripts/          container operations: add-admin, add-children, add-previous-month,
                  clear-attendance, redo-day, reset-password, status, delete-payments,
                  check-bulk.sh, check-calendar.sh, check-separate.sh
test/             node:test
```
