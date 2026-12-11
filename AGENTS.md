# Clasa 1 — afterschool (attendance, meals, money) — guide for whoever continues the work

A web app for **one afterschool class**. The teacher records attendance and meal orders every day from her
phone; at the end of the month each child's amount is computed automatically
(days × afterschool rate + portions × meal price); parents see their child and the payments, and a collector
parent gathers the catering money.

If you arrived here without context, read in this order — `docs/initial-requirements.md` (what was asked),
`docs/superpowers/specs/2026-12-03-clasa1-afterschool-design.md` (how it is designed),
`docs/superpowers/plans/2026-12-03-clasa1-implementation.md` (how it was built), `README.md` (how to run it),
then the "Pitfalls" and "To do" sections below.

> **Status (2026-12-03): in testing, not in real use.** All the months, invoices and payments in the
> production database are test data. Before launch: Facturi → "Resetează luna" on every month used for tests
> (see "To do"). The GitHub repo is the source of truth; production is always the last commit on `main`.

## Language conventions (read this first)

The **code, database schema, config keys, scripts and docs are in English.** The following **intentionally stay
Romanian** — do not "translate" them, they are user-facing or deployed identifiers:

- all UI text (button labels, screen names, messages), quoted in this file exactly as in the app
  ("Închide luna", "Achitat", "Am ținut program azi", ...);
- URL paths: `/azi`, `/luna`, `/facturi`, `/plati`, `/copii`, `/parinte`, `/clasa`, `/inregistrare`, `/ajutor`,
  `/setari`, `/schimba-parola`, `/tema/<nume>`, and the API paths (`/api/azi`, `/api/plata`,
  `/api/inchide-luna`, `/api/reseteaza-luna`, `/api/utilizator/...`, ...);
- CSS classes, HTML ids, `data-*` attributes (`data-factura`, `data-rest`, `data-plata`, `data-corectie`, ...),
  the `html[data-tema="clasic"]` attribute, theme names `albinute` / `clasic`;
- cookie names (`c1sid`, `c1tema`) and the `localStorage` key `c1-coada`;
- environment variables (`SESSION_SECRET`, `BASE_PATH`, `DB_PATH`, `CONFIG_PATH`, ...);
- public file names (`public/coada.js`, `public/azi.js`, ...) and view file names (`views/azi.ejs`,
  `views/facturi.ejs`, `views/plati.ejs`, `views/copii.ejs`, ...);
- the teacher's username `invatatoare` and the error codes some API answers use (`zile-ramase`,
  `schimba-parola`).

Everything else (JS identifiers, request body fields such as `present`, `meal_order`, `confirmation`,
`confirmRemainingDays`, DB tables/columns/stored values, config keys, script names) is English.

## What it does, by screen

| Screen | Who | What it does |
|---|---|---|
| `/azi` | the teacher | one row per child, big Prezent/Absent + Masă buttons; by default everyone present, without a meal (only the exception is recorded); bottom bar (one row, short labels, full names in `aria-label`): **Toți** / **Nimeni** / **🍽 Cu masă** / **Fără masă**; „marchează liberă" is a small dotted link under the date (asks for confirmation, marks are kept — the banner's „Am ținut program azi" brings the day back); saving through an offline queue + "Salvat ✓" indicator; on a holiday day only "Am ținut program azi" |
| `/luna` | the teacher | the month's calendar, correctable retroactively until the month is closed. Each marked day shows **present children · portions** (`12·7`); a child with no row counts as present |
| `/facturi` | the teacher | columns Afterschool · Engleză · **Învățătoare** · Masă · Total (grey); "Închide luna" (with a confirmation if there are still school days left), "Redeschide luna" (also with payments), "Resetează luna" (red zone, written confirmation); A4 report |
| `/plati` | the teacher | a card per child: state (De încasat / Parțial / ✓ Achitat), the **Învățătoare** row with the "Achitat" button (cash), the **Masă** row informational (goes to the collector); filter "De încasat / Toți"; "Corectează" in the history; "Trimite rezumatul pe WhatsApp" (text with the balances, to the share sheet / clipboard) |
| `/copii` | the teacher | adds children, approves account requests (on top, highlighted), creates accounts, resets passwords, designates the collector, **deactivates / reactivates / deletes** parent accounts and **children** (deleting a child takes its attendance, invoices, payments and linked accounts; with payments in the history it asks for the child's name to be typed) |
| `/setari` | the teacher | the rates (display only) + the school calendar with each day's state |
| `/ajutor` | any logged-in account | "Cum se folosește" — short steps per screen; the link is **only** in the menu under the name, above "Ieși din cont" |
| `/parinte` | the parent | sees **only** their child: days, portions, English, the month's total, daily history |
| `/clasa` | the collector parent | the whole class report + "Achitat" (transfer) on the meal + the same WhatsApp summary |
| `/inregistrare` | anyone | step 1 the class code; step 2 (only with the right code) the child + the account → waits for approval |

Login is by **username** (not email). A parent can register on their own at `/inregistrare` with the class
code, and the teacher approves the account. The teacher can create accounts directly.

## Business rules (important, do not "improve" them without asking)

- **Two separate pockets**: afterschool = days × rate → given to the teacher, cash; meal = portions × price →
  paid to the caterer, **by transfer to the collector parent**. The server enforces it: the teacher can only
  record `cash` on category `teacher`, the collector only `transfer` on category `meal`
  (`src/routes/payments.js`). Do not put back a "cash meal" button.
- **Default = present, without a meal.** A missing row in `attendance` means "the default value", not "unknown".
- **A calendar day off = unbilled and locked**; it is unlocked explicitly from `/azi` ("Am ținut program azi").
  The calendar import never overwrites a day recorded manually.
- **Closing the current month before its end asks for confirmation**: the API answers 409 `zile-ramase` (with
  the number of remaining school days, `remainingDays`) until it receives `confirmRemainingDays=1`; the dialog
  shows the number first.
- **The current month's invoice is provisional** (`invoices.provisional = 1`), recalculated every time the
  screen is opened, so that money can be collected during the month; "Închide luna" freezes it
  (`provisional = 0`) and **keeps the payments already recorded**.
- **Parent registration has two steps**: first the class code, only after a correct code does the list of
  children appear. Children's names appear in no response without the correct code; 10 wrong codes / 15 min /
  IP → 429.
- **Month reset** (Facturi → "Resetează luna", `POST /api/reseteaza-luna`, confirmation = the month typed
  `YYYY-MM`, sent as `confirmation`): deletes the payments, invoices, closing, attendance and day notes of that
  month; keeps the calendar days (`source='calendar'`), children, accounts and the other months. It first writes
  `data/backups/reset-<month>-<ts>.json` (keys `month`, `reset_at`, `reset_by`, `payments`, `invoices`, `months`,
  `attendance`, `days`; rows use the new English column names, see `resetMonth` in `src/data.js`).
- **Corrections** do not edit the history: a **negative** line with a mandatory reason is added, at most as much
  as was collected in that pocket, each role only on its own pocket.
- The rates live in configuration, not in the UI: `afterschoolDayRate`, `mealPriceDay`, `englishLessonPrice` (20),
  `englishDay` (3). The old Romanian key names (`tarifAfterschoolZi`, `pretMasaZi`, `pretEnglezaLectie`,
  `ziEngleza`, `numeClasa`, `codClasa`, `primaLuna`, `zileSesiune`, `invatatoare.utilizator` /
  `parolaInitiala` / `email`) are still accepted by `src/config.js`; the new key wins when both exist.
- **The session lasts 30 days**, `sessionDays` in config, for both roles — a decision taken by the user:
  "we do not want them to log in too often". It is **sliding**: counted from the last use, and the cookie is
  rewritten at most once an hour (the expiry is rounded to the hour, so that two parallel requests do not trample
  each other's token — see `test/sliding-session.test.js`). Otherwise you would be logged out 30 days after
  login even if you came in every day. Safety rests on `session_version`: resetting the password and deactivating
  an account kill all its sessions instantly, whatever the duration.
- **English**: one lesson on day `englishDay` (Wednesday) for **every child present on a school day**; no separate
  enrollment. It is added to **afterschool** (cash to the teacher, the same pocket). A free Wednesday or an absent
  child = nothing. The invoice keeps `english_lessons` + `total_english` (already included in
  `total_afterschool`). `englishLessonPrice: 0` turns English off. Facturi and the printed report (the teacher's
  screens): Afterschool · Engleză · **Învățătoare** (= the two together, one cash payment) · Masă. The grand total
  (with the meal) stays, but discreet (grey, "pentru părinți") — not all the money reaches the teacher.
- **Invoices only between `firstMonth` (config, default `2026-09`) and the current month.** Screens on other
  months only display; they do not create provisional invoices, cannot be closed, take no payments (an already
  closed month stays payable).
- **A temporary password blocks everything** until `/schimba-parola` (GET → redirect, API → 403
  `schimba-parola`).
- **Revocable sessions**: cookie `id.session_version.exp.sig`; `users.session_version` grows when the password is
  changed/reset and on deactivation. Old cookies `id.exp.sig` are read as version 0 (nobody is logged out at
  deploy).
- **Failed CSRF**: `/api/*` → JSON 403; a form without a session → `/login`; a form on a stale page → HTML
  "Reîncarcă".

## Interface ("Albinuțe" theme)

- **The logged-in user = a single button**, top right (`.nav .iesire button.cine` in `views/partial/nav.ejs`): it
  shows only the name, with a small arrow. On tap the **native popover** `#meniu-user` opens under it (not a
  dialog, not a question in the middle of the screen), with "Ieși din cont" and "Cum se folosește". It is plain
  markup (`popovertarget` + `popover`), so light dismiss, Escape and the focus order come from the platform;
  `public/app.js` no longer builds or positions it. Anchor positioning (`anchor-name: --cine` on the button,
  `position-anchor` on the menu) pins it under the button; engines without it get the UA's centered popover.
  The trigger is `type="button"` because `popovertarget` on a submit button still submits the form (verified);
  the no-JS logout is a `<noscript>` submit button in the same form. What is written there
  (`res.locals.userLabel`): for the **teacher, the username** ("invatatoare"), not the role; for parents, the
  first word of the name ("Popescu"), not "popescu".
  Below 460px the tabs squeeze, below 360px the little bee hides — the rules sit at the **end** of `app.css`,
  otherwise the ones in the theme block beat them.
- **CSS pitfall**: `dialog.dialog-suma label { display: block }` beats the `hidden` attribute (author style beats
  browser style). That is why `dialog.dialog-suma [hidden] { display: none !important }` exists — without it
  the written-confirmation field showed up in every dialog, even when it was not needed.
- Colours in `public/app.css` (`:root`): honey `--miere` on the main buttons (dark text on it, not white), amber
  `--accent` for links, green = present, red = absent, **blue `--masa` = has a meal** (so it is not confused
  with the honey). Honeycomb background (`--fagure`, inline SVG). Dark mode is `color-scheme: light dark` on
  `:root` (so native inputs, scrollbars and the dialog backdrop follow the system) with the palette written as
  `light-dark(light, dark)`; the plain light values stay above as a fallback for engines without `light-dark()`.
  There is one `prefers-color-scheme` block left, only for `.marca-titlu` (a gradient, not a colour).
- **Cross-document view transitions**: `@view-transition { navigation: auto }` cross-fades between Azi / Luna /
  Facturi / Plăți; `.nav a.activ` carries `view-transition-name: tab-activ` so the active pill morphs. Disabled
  under `prefers-reduced-motion`.
- The brand is **text**, not an image: "After School" + hexagon "1C" + "Albinuțe" (`views/partial/marca.ejs`,
  `BRAND` in `src/app.js`) with the bee `public/bee.svg`. The icons (`icon-*.png`, `favicon.png`) are the bee on
  honey. The class's image logo was removed: it looked pixelated and had a white halo on a dark background.
- **CSS/JS are versioned in the URL** (`app.css?v=<hash>`, `staticVersion()` in `src/app.js`): without it, a phone
  showed new HTML with the old style from cache (blue buttons). Every new static file included in pages must get
  `?v=`. Because of that, `src/app.js` serves `.css`/`.js` with `immutable, max-age=1y` and everything else with
  an hour — **except `sw.js`, which is `no-cache`** so a deploy is not stuck behind an old worker.
- **CSP is nonce-based** (`src/app.js`, one nonce per request in `res.locals.cspNonce`): `script-src 'self'
  'nonce-…'`. The five views with an inline `<script>` (facturi, copii, plati, clasa, inregistrare, print) must
  carry `nonce="<%= cspNonce %>"`; a new inline script without it is silently blocked. `style-src` allows
  `'unsafe-inline'` because of inline `style="…"` attributes, `base-uri 'none'`, `object-src 'none'`.
- **Service worker** (`public/sw.js`, registered from the end of `public/app.js`, only in a secure context):
  cache-first for CSS/JS/icons — keyed on the **full URL including `?v=`**, so a new deploy is a cache miss, not a
  stale file — network-only for pages (they are per-user; never cache HTML) with a synthetic "Fără conexiune"
  page when the network is gone. It also relays Background Sync (`tag: c1-coada`) to open pages with
  `postMessage({type:'c1-flush'})`, which `azi.js` turns into `queue.retry()`. The queue is still localStorage,
  which the worker cannot read: **with no open tab, a sync flushes nothing** (moving the queue to IndexedDB is
  the fix, not done).
- **Two themes**: `albinute` (default) and `clasic` (grey/blue, the one from before). A switch in every page
  footer → `GET /tema/<name>?inapoi=<path>` sets the `c1tema` cookie (1 year) and returns only inside the app. The
  classic theme is an `html[data-tema="clasic"]` block at the end of `app.css`, which overrides the variables.
- **The card on Plăți** (the teacher): a coloured bar on the edge + a state pill (`stare-datorie` "De încasat" /
  `stare-partial` "Parțial" / `stare-achitat` "✓ Achitat"); below it, grid rows aligned across all cards
  (`.pr`: label + detail | amount | 104px action): **Învățătoare** (afterschool + English, balance or total,
  "Achitat") and **Masă** (grey, "la colector", ✓ or …); the history in `<details>` "Încasări (n)". The payment JS
  depends on `.plata[data-factura]`, `.buzunar[data-rest]` (= the `.pr-inv` row), `[data-plata]`,
  `[data-corectie]` — keep them.
- **Azi saves through a queue** (`public/coada.js`, tested in `test/queue.test.js`): every tap is sent
  immediately; without network it stays in `localStorage` (`c1-coada`, max 12 h, only the last value per
  child/day/field) and is resent on `online`, when returning to the app and every 8 s. Indicator in the bottom bar
  ("Salvat ✓" / "Nesalvat (n)"); leaving with unsaved changes asks for confirmation (own dialog on links +
  `beforeunload`). Server errors (closed month, locked day) are not retried: they are undone visually with a red
  banner.
- **The bottom bar on Azi** is a single row of 5 compact buttons (a two-line label, the full name in
  `aria-label`): Toți prezenți / Toți absenți / 🍽 Masă toți / Fără masă / Zi liberă. Bulk actions go through
  `applyBulk()` (`src/routes/today.js`): exactly one of `present` or `meal_order`; "Masă toți" sets the meal
  **only for present children**; attendance does not change on the meal and vice versa. The buttons do not ask
  for confirmation (like "Toți absenți").
- The day's menu was removed from Azi (and `/api/meniu`); the `days.menu` column stays in the schema, unused.
- "Masă" on Azi also changes its text (`🍽 Masă` / `Fără masă`), not only the colour.
- Plăți / the class report: filter "De încasat / Toți" (JS in `app.js`, without JS everyone is shown). On the
  class report (the collector) the pocket she does not collect is still shown compactly (`.buzunar.info`) — it did
  not get the redesign of the card on Plăți (see "To do").
- The payment button is called **"Achitat"** on both screens; the dialog comes with the remaining amount
  prefilled (one tap = full payment), and can be changed for a partial payment.
- **Pitfall**: small buttons have the class `mic` (`btn mic`), like small texts — a selector such as
  `.mic + .mic` hides the buttons too (the collector's transfer button disappeared that way). Target `span.mic`.

## Where it runs (production)

- Public URL: **`https://albinute.labflix.cfd/`** — its own hostname since 2026-12-07, `BASE_PATH=""`
  (own cookie, not shared with `myflix.go.ro`). `albinute.labflix.cfd` is a CNAME to `myflix.go.ro`, so it
  follows Digi's dynamic IP. The old path `myflix.go.ro/clasa1/*` answers **301** to the same path here.
- Container `clasa1` on **app01 (`<admin-user>@<app01>`)**, internal port `8099`.
- Source on the server: `/opt/clasa1/app`; config: `/opt/clasa1/config/config.json` (bind, read-only);
  data: the Docker volume `clasa1_clasa1_data` → `/app/data/clasa1.db` (+ WAL, + `data/backups/`).
- Variables in the container: `BASE_PATH=""` (root of the hostname; `server.js` uses `??`, so an empty value
  must not fall back to `/clasa1`), `DB_PATH=/app/data/clasa1.db`,
  `CONFIG_PATH=/app/config/config.json`, `SESSION_SECRET` (in `.env`, **never in git**), `TZ=Europe/Bucharest`,
  `PORT=8099`.
- The compose file lives in the volume `dockhand_data`, at `/app/data/stacks/clasa1/compose.yaml`
  (a stack managed with Dockhand; see the skill `dockhand-stacks` and
  `homelab-stacks/app01/stacks/clasa1/README.md`).
- The Caddy route: a site block `albinute.labflix.cfd` → `app01:8099` (no prefix, no strip) in
  `<caddy-dir>/Caddyfile`; the `/clasa1` handles are now only a redirect.

### How to publish a change

`main` is protected by a repository ruleset: **a direct `git push` is refused** ("changes must be made through
a pull request"). Push a branch, open a PR, and let the CI gate (`check` + `docker`, see the CI/CD plan) run
before merging — that gate is what stands between a commit and production.

```bash
cd ~/clasa1
npm test                                   # the whole suite, not only the new test
git push && gh pr merge && git pull        # CI builds ghcr.io/andr3idam/clasa1:<sha> on main
SHA=$(git rev-parse HEAD)
docker manifest inspect ghcr.io/andr3idam/clasa1:$SHA >/dev/null && echo ready   # colon form; CI is done when it is
ssh <admin-user>@<app01> 'sudo install -D -m 755 /dev/stdin /opt/clasa1/bin/clasa1-deploy' < deploy/bin/clasa1-deploy
ssh <admin-user>@<app01> 'sudo install -D -m 600 /dev/stdin /opt/clasa1/deploy.env' < deploy/deploy.env.example
ssh <admin-user>@<app01> "sudo /opt/clasa1/bin/clasa1-deploy deploy $SHA"
ssh <admin-user>@<app01> 'sudo /opt/clasa1/bin/clasa1-deploy status'   # current + previous + health
```

**`jq` is a hard dependency of `clasa1-deploy`** (`provenance_ok` parses the GitHub API with it) — it
was missing on a fresh app01, and its absence surfaces as a misleading "not on main". Check `command -v
jq` on the host before the first deploy (`apt install jq`). `clasa1-deploy status` right after the first
deploy is also the proof the install worked; if `state/previous_sha` is empty, seed it with the tag-safe
sentinel `unknown` (`printf 'unknown\n' > /opt/clasa1/state/previous_sha`) so a manual `rollback` does
not exit 7 and the next `deploy` does not build an invalid `pre-…` tag. Rollback is
`clasa1-deploy rollback` (retags `clasa1:previous` onto `clasa1:2`; a schema-migration step additionally
restores the pre-deploy DB copy).

After publishing, check: `curl -s https://albinute.labflix.cfd/healthz` → `{"ok":true,"app":"clasa1"}`.

**The first deploy of the English-named code migrates the production database to schema v9** (see "Schema (v9)"
below). The migration writes `data/backups/pre-v9-<ts>.db` first; keep the previous image tag
(`clasa1:pre-<commit>`) and that copy until you are sure, because the old (Romanian) code cannot read a v9 database.

## Accounts

- The teacher: username `invatatoare`, role `teacher` (admin). **The password is nowhere in clear text** — if
  it is lost, reset it in the container:
  `docker exec -w /app -e NODE_PATH=/app/node_modules -e UTILIZATOR=invatatoare clasa1 node /tmp/reset-password.js`
  (the script is `scripts/reset-password.js`, it must be copied into the container; it prints a temporary
  password, and the app asks for it to be changed at first sign-in).
- Administrators: any account with role `teacher` has full rights (e.g. `andrei`). It is created with
  `scripts/add-admin.js` (in the container, `-e UTILIZATOR=andrei -e NUME=Andrei`); it gets a temporary password.
- Parents: one account per family, on the child's **family name** (`popescu`, `ionescu`, ...). Accounts are
  created from `/copii` (or by self-registration with the class code + approval).
- The collector parent: a single account with `users.collector = 1`, designated from `/copii`.
- The class code for self-registration is in `config.json` (`classroomCode`).

### Scripts (`scripts/`)

Container operations; copy the script into the container (or pipe it to `node -`) and run it with `NODE_PATH`
and `-w /app`. They read these environment variables (their messages are English; the variable names stay Romanian on purpose, like the other env vars):

| Script | Purpose | Variables / flags |
|---|---|---|
| `add-admin.js` | creates an admin account (role `teacher`), idempotent, temporary password | `UTILIZATOR`, `NUME` |
| `add-children.js` | adds children without duplicates (case-insensitive) | `NUME` (comma-separated) or `NUME_JSON` (JSON array) |
| `add-previous-month.js` | enters a past month's attendance (first N school days present, the rest absent, no meal) | `LUNA` (`YYYY-MM`), `PREZENTE` (JSON `[{"name":"Popescu","days":1}]`; the old `nume`/`zile` keys are accepted) |
| `clear-attendance.js` | deletes all attendance + day menus, after a `.db` backup | `RAD`, `DB`, `CONFIG`, `DIR_COPII` |
| `redo-day.js` | turns a calendar day off again and deletes its attendance | `DATA` (`YYYY-MM-DD`) |
| `reset-password.js` | resets an account's password (temporary) | `UTILIZATOR`, optional `PAROLA` |
| `set-all-passwords.js` | sets the **same** password on every account, signs out the old sessions, backup first; **run with the container stopped** (else the WAL unlink trap) | `PAROLA` (required), optional `SCHIMBA_LA_PRIMA=1` |
| `status.js` | read-only status report | optional `LUNA` for one month's details |
| `delete-payments.js` | deletes test payments (dry run by default) | flags `--da` (really delete), `--pana-la <id>` (only ids <= id) |
| `check-bulk.sh`, `check-calendar.sh`, `check-separate.sh` | checks on a copy of the production DB (see below) | — |

All of them also read `DB_PATH` (default `/app/data/clasa1.db`); `status.js` also `CONFIG_PATH`.

## Architecture

Node 22 + Express + better-sqlite3 + EJS, **server rendering, no build step and no frontend libraries**
(only `public/app.css` and `public/app.js`). A stateless HMAC-signed session (cookie `httpOnly`, `Secure`,
`SameSite=Lax`, named `c1sid`), CSRF on all POSTs, bcrypt cost 12, rate-limit on login and on the registration
code.

```
src/app.js      Express factory: session, CSRF, route mounting, teacher seed (seedTeacher)
src/server.js   startup, daily backup, calendar applied at start
src/db.js       SQLite schema + idempotent migrations (user_version 9)
src/data.js     queries, month calculation (open/provisional/closed), close/reopen/reset
src/calc.js     pure money functions (tested separately)
src/summary.js  the WhatsApp summary text (summaryText)
src/calendar.js the Cluj 2026-2027 school calendar (holidays + legal days off)
src/helpers.js  formatting, `truthy()` (boolean parser for forms)
src/auth.js     bcrypt, session token, CSRF, rate-limit
src/routes/     help, today, children, invoices, parent, payments, auth
views/          EJS (screen logic; buttons ≥48px, no-JS fallback through a normal POST; file names stay Romanian)
public/app.js   own dialogs: askAmount, askCorrection, askConfirmation (with the `write` option), showResult; the filter on Plăți
public/coada.js the offline save queue of the Azi screen (also works in Node, for tests)
public/azi.js   the Azi screen: optimistic taps, save indicator, warning on leaving
test/           node:test (200 tests; `security.test.js` = the repairs of 2026-12-03)
scripts/        container operations: add-admin, reset-password, add-children, add-previous-month, redo-day,
                clear-attendance, status, delete-payments, checks
```

Routes by file: `auth.js` (`/`, `/healthz`, `/login`, `/logout`, `/schimba-parola`, `/inregistrare`),
`today.js` (`/azi`, `/luna`, `/api/azi`, `/api/azi/bulk`, `/api/zi`, plus the no-JS forms `/azi/toggle`,
`/azi/bulk`, `/azi/zi`), `invoices.js` (`/facturi`, `/facturi/print`, `/api/inchide-luna`,
`/api/redeschide-luna`, `/api/reseteaza-luna`, `/api/stare-luna`, `/api/zile-nenotate`, `/api/luna-inchisa`),
`payments.js` (`/plati`, `/api/rezumat`, `/api/plata`), `children.js` (`/copii`, `/setari`, `/api/copil...`,
`/api/utilizator/...`), `parent.js` (`/parinte`, `/clasa`, `/clasa/print`), `help.js` (`/ajutor`).

### Schema (v9)

English names for tables, columns and stored values (the URLs and the UI stay Romanian):

`children(id, name, active, created_at)` · `users(id, username, password_hash, name, role, child_id, collector,
state, temporary_password, session_version, created_at)` · `days(date PK, school, menu, description, source,
recorded_by, recorded_at)` · `attendance(child_id, date, present, meal_order)` · `months(month PK, closed,
closed_at, closed_by)` · `invoices(id, month, child_id, days_present, portions, total_afterschool, total_food,
total, generated_at, provisional, english_lessons, total_english)` (`total_afterschool` includes English) ·
`payments(id, invoice_id, amount, method, category, reason, marked_by, marked_by_name, marked_at)`

Stored values: `users.role` = `teacher` | `parent`; `users.state` = `active` | `pending` | `disabled`;
`payments.category` = `teacher` (afterschool + English) | `meal`; `payments.method` = `cash` | `transfer`;
`days.source` = `'calendar'` | `'manual'` | `NULL`.

Migrations (in `src/db.js`, idempotent, on every open): v2 `email`→`nume_utilizator` (now `username`),
v3 `payments.category`, v4 `days.description`+`days.source`, v5 `invoices.provisional`, v6
`users.session_version`, v7 `invoices.english_lessons`+`total_english`, v8 `payments.marked_by_name` (the
author's name stays written on the payment, so that deleting an account does not leave the history without its
"who"). Versions v2..v8 are written against the **legacy Romanian names** (`LEGACY_SCHEMA`, `migrateLegacy`).

**v9 migration (Romanian → English names)**, `renameToEnglish` in `src/db.js`:

- It renames the tables (`copii`→`children`, `utilizatori`→`users`, `zile`→`days`, `prezenta`→`attendance`,
  `luni`→`months`, `facturi`→`invoices`, `plati`→`payments`), the columns (for example `utilizatori.rol`→
  `users.role`, `colector`→`collector`, `stare`→`state`, `sesiune_ver`→`session_version`, `prezenta.comanda`→
  `attendance.meal_order`, `facturi.provizoriu`→`invoices.provisional`, `plati.factura_id`→`payments.invoice_id`,
  `plati.categorie`→`payments.category`; the full list is `COLUMN_RENAMES`), the indexes (`idx_users_child`,
  `idx_attendance_date`, `idx_invoices_month`, `idx_payments_invoice`) and the stored values (`invatatoare`→
  `teacher`, `parinte`→`parent`, `activ`→`active`, `in_asteptare`→`pending`, `dezactivat`→`disabled`,
  `plati.categorie` `invatatoare`→`teacher` and `masa`→`meal`; `VALUE_RENAMES`).
- **The old migrations run first, on the legacy names**: when any legacy table exists, `openDb` completes the
  legacy schema (`LEGACY_SCHEMA`), runs `migrateLegacy` (→ v8) and then `renameToEnglish` (→ v9). A fresh
  database is created straight from `SCHEMA` (v9).
- **Idempotent**: every rename is skipped when already done (`hasTable` / `hasColumn` checks), so reopening a v9
  database does nothing.
- **Transactional**: the whole rename runs in one transaction and is rolled back if the foreign-key check result
  changes (`migration v9: foreign key check failed, rolled back`).
- **Backup**: for a file database (not `:memory:`), `backupBeforeRename` copies the file (after a WAL checkpoint)
  to `<dbdir>/backups/pre-v9-<ts>.db` before touching it, so production can be rolled back.
- **Stale-DEFAULT note**: `ALTER TABLE ... RENAME` cannot change column DEFAULTs, so a migrated database keeps
  the old defaults `'parinte'` / `'activ'` / `'invatatoare'` on `users.role`, `users.state` and
  `payments.category`. The app always passes these values explicitly (`'parent'`, `'active'`, `'teacher'`), so the
  stale defaults never get used — but never rely on a column DEFAULT in an `INSERT` there. Fresh databases have
  the right defaults (`'parent'`, `'active'`, `'teacher'`). The v8 fixture in `test/migration.test.js` is
  deliberately kept in Romanian.
- **Backup JSON files use the new column names**: the month-reset file (`reset-<month>-<ts>.json`, from
  `resetMonth` in `src/data.js`) and the trace written by `scripts/delete-payments.js`
  (`plati-sterse-<ts>.json` in `data/backups/`, `{when, payments}` with rows holding `invoice_id`, `amount`,
  `category`, `method`, `reason`, `marked_by`, `marked_at`). Old JSON files written before v9 have the Romanian names.

## Local run / tests / checks

```bash
npm install
cp config/config.example.json config/config.json     # rates, class code, teacher account
SESSION_SECRET=dev BASE_PATH='' PORT=8099 DB_PATH=./data/clasa1.db npm start
npm test                                             # 200 tests, node:test
```

`config/local.json` and `config/config.json` are in `.gitignore` — **do not commit them** (they contain the
class code and the teacher account). `config/config.example.json` uses the English keys (`classroomName`,
`classroomCode`, `afterschoolDayRate`, `mealPriceDay`, `firstMonth`, `englishLessonPrice`, `englishDay`,
`sessionDays`, `teacher.username`, `teacher.initialPassword`).

Checks on a copy of the production database (they do not touch production):
`scripts/check-separate.sh` (pockets + collector transfer), `scripts/check-calendar.sh` (days off),
`scripts/check-bulk.sh` (the "Toți absenți" button). All of them start a temporary container with a copy of the DB.

## Pitfalls we learned the hard way (do not repeat them)

1. **Do not rely on the `close` event of `<dialog>`.** In the Chromium used for verification (headless),
   `close()` called from code **does not emit** the `close` event at all: the dialog closes, the promise stays
   unresolved and the payment is not saved, with no error. All dialogs resolve from their own handlers
   (`finish()` called by the OK button, by "Anulează" and by `oncancel`). The test "no screen uses native
   dialogs" also checks that the served JS does not listen for `close`.
2. **No `prompt()`/`confirm()`/`alert()`** — white, unvalidated, impossible to copy from on a phone. Amounts and
   confirmations go through the dialogs in `public/app.js`; data handed on (the temporary password) appears in
   selectable `readonly` fields.
3. **The form sends strings**: `present='0'` is truthy in JS. Use `h.truthy()` on the server (it was a real bug
   with "Toți absenți").
4. **Amounts: accept `1.234,5`**, not only `1234.5` (`c1.amountFromText`), and visibly reject amounts above the
   balance (not only with a 400 in the console).
5. **A closed month is frozen**, but it can be reopened **also with payments**: invoices are not deleted
   (payments are tied to `invoice_id`), they become provisional again and are recalculated; closing again freezes
   them with the same ids. Test payments are deleted with `scripts/delete-payments.js` (JSON trace in
   `data/backups/`).
6. **A month without any records bills all the children** for all the school days (default = present). The
   `/facturi` screen warns how many days have no record before closing — read the warning.
7. **Remote deploy only as a member of `docker`** (`<admin-user>@<app01>`), the deployment's `compose.yaml` is
   not edited without reason (it differs from the one in the source by the retention annotations).
8. **Check the money flows in a real browser**, not only with HTTP tests: tests passed while the dialog closed
   without saving (see point 1).
9. **Run the whole suite before every deploy** (~50 s, mostly bcrypt): it caught breakage several times in a file
   other than the one changed (removing the menu broke the reset test; the mandatory temporary password broke 17
   old tests; English changed the amounts in 8 tests).
10. **Test data**: the fixed clock is Thursday 3 Dec 2026; **1 December is a legal day off** (not billed) and
    **2 December is a Wednesday** (English). The older tests in `app.test.js` run with
    `englishLessonPrice = 0`.
11. **The phone's cache**: without `?v=` on CSS/JS, the phone shows new HTML with the old style. Screenshots sent
    by the user may be old cached pages — first check what production serves (`curl`).
12. **Testing offline**: in Chromium, `Network.emulateNetworkConditions(offline=True)`. Careful: with something in
    the save queue, `beforeunload` blocks navigation (the dialog must be accepted with
    `Page.handleJavaScriptDialog`).
13. **Privacy**: the list of children is never sent without the class code (there was a real leak on
    `/inregistrare`). Any new screen without login must not contain names.
14. **`SESSION_SECRET` has no default value**: without it the app does not start, the old value
    `dev-secret-schimba-ma` is explicitly rejected, and with `NODE_ENV=production` it requires at least 32
    characters (`src/app.js` → `checkSessionSecret`). The reason: the cookie is
    `id.version.expiry.signature`, so a known secret = a teacher session forgeable by anyone who read the repo.
    `deploy/compose.yaml` has `${SESSION_SECRET:?...}`, so that compose refuses to start without `.env`.
15. **A broken cookie no longer gives 500**: `decodeURIComponent('c1tema=%')` threw `URIError` and *every*
    request answered 500 — the phone stayed stuck until the cookies were deleted, and on the shared domain any
    sister application could set a broken cookie. Now `parseCookies` ignores the invalid pair; any other input
    decoded from outside must be treated the same way.
16. **Never open the production database read-write from a side process.** Opening `better-sqlite3` read-write
    inside the running container and closing it unlinked `-wal` and `-shm` while the app still had them mapped:
    the app kept writing into the *deleted* inode, so its writes were invisible to every other connection and
    would have vanished at the next restart. Side checks must read with `new Database(path, { readonly: true })`;
    writes go through the app (HTTP) or with the container **stopped**. Symptom: `ls -l /proc/1/fd | grep clasa1`
    shows `clasa1.db-wal (deleted)`. Fix: restart the container (writes sitting in the deleted inode are lost);
    a WAL copy taken from `/proc/1/fd/19` can be opened to see what they were.

## To do / in progress

### Before launch (test data in production)
- "Resetează luna" on every month used for tests. On 2026-12-03 there were: provisional invoices without
  payments in 2026-03, 2026-05…2026-10 and **2027-01** (created by the bug repaired with `firstMonth`), closed
  months with test payments in **2026-04, 2026-11, 2026-12**. Check the real state first (the script
  `scripts/status.js`, in the container).
- The child "Test" — deactivated or deleted; the parents' test accounts — deactivated.
- Parent accounts are created from `/copii` (or self-registration + approval) whenever the teacher wants.

### Decisions taken (do not reopen them without reason)
- Hosting stays on **app01** (at home), not on OCI: OCI is the bastion/WireGuard/NetBird/offsite backup; a public
  application with parent accounts does not go there. Reevaluate only if power/internet outages become a problem.
- **Done 2026-12-07: the app moved to its own subdomain `albinute.labflix.cfd`** (a cookie isolated from the
  rest of `myflix.go.ro`, which was the reason for the move). `albinute` is a CNAME → `myflix.go.ro` at
  Spaceship, a Caddy site block on the proxy CT proxies `:8099` without a prefix, `BASE_PATH=""`, and
  `myflix.go.ro/clasa1/*` answers 301. Everyone logged in again once. (`1c.labflix.cfd` was the original
  idea; `albinute` won.) Still true until mid-December: the domain `labflix.cfd` (bought 2026-11-16) counts as
  "newly registered" for ~30 days, so school/corporate filters may block it; mobile data and home are fine.
- English: 20 lei/lesson, on Wednesdays, automatically for those present, in the same payment as afterschool.
- The grand total stays visible, but discreet — for the teacher the "Învățătoare" column matters.
- Code, schema, config keys and docs are English (schema v9); the UI, URLs, cookies, env vars, CSS/HTML
  identifiers and file names of views/public assets stay Romanian (see "Language conventions").

### Proposals not started (in order of impact)
- The collector's report (`/clasa`): the same card design as Plăți (state + aligned rows), centred on the meal.
- A confirmation on "Fără masă" for everyone (a wrong tap deletes all the day's meals).
- Overpayment after attendance is corrected (negative balance): shown clearly as "de restituit".
- An indicator "N days without a record this month" on Azi/Luna (now it appears only at closing).
- Undoing the last tap on Azi (a few seconds).
- Rates with a start date (now a change in `config.json` also recalculates the open past months).
- The school calendar covers only 2026-2027: a warning at startup / in Setări when the date falls outside the
  calendar; moved to JSON.
- Amounts in whole money units (`INTEGER`) instead of `REAL`.
- `BCRYPT_COST` from the environment (4 in tests) → the suite under 10 s.
- Security: CSP `script-src 'self'`, cookie `path` = `BASE_PATH`, port 8099 bound only on the interface for
  Caddy, a bcrypt comparison also for non-existent users (timing), the daily backup copied to the NAS (now only
  in the same volume), CI (GitHub Actions with `npm test`).
- Rollback: before every deploy the old image is tagged `clasa1:pre-<commit>`; clean them up now and then.

## Working style requested by the user

The teacher uses the app **from her phone**, during working hours: everything must be as simple as possible, big
buttons, no needless steps. Speak Romanian with the user, short answers, no theory. The real data (rates, names,
amounts) is read from the production database — do not hardcode it in code or in documentation.
