'use strict';

// Coada de salvare de pe „Azi": modificările rămân pe telefon până ajung la server.

const test = require('node:test');
const assert = require('node:assert');
const { creeazaCoada } = require('../public/coada');

function memorie() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const eroareRetea = () => Object.assign(new TypeError('Failed to fetch'), { retea: true });
const eroareServer = (msg) => Object.assign(new Error(msg), { status: 409 });

test('o modificare reușită nu rămâne în coadă', async () => {
  const trimise = [];
  const c = creeazaCoada({ stocare: memorie(), trimite: async (x) => { trimise.push(x); return { ok: true }; } });
  await c.adauga({ data: '2026-12-03', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(c.nesalvate(), 0);
  assert.strictEqual(trimise.length, 1);
});

test('fără rețea: rămâne în coadă, persistată, și se trimite la reîncercare', async () => {
  const st = memorie();
  let online = false;
  const c = creeazaCoada({ stocare: st, trimite: async () => { if (!online) throw eroareRetea(); return { ok: true }; } });
  const rez = await c.adauga({ data: '2026-12-03', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(rez.stare, 'in-coada');
  assert.strictEqual(c.nesalvate(), 1);
  assert.ok(st.getItem('c1-coada'), 'persistată');

  // o pagină nouă (alt tab / redeschidere) vede aceeași coadă
  const c2 = creeazaCoada({ stocare: st, trimite: async () => ({ ok: true }) });
  assert.strictEqual(c2.nesalvate(), 1);
  online = true;
  await c.reincearca();
  assert.strictEqual(c.nesalvate(), 0);
});

test('aceeași celulă modificată de mai multe ori offline: se trimite doar ultima valoare', async () => {
  const trimise = [];
  let online = false;
  const c = creeazaCoada({ stocare: memorie(), trimite: async (x) => { if (!online) throw eroareRetea(); trimise.push(x); return { ok: true }; } });
  await c.adauga({ data: '2026-12-03', copilId: 1, camp: 'prezent', valoare: 0 });
  await c.adauga({ data: '2026-12-03', copilId: 1, camp: 'prezent', valoare: 1 });
  await c.adauga({ data: '2026-12-03', copilId: 1, camp: 'comanda', valoare: 1 });
  assert.strictEqual(c.nesalvate(), 2);
  online = true;
  await c.reincearca();
  assert.deepStrictEqual(trimise.map((x) => [x.camp, x.valoare]).sort(), [['comanda', 1], ['prezent', 1]]);
});

test('eroare de la server (ex. luna închisă): nu se reîncearcă, iese din coadă', async () => {
  const c = creeazaCoada({ stocare: memorie(), trimite: async () => { throw eroareServer('luna e închisă'); } });
  const rez = await c.adauga({ data: '2026-11-03', copilId: 1, camp: 'prezent', valoare: 0 });
  assert.strictEqual(rez.stare, 'refuzat');
  assert.strictEqual(rez.eroare, 'luna e închisă');
  assert.strictEqual(c.nesalvate(), 0);
});

test('modificările mai vechi de 12 ore nu se mai trimit', async () => {
  const st = memorie();
  const vechi = Date.now() - 13 * 3600 * 1000;
  st.setItem('c1-coada', JSON.stringify({ '2026-12-01|1|prezent': { data: '2026-12-01', copilId: 1, camp: 'prezent', valoare: 0, la: vechi } }));
  const trimise = [];
  const c = creeazaCoada({ stocare: st, trimite: async (x) => { trimise.push(x); return { ok: true }; } });
  assert.strictEqual(c.nesalvate(), 0);
  await c.reincearca();
  assert.strictEqual(trimise.length, 0);
});

test('ascultătorii află starea: salvat / se salvează / nesalvat', async () => {
  const stari = [];
  let online = false;
  const c = creeazaCoada({ stocare: memorie(), trimite: async () => { if (!online) throw eroareRetea(); return { ok: true }; } });
  c.asculta((s) => stari.push(s.stare + ':' + s.nesalvate));
  await c.adauga({ data: '2026-12-03', copilId: 1, camp: 'prezent', valoare: 0 });
  online = true;
  await c.reincearca();
  assert.deepStrictEqual(stari, ['se-salveaza:1', 'nesalvat:1', 'se-salveaza:1', 'salvat:0']);
});
