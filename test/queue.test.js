'use strict';

// The save queue on „Azi": changes stay on the phone until they reach the server.

const test = require('node:test');
const assert = require('node:assert');
const { createQueue } = require('../public/coada');

function memory() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const networkError = () => Object.assign(new TypeError('Failed to fetch'), { network: true });
const serverError = (msg) => Object.assign(new Error(msg), { status: 409 });

test('a successful change does not stay in the queue', async () => {
  const sent = [];
  const c = createQueue({
    storage: memory(),
    send: async (x) => {
      sent.push(x);
      return { ok: true };
    },
  });
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(c.unsaved(), 0);
  assert.strictEqual(sent.length, 1);
});

test('without network: it stays in the queue, persisted, and is sent on retry', async () => {
  const monthInfo = memory();
  let online = false;
  const c = createQueue({
    storage: monthInfo,
    send: async () => {
      if (!online) throw networkError();
      return { ok: true };
    },
  });
  const result = await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(result.state, 'in-coada');
  assert.strictEqual(c.unsaved(), 1);
  assert.ok(monthInfo.getItem('c1-coada'), 'persisted');

  // a new page (another tab / reopening) sees the same queue
  const c2 = createQueue({ storage: monthInfo, send: async () => ({ ok: true }) });
  assert.strictEqual(c2.unsaved(), 1);
  online = true;
  await c.retry();
  assert.strictEqual(c.unsaved(), 0);
});

test('the same cell changed several times offline: only the last value is sent', async () => {
  const sent = [];
  let online = false;
  const c = createQueue({
    storage: memory(),
    send: async (x) => {
      if (!online) throw networkError();
      sent.push(x);
      return { ok: true };
    },
  });
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 1 });
  await c.add({ date: '2026-12-03', childId: 1, field: 'meal_order', value: 1 });
  assert.strictEqual(c.unsaved(), 2);
  online = true;
  await c.retry();
  assert.deepStrictEqual(sent.map((x) => [x.field, x.value]).sort(), [
    ['meal_order', 1],
    ['present', 1],
  ]);
});

test('server error (e.g. closed month): it is not retried, it leaves the queue', async () => {
  const c = createQueue({
    storage: memory(),
    send: async () => {
      throw serverError('luna e închisă');
    },
  });
  const result = await c.add({ date: '2026-11-03', childId: 1, field: 'present', value: 0 });
  assert.strictEqual(result.state, 'refuzat');
  assert.strictEqual(result.error, 'luna e închisă');
  assert.strictEqual(c.unsaved(), 0);
});

test('changes older than 12 hours are no longer sent', async () => {
  const monthInfo = memory();
  const old = Date.now() - 13 * 3600 * 1000;
  monthInfo.setItem(
    'c1-coada',
    JSON.stringify({ '2026-12-01|1|prezent': { date: '2026-12-01', childId: 1, field: 'present', value: 0, at: old } })
  );
  const sent = [];
  const c = createQueue({
    storage: monthInfo,
    send: async (x) => {
      sent.push(x);
      return { ok: true };
    },
  });
  assert.strictEqual(c.unsaved(), 0);
  await c.retry();
  assert.strictEqual(sent.length, 0);
});

test('listeners learn the state: saved / saving / unsaved', async () => {
  const states = [];
  let online = false;
  const c = createQueue({
    storage: memory(),
    send: async () => {
      if (!online) throw networkError();
      return { ok: true };
    },
  });
  c.listen((s) => states.push(s.state + ':' + s.unsaved));
  await c.add({ date: '2026-12-03', childId: 1, field: 'present', value: 0 });
  online = true;
  await c.retry();
  assert.deepStrictEqual(states, ['se-salveaza:1', 'nesalvat:1', 'se-salveaza:1', 'salvat:0']);
});
