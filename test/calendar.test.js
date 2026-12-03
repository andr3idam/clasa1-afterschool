'use strict';

const test = require('node:test');
const assert = require('node:assert');
const cal = require('../src/calendar');

test('calendarul 2026-2027 (Cluj) conține vacanțele oficiale', () => {
  const z = cal.zileNelucratoare('2026-2027');
  for (const d of [
    '2026-10-24', '2026-10-31', '2026-11-01',
    '2026-12-23', '2026-12-25', '2027-01-01', '2027-01-10',
    '2027-02-15', '2027-02-21',
    '2027-04-24', '2027-05-04',
    '2027-06-19',
  ]) {
    assert.ok(z.has(d), `lipsă din calendar: ${d}`);
  }
  assert.strictEqual(z.get('2026-12-24').nume, 'Vacanța de iarnă');
});

test('zilele de curs nu apar ca libere', () => {
  const z = cal.zileNelucratoare('2026-2027');
  for (const d of ['2026-10-23', '2026-11-02', '2027-01-11', '2027-02-22', '2027-05-05', '2027-06-18']) {
    assert.ok(!z.has(d), `nu ar trebui liberă: ${d}`);
  }
});

test('zilele libere singulare (sărbători legale) sunt marcate', () => {
  const z = cal.zileNelucratoare('2026-2027');
  assert.strictEqual(z.get('2026-12-01').nume, 'Ziua Națională a României');
  assert.strictEqual(z.get('2026-10-05').tip, 'libera');
  assert.ok(z.has('2027-06-01'));
  assert.ok(z.has('2027-04-30'));
  assert.ok(z.has('2027-05-31'));
});

test('anul școlar se determină după lună (septembrie → august)', () => {
  assert.strictEqual(cal.anScolarPentru('2026-09-07'), '2026-2027');
  assert.strictEqual(cal.anScolarPentru('2026-12-03'), '2026-2027');
  assert.strictEqual(cal.anScolarPentru('2027-06-20'), '2026-2027');
  assert.strictEqual(cal.anScolarPentru('2027-08-31'), '2026-2027');
  assert.strictEqual(cal.anScolarPentru('2025-10-01'), null);
});

test('numărul de zile dintr-un interval', () => {
  assert.strictEqual(cal.numarZile('2026-12-23', '2027-01-10'), 19);
  assert.strictEqual(cal.numarZile('2027-02-15', '2027-02-21'), 7);
  assert.strictEqual(cal.numarZile('2027-04-24', '2027-05-04'), 11);
});

test('lista pentru ecranul Setări are intrările ordonate', () => {
  const l = cal.listaCalendar('2026-2027');
  assert.strictEqual(l.judet, 'Cluj');
  assert.ok(l.elemente.length >= 12);
  for (let i = 1; i < l.elemente.length; i++) {
    assert.ok(l.elemente[i - 1].de <= l.elemente[i].de, 'lista trebuie ordonată cronologic');
  }
});
