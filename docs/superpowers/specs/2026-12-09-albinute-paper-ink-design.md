# Albinuțe — "paper & ink" visual identity

Status: proposed · 2026-12-09 · replaces the honey/honeycomb theme

## Why

The app works; the identity is borrowed. Honey yellow, honeycomb pattern and rounded bee cards read as a
children's party invitation, while the people using it are an adult teacher and adult parents, on a phone,
every morning, handling money. The screens also got heavy: cards inside cards, shadows, pills.

Direction chosen (with the user, from three sketches): **paper & ink** — off-white paper, near-black ink, one
green ink accent, hairline rules, tabular figures, a ledger/timetable precision. Stance: **notebook** — the
attendance screen is a ruled sheet you tick, money screens are ledger openings, "achitat" is a rubber stamp.

The `clasic` theme (the grey/blue pre-Albinuțe skin) is **removed**: paper & ink is one system with a dark
variant. One theme means one palette to keep honest, one cookie less, ~80 lines of CSS gone.

One decision taken while sketching: **the money screens are tables, not cards**. A ruled table with tabular
figures right-aligned was visibly easier to scan than a block per child, and it matches the two-pocket model —
one table per pocket, amounts aligned in one column, the action in the row it belongs to. Plăți therefore uses
blocks for nothing; Facturi already did.

Non-goals: no change to business logic, routes, schema, security or Romanian UI copy. This is a re-skin plus
one feature removal (`/tema/:nume`).

## Identity

- **Name**: "Albinuțe" stays, always with "1C · after school" as the context line in the header.
- **Wordmark**: Georgia (serif) `17px / -0.01em`, sentence case, no logo image.
- **Mark**: a thin line-art bee **stamp**, 38 px, 1.6 px stroke, drawn in currentColor, sitting left of the
  wordmark. It appears once per screen, in the header only. No bee elsewhere, no honeycomb, no drop shadows,
  no emoji bees.
- **Voice of the layout**: ruled paper. Vertical rhythm from hairlines, not from spacing between cards.

## Tokens

Two sets, switched by `prefers-color-scheme`. `color-scheme: light dark` on `:root` (so inputs, scrollbars
and the dialog backdrop follow natively), palette written with `light-dark()` where a token differs.

| token | light | dark | use |
| --- | --- | --- | --- |
| `--paper` | `#f7f5ef` | `#14150f` | page background |
| `--paper-raised` | `#fffdf7` | `#1b1c15` | dialogs, inputs, sticky headers |
| `--ink` | `#1b1a17` | `#efeadd` | text, tick strokes, primary button fill |
| `--ink-soft` | `#3a3830` | `#cfc9b8` | secondary headings |
| `--muted` | `#6f6959` | `#a09a88` | labels, captions (≥ 4.5:1 on `--paper`) |
| `--rule` | `#d9d5c8` | `#2e2f26` | hairlines, dotted separators |
| `--rule-strong` | `#b9b3a1` | `#454636` | table header/footer rules, block edges |
| `--accent` | `#0f5c42` | `#6cc79b` | present/paid, focus ring, active tab |
| `--alert` | `#a33523` | `#ff9a85` | failures, reset zone, `:user-invalid` |
| `--warn` | `#8a5a00` | `#e3b34a` | provisional month, day-off notices |
| `--shade` | `rgba(27, 26, 23, .06)` | `rgba(0, 0, 0, .35)` | the only shadow: dialog |

Rules: `1px` hairline · `1.5px` strong · `1px dotted` inside a block · `2px` section top (header, bottom bar).
Radii: `6px` controls · `8px` danger box · `10px` dialog. Nothing else is rounded. **No card shadows.**
Focus: `2px solid var(--accent)`, `outline-offset: 2px`, never removed.

## Type scale

System sans for everything except the wordmark and the screen date.

| role | spec |
| --- | --- |
| micro-label | 10px · 700 · `letter-spacing: .18em` · uppercase · `--muted` |
| caption | 11.5px · 400 · `--muted` |
| body / row | 14–14.5px · 400–600 · `line-height: 1.4` |
| name (row) | 14.5px · 600 |
| money (row) | 15px · 700 · `font-variant-numeric: tabular-nums` |
| money (lede) | 30px · 700 · `-0.02em` · tabular |
| date headline | Georgia 26px · 400 · `-0.015em` · `text-wrap: balance` |
| dialog title | Georgia 19px · 400 |

Tabular figures are mandatory for every amount, count and date in a column — that is most of what this app
shows.

## Components

1. **AppHeader** — 38 px bee stamp · wordmark (`Albinuțe` + micro context) · right-aligned date box
   (`b` 13px + caption). 2 px bottom rule. 16 px gutters. On the Today screen the date box becomes
   `‹ date ›` navigation.
2. **RuledRow** (attendance) — grid `1fr 44px 52px`, 9–11 px vertical padding, `1px dotted` separator.
   Name 14.5/600; when absent, a micro "absent" line under the name in `--alert` (no colour bar, no shouting).
   Tick box 44×44, `1.5px` rule border, 6 px radius, unchecked is empty paper, checked draws an ink tick via
   `::after` (no glyph font, no emoji). Meal chip 46×44, micro "MASĂ", `1px` rule border; on = `--accent` fill
   with paper text. Both are `<button aria-pressed>`.
3. **LedgerBlock** (money summary) — micro kicker, `30px` figure with `lei` in caption size, sub line in
   tabular, optional second pocket line after a dotted rule. Bordered top 1.5 px and bottom 1.5 px only.
4. **StampBadge** — micro uppercase, `1.5px` border, 3 px radius, `rotate(-4deg)`, text and border in the
   semantic colour: `achitat` → accent, `rest` → alert, `provizoriu` → muted. Purely a status word; never a
   button. Used on block-based screens (Copii, Clasa, Parinte). **Inside tables the state is a plain micro
   label** in the same colours — a rotated stamp does not belong in a ruled grid.
5. **RuledTable** — `thead` micro uppercase on a `1.5px` bottom rule; `tbody` rows on dotted separators;
   `tfoot` on a `1.5px` top rule; numeric cells right-aligned, tabular. Wrapped in a labelled
   `role="region"` scroll container with sticky header and the existing `@container (width < 600px)`
   column collapse. When a table carries an action, the row itself is the target: `min-height: 44px`,
   cursor pointer, the whole row opens the same dialog as the visible small button (the button is the
   keyboard/AT affordance, not the only hit area).
6. **DangerBox** — `1.5px dashed` `--alert`, 8 px radius, `<summary>` in alert, body in caption. Holds the
   month reset behind a typed `YYYY-MM` confirmation.
7. **BottomBar** — `2px` top rule, sticky; primary = ink fill, paper text, `6px` radius, 12/700; secondary =
   ghost text with a `2px` bottom rule. Minimum 44 px height.
8. **Banner** (live region) — paper block with a `1.5px` left rule in the semantic colour, body 13px.
   `role="alert"` for failures (no auto-hide), `role="status"` otherwise (may fade). Unchanged behaviour.
9. **Dialog** — `--paper-raised`, `1px` rule, 10 px radius, `--shade` shadow, no blur backdrop; title in
   Georgia; inputs as in forms; buttons: ghost + ink fill. Keeps the existing `@starting-style` entry and
   reduced-motion off-switch.
10. **Field** — label 12px `--muted`; input `1.5px` rule border, 6 px radius, `--paper-raised` background,
    10 px padding; hint above the field; `:user-invalid` → `--alert` border + alert micro message below
    (no pink fill — ink discipline). `aria-invalid`/`aria-describedby` sync already exists and stays.
11. **EmptyState** — one dotted rule + a muted sentence. No illustration.
12. **Calendar cell** (Luna) — 1 px ruled cell, paper; today = accent outline inset; holiday = dotted border +
    `--warn`; weekend = muted number; counts in micro tabular under the day.

## Screens

| route | change |
| --- | --- |
| `/azi` | RuledRows + BottomBar + live counter in the bar; `marchează liberă` becomes a dotted-underline text link |
| `/luna` | Calendar cells restyled; holiday list becomes a ruled table; the "no day recorded" warning uses Banner |
| `/facturi` | LedgerBlock total + RuledTable + DangerBox + BottomBar (print, close) |
| `/plati` | LedgerBlock summary + **two RuledTables, one per pocket**: `Învățătoare · cash` (columns Copil / Total / Rest / action, payable rows clickable) and `Masă · transfer la colector` (Copil / Rest / Stare), each with a `tfoot` total; filter tabs as underlines |
| `/copii` | Flat ruled list, actions as ghost text buttons; pending requests pinned above with an alert rule |
| `/parinte` | LedgerBlock per pocket + ruled day list |
| `/clasa` | Ruled blocks + transfer stamp; collector actions in BottomBar |
| `/login`, `/inregistrare`, `/schimba-parola` | Centered wordmark, fields per Field spec, one ink button |
| `/setari`, `/ajutor` | Prose, ruled sections, no boxes |
| `/print`, `/clasa/print` | Same ruling in black on white; only `--alert` survives into print |

## Migration

1. `public/app.css` is rewritten in layers: tokens → base → components → screens → print. The `clasic` block,
   the honeycomb `--fagure` background, `box-shadow` on cards and the pill `--raza: 999px` patterns are deleted.
2. `views/partial/head.ejs`: `data-tema` becomes a single `data-tema="paper"`; keep the attribute so pages can be
   targeted in CSS and tests.
3. `views/partial/foot.ejs`: the theme switcher is removed.
4. `src/app.js`: drop `THEMES`, the `c1tema` cookie write and the whole `/tema/:nume` route (404 as unknown
   path). `parseCookies` stays — the session needs it.
5. Views: swap class names to components above; **Romanian strings do not change**, not one character.
6. Icons: regenerate `icon-192`, `icon-512`, `apple-touch-icon` (180), `favicon` (32) from the line-art bee on
   `--paper` with PIL; `manifest.webmanifest` colours become `background: #f7f5ef`, `theme: #0f5c42`, and
   `bee.svg` is replaced by the line-art bee.
7. `views/print.ejs` and `views/clasa.ejs` print tables adopt the ink rules (black hairlines, tabular figures).

### Tests that must change (design change, not regressions)

- `test/theme.test.js` — becomes: default page carries `data-tema="paper"`; `/tema/clasic` → 404; no footer wants
  a switcher. (3 tests replace 5.)
- `test/secret-and-cookie.test.js` — the assertion `data-tema="clasic"` from a `c1tema=clasic` cookie becomes
  "an unknown theme cookie is ignored, page still paper".
- `test/help.test.js` — the footer check loses the `comutator-tema` anchor; the help link assertion stays.

Everything else must pass untouched: money rules, month close/reopen/reset, calendar, CSRF, sessions, CSP,
static versioning. The Romanian UI strings are the regression net for the re-skin.

## Risks

- **Contrast**: `--muted` is tuned to 4.5:1 on `--paper`; `--accent` on paper is ~7:1. Verify with a checker at
  build time, not by eye.
- **Icons**: PIL-drawn art can look worse than expected at 32 px; if the favicon is unreadable, fall back to a
  hatch-free "A" monogram rather than shipping mush.
- **Print views** carry their own `<style>`; they must not inherit `--paper` on white paper.
- **Muscle memory**: the teacher has used the honey UI for weeks; the *layout* stays identical (same rows, same
  taps, same words). Only the skin changes. If a tap target moves, it is a bug.

## Phasing

Three PRs, in order. Each one is deployable on its own.

| Phase | Scope | Why this order |
| --- | --- | --- |
| **1** | Tokens + base, `/azi`, `/facturi`, `/plati` (two tables), bee mark + icons, drop `clasic` and `/tema` | the four screens the teacher touches daily; the rest of the app inherits the new tokens, so it already stops looking like honey |
| 2 | Copii, Clasa, Parinte, login / inregistrare / schimba-parola, ajutor, setari | markup-only; no logic, no tests beyond the copy already asserted |
| 3 | Both print routes, final contrast pass, `legacy-scan` sweep | isolated CSS, no interaction risk |

Phase 1 is the subject of the implementation plan; phases 2–3 get their own plan after it ships.

## Acceptance

- Same behaviour and copy; `legacy-scan` 0 findings; tests + lint + prettier green.
- Every screen checked at 390 px in light and dark, plus desktop and both print routes.
- No shadows except the dialog; no radius above 10 px; no yellow; no honeycomb.
- Tap targets ≥ 44 px; contrast ≥ 4.5:1 for text, ≥ 3:1 for rules that carry meaning.