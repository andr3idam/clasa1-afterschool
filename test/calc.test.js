'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { calculateInvoice, balance, totalPaid, round2 } = require('../src/calc');

test('empty list → zero everywhere', () => {
  const r = calculateInvoice([], 30, 20);
  assert.deepStrictEqual(r, {
    daysPresent: 0,
    portions: 0,
    absencesWithMeal: 0,
    englishLessons: 0,
    totalEnglish: 0,
    totalAfterschool: 0,
    totalFood: 0,
    total: 0,
  });
});

test('day off is not charged, regardless of ticks', () => {
  const r = calculateInvoice([{ school: 0, present: 1, meal_order: 1 }], 30, 20);
  assert.strictEqual(r.total, 0);
  assert.strictEqual(r.portions, 0);
});

test('absent with an order → zero portions and a warning', () => {
  const r = calculateInvoice([{ school: 1, present: 0, meal_order: 1 }], 30, 20);
  assert.strictEqual(r.daysPresent, 0);
  assert.strictEqual(r.portions, 0);
  assert.strictEqual(r.absencesWithMeal, 1);
  assert.strictEqual(r.total, 0);
});

test('present with meal = rate + portion price', () => {
  const r = calculateInvoice(
    [
      { school: 1, present: 1, meal_order: 1 },
      { school: 1, present: 1, meal_order: 0 },
      { school: 1, present: 1, meal_order: 1 },
    ],
    30,
    20
  );
  assert.strictEqual(r.daysPresent, 3);
  assert.strictEqual(r.portions, 2);
  assert.strictEqual(r.totalAfterschool, 90);
  assert.strictEqual(r.totalFood, 40);
  assert.strictEqual(r.total, 130);
});

test('rounding to 2 decimals', () => {
  const r = calculateInvoice([{ school: 1, present: 1, meal_order: 1 }], 33.333, 12.345);
  assert.strictEqual(r.totalAfterschool, 33.33);
  assert.strictEqual(r.totalFood, 12.35);
  assert.strictEqual(r.total, 45.68);
});

test('missing values (undefined) are read as present without meal', () => {
  const r = calculateInvoice([{ school: 1 }], 30, 20);
  assert.strictEqual(r.daysPresent, 1);
  assert.strictEqual(r.portions, 0);
});

test('remainder = total − payments, partial payments', () => {
  assert.strictEqual(balance(100, [{ amount: 40 }, { amount: 10.5 }]), 49.5);
  assert.strictEqual(balance(100, []), 100);
  assert.strictEqual(totalPaid([{ amount: 40 }, 10]), 50);
});

test('negative correction reduces the amount collected', () => {
  assert.strictEqual(balance(100, [{ amount: 100 }, { amount: -20 }]), 20);
});

test('rot', () => {
  assert.strictEqual(round2(1.005), 1.01);
  assert.strictEqual(round2(2.675), 2.68);
  assert.strictEqual(round2(-0.004), 0);
});

test('remainders: the two pockets are computed separately', () => {
  const { balances, amountsByCategory } = require('../src/calc');
  const payments = [
    { amount: 50, category: 'teacher' },
    { amount: 20, category: 'meal' },
    { amount: 5 },
  ];
  assert.deepStrictEqual(amountsByCategory(payments), { teacher: 55, meal: 20 });
  const r = balances(100, 60, payments);
  assert.strictEqual(r.teacherPaid, 55);
  assert.strictEqual(r.mealPaid, 20);
  assert.strictEqual(r.teacherBalance, 45);
  assert.strictEqual(r.mealBalance, 40);
});

test('remainders: negative correction on one category does not touch the other', () => {
  const { balances } = require('../src/calc');
  const r = balances(100, 60, [
    { amount: 100, category: 'teacher' },
    { amount: -20, category: 'teacher' },
    { amount: 60, category: 'meal' },
  ]);
  assert.strictEqual(r.teacherBalance, 20);
  assert.strictEqual(r.mealBalance, 0);
});

test('truthy: the form sends text, „0" is not true', () => {
  const { truthy } = require('../src/helpers');
  assert.strictEqual(truthy('0'), false);
  assert.strictEqual(truthy('1'), true);
  assert.strictEqual(truthy('on'), true);
  assert.strictEqual(truthy('true'), true);
  assert.strictEqual(truthy(0), false);
  assert.strictEqual(truthy(1), true);
  assert.strictEqual(truthy(false), false);
  assert.strictEqual(truthy(true), true);
  assert.strictEqual(truthy(undefined), false);
});
