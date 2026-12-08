'use strict';

const test = require('node:test');
const assert = require('node:assert');
const cal = require('../src/calendar');

test('the 2026-2027 calendar (Cluj) contains the official holidays', () => {
  const z = cal.nonworkingDays('2026-2027');
  for (const d of [
    '2026-10-24',
    '2026-10-31',
    '2026-11-01',
    '2026-12-23',
    '2026-12-25',
    '2027-01-01',
    '2027-01-10',
    '2027-02-15',
    '2027-02-21',
    '2027-04-24',
    '2027-05-04',
    '2027-06-19',
  ]) {
    assert.ok(z.has(d), `missing from the calendar: ${d}`);
  }
  assert.strictEqual(z.get('2026-12-24').name, 'Vacanța de iarnă');
});

test('school days do not appear as days off', () => {
  const z = cal.nonworkingDays('2026-2027');
  for (const d of ['2026-10-23', '2026-11-02', '2027-01-11', '2027-02-22', '2027-05-05', '2027-06-18']) {
    assert.ok(!z.has(d), `should not be a day off: ${d}`);
  }
});

test('single days off (public holidays) are marked', () => {
  const z = cal.nonworkingDays('2026-2027');
  assert.strictEqual(z.get('2026-12-01').name, 'Ziua Națională a României');
  assert.strictEqual(z.get('2026-10-05').type, 'libera');
  assert.ok(z.has('2027-06-01'));
  assert.ok(z.has('2027-04-30'));
  assert.ok(z.has('2027-05-31'));
});

test('the school year is determined by month (September → August)', () => {
  assert.strictEqual(cal.schoolYearFor('2026-09-07'), '2026-2027');
  assert.strictEqual(cal.schoolYearFor('2026-12-03'), '2026-2027');
  assert.strictEqual(cal.schoolYearFor('2027-06-20'), '2026-2027');
  assert.strictEqual(cal.schoolYearFor('2027-08-31'), '2026-2027');
  assert.strictEqual(cal.schoolYearFor('2025-10-01'), null);
});

test('the number of days in a range', () => {
  assert.strictEqual(cal.dayCount('2026-12-23', '2027-01-10'), 19);
  assert.strictEqual(cal.dayCount('2027-02-15', '2027-02-21'), 7);
  assert.strictEqual(cal.dayCount('2027-04-24', '2027-05-04'), 11);
});

test('the list for the Settings screen has its entries ordered', () => {
  const l = cal.calendarList('2026-2027');
  assert.strictEqual(l.county, 'Cluj');
  assert.ok(l.items.length >= 12);
  for (let i = 1; i < l.items.length; i++) {
    assert.ok(l.items[i - 1].from <= l.items[i].from, 'the list must be in chronological order');
  }
});
