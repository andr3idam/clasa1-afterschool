'use strict';

// Coada de salvare de pe „Azi": modificările rămân pe telefon până ajung la server.

const test = require('node:test');
const assert = require('node:assert');
const { createQueue } = require('../public/coada');

function memory() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const networkError = () => Object.assign(new TypeError('Failed to fetch'), { network: true });
const serverError = (msg) => Object.assign(new Error(msg), { status: 409 });

test('o modificare reușită nu rămâne în coadă', async () => {
  const sent = [];
  const c = createQueue({ storage: memory(), send: async (x) => { sent.push(x); return { ok: true }; } });
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(c.unsaved(), 0);
  assert.strictEqual(sent.length, 1);
});

test('fără rețea: rămâne în coadă, persistată, și se trimite la reîncercare', async () => {
  const monthInfo = memory();
  let online = false;
  const c = createQueue({ storage: monthInfo, send: async () => { if (!online) throw networkError(); return { ok: true }; } });
  const result = await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(result.state, 'in-coada');
  assert.strictEqual(c.unsaved(), 1);
  assert.ok(monthInfo.getItem('c1-coada'), 'persistată');

  // o pagină nouă (alt tab / redeschidere) vede aceeași coadă
  const c2 = createQueue({ storage: monthInfo, send: async () => ({ ok: true }) });
  assert.strictEqual(c2.unsaved(), 1);
  online = true;
  await c.retry();
  assert.strictEqual(c.unsaved(), 0);
});

test('aceeași celulă modificată de mai multe ori offline: se trimite doar ultima valoare', async () => {
  const sent = [];
  let online = false;
  const c = createQueue({ storage: memory(), send: async (x) => { if (!online) throw networkError(); sent.push(x); return { ok: true }; } });
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 1 });
  await c.add({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  assert.strictEqual(c.unsaved(), 2);
  online = true;
  await c.retry();
  assert.deepStrictEqual(sent.map((x) => [x.field, x.value]).sort(), [['meal_order', 1], ['present', 1]]);
});

test('eroare de la server (ex. luna închisă): nu se reîncearcă, iese din coadă', async () => {
  const c = createQueue({ storage: memory(), send: async () => { throw serverError('luna e închisă'); } });
  const result = await c.add({ date: '2026-11-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(result.state, 'refuzat');
  assert.strictEqual(result.error, 'luna e închisă');
  assert.strictEqual(c.unsaved(), 0);
});

test('modificările mai vechi de 12 ore nu se mai trimit', async () => {
  const monthInfo = memory();
  const old = Date.now() - 13 * 3600 * 1000;
  monthInfo.setItem('c1-coada', JSON.stringify({ '2026-12-01|1|prezent': { date: '2026-12-01', childId: 1, field: 'present', value: 0, at: old } }));
  const sent = [];
  const c = createQueue({ storage: monthInfo, send: async (x) => { sent.push(x); return { ok: true }; } });
  assert.strictEqual(c.unsaved(), 0);
  await c.retry();
  assert.strictEqual(sent.length, 0);
});

test('ascultătorii află starea: salvat / se salvează / nesalvat', async () => {
  const states = [];
  let online = false;
  const c = createQueue({ storage: memory(), send: async () => { if (!online) throw networkError(); return { ok: true }; } });
  c.listen((s) => states.push(s.state + ':' + s.unsaved));
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  online = true;
  await c.retry();
  assert.deepStrictEqual(states, ['se-salveaza:1', 'nesalvat:1', 'se-salveaza:1', 'salvat:0']);
});
