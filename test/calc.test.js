'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { calculeazaFactura, rest, platitTotal, rot } = require('../src/calc');

test('listă goală → zero peste tot', () => {
  const r = calculeazaFactura([], 30, 20);
  assert.deepStrictEqual(r, {
    zilePrezente: 0,
    portii: 0,
    absenteCuComanda: 0,
    lectiiEngleza: 0,
    totalEngleza: 0,
    totalAfterschool: 0,
    totalMancare: 0,
    total: 0,
  });
});

test('zi liberă nu se taxează, indiferent de bife', () => {
  const r = calculeazaFactura([{ scoala: 0, prezent: 1, comanda: 1 }], 30, 20);
  assert.strictEqual(r.total, 0);
  assert.strictEqual(r.portii, 0);
});

test('absent cu comandă → zero porții și avertisment', () => {
  const r = calculeazaFactura([{ scoala: 1, prezent: 0, comanda: 1 }], 30, 20);
  assert.strictEqual(r.zilePrezente, 0);
  assert.strictEqual(r.portii, 0);
  assert.strictEqual(r.absenteCuComanda, 1);
  assert.strictEqual(r.total, 0);
});

test('prezent cu masă = tarif + preț porție', () => {
  const r = calculeazaFactura(
    [
      { scoala: 1, prezent: 1, comanda: 1 },
      { scoala: 1, prezent: 1, comanda: 0 },
      { scoala: 1, prezent: 1, comanda: 1 },
    ],
    30,
    20
  );
  assert.strictEqual(r.zilePrezente, 3);
  assert.strictEqual(r.portii, 2);
  assert.strictEqual(r.totalAfterschool, 90);
  assert.strictEqual(r.totalMancare, 40);
  assert.strictEqual(r.total, 130);
});

test('rotunjire la 2 zecimale', () => {
  const r = calculeazaFactura([{ scoala: 1, prezent: 1, comanda: 1 }], 33.333, 12.345);
  assert.strictEqual(r.totalAfterschool, 33.33);
  assert.strictEqual(r.totalMancare, 12.35);
  assert.strictEqual(r.total, 45.68);
});

test('valorile lipsă (undefined) se citesc ca prezent fără masă', () => {
  const r = calculeazaFactura([{ scoala: 1 }], 30, 20);
  assert.strictEqual(r.zilePrezente, 1);
  assert.strictEqual(r.portii, 0);
});

test('rest = total − plăți, plăți parțiale', () => {
  assert.strictEqual(rest(100, [{ suma: 40 }, { suma: 10.5 }]), 49.5);
  assert.strictEqual(rest(100, []), 100);
  assert.strictEqual(platitTotal([{ suma: 40 }, 10]), 50);
});

test('corecție negativă scade din încasat', () => {
  assert.strictEqual(rest(100, [{ suma: 100 }, { suma: -20 }]), 20);
});

test('rot', () => {
  assert.strictEqual(rot(1.005), 1.01);
  assert.strictEqual(rot(2.675), 2.68);
  assert.strictEqual(rot(-0.004), 0);
});

test('resturi: cele două buzunare se calculează separat', () => {
  const { resturi, sumePeCategorii } = require('../src/calc');
  const plati = [
    { suma: 50, categorie: 'invatatoare' },
    { suma: 20, categorie: 'masa' },
    { suma: 5 },
  ];
  assert.deepStrictEqual(sumePeCategorii(plati), { invatatoare: 55, masa: 20 });
  const r = resturi(100, 60, plati);
  assert.strictEqual(r.platitInvatatoare, 55);
  assert.strictEqual(r.platitMasa, 20);
  assert.strictEqual(r.restInvatatoare, 45);
  assert.strictEqual(r.restMasa, 40);
});

test('resturi: corecție negativă pe o categorie nu atinge cealaltă', () => {
  const { resturi } = require('../src/calc');
  const r = resturi(100, 60, [
    { suma: 100, categorie: 'invatatoare' },
    { suma: -20, categorie: 'invatatoare' },
    { suma: 60, categorie: 'masa' },
  ]);
  assert.strictEqual(r.restInvatatoare, 20);
  assert.strictEqual(r.restMasa, 0);
});

test('adevar: formularul trimite text, „0" nu e adevărat', () => {
  const { adevar } = require('../src/helpers');
  assert.strictEqual(adevar('0'), false);
  assert.strictEqual(adevar('1'), true);
  assert.strictEqual(adevar('on'), true);
  assert.strictEqual(adevar('true'), true);
  assert.strictEqual(adevar(0), false);
  assert.strictEqual(adevar(1), true);
  assert.strictEqual(adevar(false), false);
  assert.strictEqual(adevar(true), true);
  assert.strictEqual(adevar(undefined), false);
});
