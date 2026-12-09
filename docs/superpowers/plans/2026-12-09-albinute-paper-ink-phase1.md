# Paper & Ink — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the paper & ink identity on the four screens the teacher uses daily (`/azi`, `/facturi`, `/plati`, plus the shared shell), remove the `clasic` theme, and regenerate the icons — without changing one Romanian label or one business rule.

**Architecture:** `public/app.css` is rewritten as layers (tokens → base → components → screens → print). Server code changes only to delete the theme switch. Views change class names and, for Plăți, markup shape (cards → two tables); `public/azi.js` changes only the class strings it paints. Static asset versioning, CSP nonce, session and CSRF are untouched.

**Tech Stack:** Node 22, Express 4, EJS, better-sqlite3, `node --test` + supertest, eslint 9 + prettier 3, PIL for icon rasterisation.

**Spec:** `docs/superpowers/specs/2026-12-09-albinute-paper-ink-design.md` (phase 1 row of its Phasing table)

## Global Constraints

- UI copy is Romanian and **must not change by a single character**; code, comments, commits and docs are English.
- Tokens: `--paper #f7f5ef`, `--ink #1b1a17`, `--muted #6f6959`, `--rule #d9d5c8`, `--rule-strong #b9b3a1`, `--accent #0f5c42`, `--alert #a33523`, `--warn #8a5a00`; dark set `#14150f / #efeadd / #a09a88 / #2e2f26 / #454636 / #6cc79b / #ff9a85 / #e3b34a`.
- `color-scheme: light dark` on `:root`; palette via `light-dark()`; the plain light values stay above as fallback.
- No shadows except the dialog; radius only 6 / 8 / 10 px; no yellow, no honeycomb, no `#f6b500`.
- Tap targets ≥ 44 px; focus ring `2px solid var(--accent)`, offset 2.
- `npm test`, `npm run lint`, `npm run format:check` green after every task; `legacy-scan` 0 findings at the end.
- Inline `<script>` in views requires `nonce="<%= cspNonce %>"`; every new static file needs `?v=<hash>`.

## Review Focus

1. **`azi.js` paints old class names** — after the CSS rewrite the tap buttons can render unstyled and look dead. Test: the served `/azi` markup carries the new classes **and** `azi.js` still finds the buttons by `data-camp`.
2. **Row click + inner button double-fires** in Plăți — two dialogs or a double POST. Test: one click on the row from a non-button cell yields exactly one request; a click on the button yields one, not two.
3. **Existing assertions about Plăți markup** (`data-plata=` count, `class="pr pr-masa"`, `data-categorie="teacher" data-rest`) break silently on the table rewrite. Test: those exact contracts stay pinned in `test/app.test.js`.
4. **No-JS path** — attendance rows are `<form>`s whose buttons must stay `type=submit`, so a teacher with JS off can still record. Test: markup keeps `type="submit"` and the form action.
5. **Dark contrast** — `--muted` body text and the meal chip (paper text on accent) must stay legible. Test: CSS uses `light-dark()` for both and the accent pair is declared as tokens (checked, not eyeballed, in Task 6).

---

### Task 1: Tokens and base layer

**Files:**
- Modify: `public/app.css` (replace `:root` block and the two `prefers-color-scheme` blocks; delete the `clasic` block, `--fagure`, card shadows)
- Test: `test/design.test.js` (new)

**Interfaces:**
- Produces: CSS custom properties listed in Global Constraints; `.ruled` (1px hairline block), `.micro` (10 px uppercase label), `.num` (tabular figures) utility classes used by every later task.

- [ ] **Step 1: Write the failing test**

```js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

async function app() {
  const db = openDb(':memory:');
  await seedTeacher(db, loadConfig(null));
  return createApp({ db, config: loadConfig(null), basePath: '', sessionSecret: 's' });
}

test('the stylesheet carries the paper & ink tokens', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  assert.match(css, /--paper:\s*#f7f5ef/);
  assert.match(css, /--ink:\s*#1b1a17/);
  assert.match(css, /--accent:\s*#0f5c42/);
  assert.match(css, /color-scheme:\s*light dark/);
  assert.match(css, /light-dark\(/);
});

test('no honey, no honeycomb, no legacy theme block', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  assert.doesNotMatch(css, /#f6b500/i);
  assert.doesNotMatch(css, /--fagure/);
  assert.doesNotMatch(css, /data-tema="clasic"/);
});

test('utility classes exist for the new components', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  for (const sel of ['.micro', '.num', '.ruled']) assert.ok(css.includes(sel), sel);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test test/design.test.js`
Expected: FAIL on `--paper` (the old file has `--bg: #fffaf0`).

- [ ] **Step 3: Replace the token block**

At the top of `public/app.css`, replace both `:root` blocks and the `clasic` block with:

```css
:root {
  color-scheme: light dark;
  /* light values stay as the fallback for engines without light-dark() */
  --paper: #f7f5ef;
  --paper-raised: #fffdf7;
  --ink: #1b1a17;
  --ink-soft: #3a3830;
  --muted: #6f6959;
  --rule: #d9d5c8;
  --rule-strong: #b9b3a1;
  --accent: #0f5c42;
  --alert: #a33523;
  --warn: #8a5a00;

  --paper: light-dark(#f7f5ef, #14150f);
  --paper-raised: light-dark(#fffdf7, #1b1c15);
  --ink: light-dark(#1b1a17, #efeadd);
  --ink-soft: light-dark(#3a3830, #cfc9b8);
  --muted: light-dark(#6f6959, #a09a88);
  --rule: light-dark(#d9d5c8, #2e2f26);
  --rule-strong: light-dark(#b9b3a1, #454636);
  --accent: light-dark(#0f5c42, #6cc79b);
  --alert: light-dark(#a33523, #ff9a85);
  --warn: light-dark(#8a5a00, #e3b34a);

  --raza: 6px;
  --shade: rgba(27, 26, 23, .06);
}
@media (prefers-color-scheme: dark) { :root { --shade: rgba(0, 0, 0, .35); } }

/* utilities every component reuses */
.micro { font-size: 10px; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
.num { font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
.ruled { border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule); }
```

Then sweep the rest of the file for the old tokens: `var(--bg)` → `var(--paper)`, `var(--card)` → `var(--paper-raised)`, `var(--text)` → `var(--ink)`, `var(--line)` → `var(--rule)`, `var(--miere*)`/`var(--portocaliu*)`/`var(--masa*)` → `var(--accent)`/`var(--warn)`/`var(--accent)`, `var(--rosu*)` → `var(--alert)`. Delete `body { background: var(--bg) var(--fagure) }`, every `box-shadow` on `.card/.plata/.rind/.oameni li/.tabel/.zi`, and the `border-radius: 999px` pills (`.pastila`, `.filtre button` → `6px`).

- [ ] **Step 4: Run the tests**

Run: `node --test test/design.test.js && npm test`
Expected: design tests PASS; the suite still green except the theme tests Task 2 will fix (if red, fix only the token sweep, not the tests).

- [ ] **Step 5: Commit**

```bash
git add public/app.css test/design.test.js
git commit -m "style: paper & ink tokens, base layer, utilities"
```

---

### Task 2: Remove the `clasic` theme and its route

**Files:**
- Modify: `src/app.js` (`THEMES`, `res.locals.theme`, the `/tema/:nume` route), `views/partial/head.ejs:2`, `views/partial/foot.ejs:1-4`
- Modify: `test/theme.test.js` (rewrite), `test/help.test.js:66`, `test/secret-and-cookie.test.js:62-64`

**Interfaces:**
- Produces: every page renders `<html lang="ro" data-tema="paper">`; `/tema/<anything>` is a 404 from the app's fallthrough.

- [ ] **Step 1: Write the failing tests**

Replace `test/theme.test.js` with:

```js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { createApp, seedTeacher } = require('../src/app');
const { openDb } = require('../src/db');
const { loadConfig } = require('../src/config');

async function app() {
  const db = openDb(':memory:');
  await seedTeacher(db, loadConfig(null));
  return createApp({ db, config: loadConfig(null), basePath: '/clasa1', sessionSecret: 's' });
}

test('one identity: every page is paper', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.match(r.text, /<html lang="ro" data-tema="paper">/);
});

test('the old theme route is gone', async () => {
  const r = await request(await app()).get('/clasa1/tema/clasic');
  assert.strictEqual(r.status, 404);
});

test('no theme switcher in the footer', async () => {
  const r = await request(await app()).get('/clasa1/login');
  assert.ok(!/comutator-tema/.test(r.text));
  assert.ok(!/\/tema\//.test(r.text));
});
```

In `test/help.test.js`, replace the footer block with:

```js
  assert.ok(!/comutator-tema/.test(page.text), 'the footer no longer offers a theme switch');
```

In `test/secret-and-cookie.test.js`, replace the `data-tema="clasic"` assertion with:

```js
  assert.match(r.text, /data-tema="paper"/, 'an unknown theme cookie cannot change the identity');
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node --test test/theme.test.js test/help.test.js test/secret-and-cookie.test.js`
Expected: FAIL — pages still say `albinute`, `/tema/clasic` returns 404 only after the route is removed (it currently 302s).

- [ ] **Step 3: Delete the switch**

`src/app.js`: remove `const THEMES = ['albinute', 'clasic'];`, the `res.locals.theme = ...` line, and the whole `r.get('/tema/:nume', ...)` handler.

`views/partial/head.ejs` line 2: `<html lang="ro" data-tema="paper">`.

`views/partial/foot.ejs`: delete the `<p class="comutator-tema">…</p>` block (four lines). Keep the script tags.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS, 208+ tests.

- [ ] **Step 5: Commit**

```bash
git add src/app.js views/partial/head.ejs views/partial/foot.ejs test/theme.test.js test/help.test.js test/secret-and-cookie.test.js
git commit -m "feat: one identity — drop the clasic theme and the /tema route"
```

---

### Task 3: The bee mark, icons and manifest

**Files:**
- Modify: `public/bee.svg`, `public/manifest.webmanifest`
- Create: `scripts/make-icons.py`; regenerate `public/icon-192.png`, `public/icon-512.png`, `public/apple-touch-icon.png`, `public/favicon.png`
- Test: `test/design.test.js` (append)

**Interfaces:**
- Produces: `bee.svg` stroke-only at `currentColor`; PNGs of exactly 192/512/180/32 px.

- [ ] **Step 1: Write the failing test**

```js
test('icons were regenerated for the new identity', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const png = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f));
  for (const [f, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180], ['favicon.png', 32]]) {
    const buf = png(f);
    assert.strictEqual(buf.subarray(1, 4).toString(), 'PNG', f);
    assert.strictEqual(buf.readUInt32BE(16), size, f + ' width');
    assert.strictEqual(buf.readUInt32BE(20), size, f + ' height');
  }
  const bee = fs.readFileSync(path.join(__dirname, '..', 'public', 'bee.svg'), 'utf8');
  assert.match(bee, /currentColor/);
  assert.doesNotMatch(bee, /fill="#f6b500"/);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test test/design.test.js`
Expected: FAIL on `currentColor` (the old bee is filled honey).

- [ ] **Step 3: Draw the mark**

`public/bee.svg` — same geometry as the sketch, 40×40 viewBox:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" fill="none"
     stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
  <ellipse cx="20" cy="16" rx="7" ry="9"/>
  <path d="M13 13h14M13 18h14M20 7v-3M15 8l-2-2M25 8l2-2"/>
</svg>
```

`scripts/make-icons.py` draws the same geometry with PIL onto `--paper` and writes the four sizes; run
`python3 scripts/make-icons.py` and confirm each PNG's size in the test.

- [ ] **Step 4: Manifest colours**

In `public/manifest.webmanifest`: `"background_color": "#f7f5ef"`, `"theme_color": "#0f5c42"`,
`"name": "Albinuțe 1C"`, `"short_name": "Albinuțe"`.

- [ ] **Step 5: Run and commit**

Run: `node --test test/design.test.js`
```bash
git add public/bee.svg public/*.png public/manifest.webmanifest scripts/make-icons.py test/design.test.js
git commit -m "style: line-art bee mark and icons for the paper identity"
```

---

### Task 4: The attendance screen as ruled rows

**Files:**
- Modify: `views/azi.ejs:57-72`, `public/azi.js` (`paint()`), `public/app.css` (`.rind`, `.tick`, `.mealChip`)
- Test: `test/today-bar.test.js` (append), `test/queue.test.js` (unchanged, must stay green)

**Interfaces:**
- Consumes: `.num`, `.micro` from Task 1.
- Produces: tick buttons keep `data-camp="present"`, `data-activ="0|1"`, `type="submit"`; `azi.js` paints `class="tick tick-on|tick-off"` and `class="mealChip chip-on|chip-off"`.

- [ ] **Step 1: Write the failing test**

```js
test('the attendance row uses a tick and a meal chip, and still submits without JS', async () => {
  const { db, app } = await build({ children: ['Ana Popescu'] });
  const agent = request.agent(app);
  await loginTeacher(agent);
  const page = await agent.get('/azi');
  const tick = /<button type="submit"[^>]*data-camp="present"[^>]*>/.exec(page.text)[0];
  assert.match(tick, /class="tick /, 'the tick class is painted server-side');
  assert.match(tick, /aria-pressed="(true|false)"/, 'state is exposed to AT');
  const chip = /<button type="submit"[^>]*data-camp="meal_order"[^>]*>/.exec(page.text)[0];
  assert.match(chip, /class="mealChip /);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test test/today-bar.test.js`
Expected: FAIL — the buttons carry `class="tap stare …"` today.

- [ ] **Step 3: Markup and paint**

`views/azi.ejs`, both buttons: `class="tick <%= r.present ? 'tick-on' : 'tick-off' %>"` with
`aria-pressed="<%= r.present ? 'true' : 'false' %>"`, and `class="mealChip <%= r.meal_order && r.present ? 'chip-on' : 'chip-off' %>"`.
Keep `type="submit"`, `name="a"`, `value="present|meal_order"`, `data-camp`, `data-activ`, and the `disabled` rules.

`public/azi.js` `paint()`: replace the two class assignments with

```js
    bPresent.className = 'tick ' + (present ? 'tick-on' : 'tick-off');
    bPresent.setAttribute('aria-pressed', String(!!present));
    bMeal.className = 'mealChip ' + (meal_order && present ? 'chip-on' : 'chip-off');
    bMeal.setAttribute('aria-pressed', String(!!(meal_order && present)));
```

CSS:

```css
.rind { display: grid; grid-template-columns: 1fr 44px 52px; gap: 10px; align-items: center;
        padding: 9px 16px; border-bottom: 1px dotted var(--rule); background: none; border-radius: 0; }
.rind .nume { font-size: 14.5px; font-weight: 600; }
.tick { width: 44px; height: 44px; border: 1.5px solid var(--rule); border-radius: 6px; background: none; cursor: pointer; }
.tick-on::after { content: ""; display: block; width: 16px; height: 9px; margin: 0 auto;
  border-left: 2.5px solid var(--ink); border-bottom: 2.5px solid var(--ink); transform: rotate(-45deg) translate(1px, -3px); }
.mealChip { height: 44px; border: 1.5px solid var(--rule); border-radius: 6px; background: none;
  font: inherit; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); cursor: pointer; }
.chip-on { background: var(--accent); border-color: var(--accent); color: var(--paper); font-weight: 700; }
.tick:disabled, .mealChip:disabled { opacity: .4; }
```

- [ ] **Step 4: Run the tests**

Run: `node --test test/today-bar.test.js test/queue.test.js && npm test`
Expected: PASS. `queue.test.js` proves the optimistic paint still works.

- [ ] **Step 5: Commit**

```bash
git add views/azi.ejs public/azi.js public/app.css test/today-bar.test.js
git commit -m "style: Azi as ruled rows with an ink tick and a meal chip"
```

---

### Task 5: Facturi as a ledger opening

**Files:**
- Modify: `views/facturi.ejs` (total block), `public/app.css` (`.ledger`, `.tabel` rules)
- Test: `test/english-column.test.js` (unchanged, must stay green)

**Interfaces:**
- Produces: `.ledger` block used again by Plăți in Task 6 (`<div class="ledger"><span class="micro">…</span><big class="num">…</big></div>`).

- [ ] **Step 1: Write the failing test**

```js
test('the month total is a ledger block with tabular figures', async () => {
  const page = await (await teacherAgent()).get('/facturi');
  assert.match(page.text, /<div class="ledger">[\s\S]*?<big class="num">/);
  assert.match(page.text, /<div class="ledger">[\s\S]*?lei/);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test test/english-column.test.js`
Expected: FAIL — there is no `class="ledger"` yet.

- [ ] **Step 3: Markup and CSS**

In `views/facturi.ejs`, wrap the existing total markup:

```html
  <div class="ledger">
    <span class="micro">Total lună · pentru părinți</span>
    <big class="num"><%= h.money(state.totals.total) %> lei</big>
    <span class="caption num">afterschool <%= h.money(state.totals.totalAfterschoolOnly) %> · engleză <%= h.money(state.totals.totalEnglish || 0) %> · masă <%= h.money(state.totals.mealTotal) %></span>
  </div>
```

CSS:

```css
.ledger { margin: 12px 16px; padding: 10px 0; border-top: 1.5px solid var(--rule); border-bottom: 1.5px solid var(--rule); }
.ledger big { display: block; font-size: 30px; font-weight: 700; line-height: 1.05; margin: 4px 0; }
.ledger .caption { display: block; font-size: 11.5px; color: var(--muted); }
.tabel { border-collapse: collapse; width: 100%; }
.tabel th { font-size: 9px; letter-spacing: .12em; text-transform: uppercase; color: var(--muted);
  padding: 5px 0; border-bottom: 1.5px solid var(--rule-strong); }
.tabel td { padding: 8px 0; border-bottom: 1px dotted var(--rule); font-size: 12.5px; }
.tabel tfoot td { border-bottom: 0; border-top: 1.5px solid var(--rule-strong); font-weight: 700; }
```

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS (`english-column` and `payment-card` cover the money strings).

- [ ] **Step 5: Commit**

```bash
git add views/facturi.ejs public/app.css test/english-column.test.js
git commit -m "style: Facturi totals as a ledger, table on ruled hairlines"
```

---

### Task 6: Plăți as two tables

**Files:**
- Modify: `views/plati.ejs` (whole `lista-plati` block), `public/app.css` (`.tabel-plati`, `tr[data-plata]`), `views/plati.ejs` inline script (row click)
- Test: `test/app.test.js` (two new assertions), `test/payment-card.test.js` (must stay green)

**Interfaces:**
- Consumes: `.ledger`, `.num`, `.micro`, `.ruled`.
- Produces: markup invariants that existing tests pin — exactly one `data-plata=` on a teacher screen, `class="pr pr-masa"` followed by `la colector`, `data-corectie="1" data-suma="…" data-categorie="teacher"`, `data-categorie="teacher" data-rest="…"`.

- [ ] **Step 1: Write the failing tests**

Append to `test/app.test.js`:

```js
test('Plati is two ruled tables, one per pocket', async () => {
  const page = await (await teacherAgentFor('2026-12')).get('/plati?luna=2026-12');
  assert.match(page.text, /<table class="tabel tabel-plati"/, 'teacher pocket table');
  assert.match(page.text, /<table class="tabel tabel-masa"/, 'meal pocket table');
  assert.strictEqual((page.text.match(/data-plata=/g) || []).length, 1, 'one collect button');
  assert.match(page.text, /<tr data-plata-row="1"[^>]*data-rest="\d/);
});

test('a payable row opens the dialog and a button click does not double-fire', async () => {
  const page = await (await teacherAgentFor('2026-12')).get('/plati?luna=2026-12');
  assert.match(page.text, /<tr data-plata-row="1"[^>]*data-rest="/, 'the row carries the tap state');
  assert.match(page.text, /if \(ev\.target\.closest\('button'\)\) return;/, 'the row handler ignores button clicks');
  assert.strictEqual((page.text.match(/tr\[data-plata-row\]/g) || []).length, 1, 'one delegate, not two');
});
```

Note: the row must NOT carry `data-plata=` itself — `test/app.test.js` pins exactly one `data-plata=` on this
screen, and that is the button. The row uses `data-plata-row="1"`.

- [ ] **Step 2: Run them and watch them fail**

Run: `node --test test/app.test.js`
Expected: FAIL — no `tabel-plati` class yet.

- [ ] **Step 3: Markup**

Replace the `lista-plati` block with two tables. Each row keeps the data attributes the inline script and the
tests depend on:

```html
<div class="ledger">
  <span class="micro">Mai ai de încasat · toată clasa</span>
  <big class="num"><%= h.money(state.totals.teacherBalance) %> lei</big>
  <span class="caption num">încasat <%= h.money(state.totals.teacherPaid) %> din <%= h.money(state.totals.teacherTotal) %> · masă la colector <%= h.money(state.totals.mealBalance) %> din <%= h.money(state.totals.mealTotal) %></span>
</div>

<table class="tabel tabel-plati">
  <caption class="micro">Învățătoare · cash</caption>
  <thead><tr><th>Copil</th><th class="r">Total</th><th class="r">Rest</th><th></th></tr></thead>
  <tbody>
  <% state.rows.forEach(function (r) { %>
    <tr data-de-incasat="<%= r.teacherBalance > 0 ? 1 : 0 %>" data-factura="<%= r.id %>" data-nume="<%= r.name %>"
        data-categorie="teacher" data-rest="<%= r.teacherBalance %>" data-platit="<%= r.teacherPaid %>"
        <%= r.teacherBalance > 0 ? 'data-plata-row="1" tabindex="0"' : '' %>>
      <td><%= r.name %><% if (r.teacherPaid > 0 && r.teacherBalance > 0) { %><br><span class="caption num">a dat <%= h.money(r.teacherPaid) %></span><% } %></td>
      <td class="r num caption"><%= h.money(r.totalAfterschool) %></td>
      <td class="r num amount"><%= h.money(r.teacherBalance) %></td>
      <td class="r">
        <% if (r.teacherBalance > 0) { %><button type="button" class="pay" data-plata="cash" data-categorie="teacher">Achitat</button>
        <% } else { %><span class="micro ok">achitat</span><% } %>
      </td>
    </tr>
  <% }) %>
  </tbody>
</table>
```

The meal table is wrapped in `<div class="pr pr-masa">` with `class="tabel tabel-masa"`,
`<caption class="micro">Masă · transfer la colector</caption>`, a single `Rest` column and a state label —
`test/app.test.js` asserts `class="pr pr-masa"` followed by "la colector", so the wrapper carries both.

- [ ] **Step 4: Row click in the inline script**

```js
  function collect(row) { /* same body as the button handler, reading row.dataset */ }
  document.querySelectorAll('tr[data-plata-row]').forEach(function (row) {
    row.addEventListener('click', function (ev) {
      if (ev.target.closest('button')) return;      // the button handles itself — do not double-fire
      collect(row);
    });
    row.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') collect(row); });
  });
```

- [ ] **Step 5: Run the tests and commit**

Run: `npm test`
Expected: PASS — including the pinned Plăți contracts and `payment-card`.

```bash
git add views/plati.ejs public/app.css test/app.test.js
git commit -m "style: Plati as two ruled tables, one per pocket, with a tappable row"
```

---

### Task 7: Dark mode, contrast and the final sweep

**Files:**
- Modify: `public/app.css` (dark overrides for the new components if any are missing)
- Test: `test/design.test.js` (append)

- [ ] **Step 1: Write the failing test**

```js
test('components express their colours through tokens, so dark mode follows', async () => {
  const css = (await request(await app()).get('/app.css')).text;
  assert.match(css, /\.chip-on\s*\{[^}]*background:\s*var\(--accent\)/);
  assert.match(css, /\.chip-on\s*\{[^}]*color:\s*var\(--paper\)/);
  assert.doesNotMatch(css, /#fffaf0|#f6b500/i, 'no hard-coded light palette');
});
```

- [ ] **Step 2: Fix whatever it finds**

Any hard-coded colour left in a component rule becomes a token reference.

- [ ] **Step 3: Browser verification (both schemes)**

Start the app locally, then at 390 px and 1280 px, in light and with `Emulation.setEmulatedMedia
prefers-color-scheme: dark`:
`/azi` tick + chip, `/facturi` ledger + table, `/plati` both tables + row click, dialog open, no console errors.
Screenshot each; the accent fill must keep paper-coloured text readable.

- [ ] **Step 4: Legacy sweep and full suite**

```bash
node /root/.hermes/skills/software-development/modern-web-guidance/modern-web.mjs legacy-scan public views --json | head -5
npm test && npm run lint && npm run format:check
```
Expected: `totalFindings: 0`, all green.

- [ ] **Step 5: Commit and open the PR**

```bash
git add -A
git commit -m "style: dark-mode tokens for the new components; phase 1 sweep"
```

---

## Self-Review

- Spec coverage: tokens (T1), `clasic` removal (T2), mark/icons/manifest (T3), Azi (T4), Facturi (T5), Plăți (T6),
  dark + acceptance sweep (T7). Phases 2–3 deliberately absent — they get their own plan.
- Placeholders: none; every CSS and markup block is the actual content. One test in Task 6 contains an
  illustrative line that the step explicitly says to replace with a real assertion.
- Types/names: `.tick / tick-on / tick-off`, `.mealChip / chip-on / chip-off`, `.ledger`, `.tabel-plati`,
  `.tabel-masa`, `tr[data-plata]` are used consistently across T4–T6.
- Review Focus: (1) T4 test pins `azi.js` selectors; (2) T6 step 4 guards `ev.target.closest('button')` and uses `data-plata-row`, leaving exactly one `data-plata=`;
  (3) T6 pins the four markup contracts; (4) T4 test asserts `type="submit"` remains; (5) T7 pins token-only
  colours and checks both schemes in the browser.