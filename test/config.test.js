'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig } = require('../src/config');

function withFile(obj, fn) {
  const f = path.join(os.tmpdir(), `c1-cfg-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify(obj));
  try {
    return fn(f);
  } finally {
    fs.unlinkSync(f);
  }
}

test('config with English keys', () => {
  const c = withFile(
    {
      classroomName: 'Clasa 2',
      classroomCode: 'COD-NOU',
      afterschoolDayRate: 35,
      mealPriceDay: 25,
      englishLessonPrice: 15,
      englishDay: 2,
      firstMonth: '2026-10',
      sessionDays: 7,
      teacher: { username: 'profa', initialPassword: 'parola-noua' },
    },
    loadConfig
  );
  assert.strictEqual(c.classroomName, 'Clasa 2');
  assert.strictEqual(c.classroomCode, 'COD-NOU');
  assert.strictEqual(c.afterschoolDayRate, 35);
  assert.strictEqual(c.mealPriceDay, 25);
  assert.strictEqual(c.englishLessonPrice, 15);
  assert.strictEqual(c.englishDay, 2);
  assert.strictEqual(c.firstMonth, '2026-10');
  assert.strictEqual(c.sessionDays, 7);
  assert.deepStrictEqual(c.teacher, { username: 'profa', initialPassword: 'parola-noua' });
});

test('old config, with Romanian keys (the production file), is read the same way', () => {
  const c = withFile(
    {
      numeClasa: 'Clasa 1',
      codClasa: 'ALBINE7',
      tarifAfterschoolZi: 31,
      pretMasaZi: 22,
      pretEnglezaLectie: 18,
      ziEngleza: 4,
      primaLuna: '2026-09',
      zileSesiune: 14,
      invatatoare: { utilizator: 'invatatoare', parolaInitiala: 'secret-vechi' },
    },
    loadConfig
  );
  assert.strictEqual(c.classroomName, 'Clasa 1');
  assert.strictEqual(c.classroomCode, 'ALBINE7');
  assert.strictEqual(c.afterschoolDayRate, 31);
  assert.strictEqual(c.mealPriceDay, 22);
  assert.strictEqual(c.englishLessonPrice, 18);
  assert.strictEqual(c.englishDay, 4);
  assert.strictEqual(c.firstMonth, '2026-09');
  assert.strictEqual(c.sessionDays, 14);
  assert.strictEqual(c.teacher.username, 'invatatoare');
  assert.strictEqual(c.teacher.initialPassword, 'secret-vechi');
  assert.strictEqual(c.numeClasa, undefined);
  assert.strictEqual(c.invatatoare, undefined);
});

test('old config: the "email" key of the teacher and wrong values are handled the same way', () => {
  const c = withFile({ codClasa: 'ALBINE7', invatatoare: { email: 'profa' } }, loadConfig);
  assert.strictEqual(c.teacher.username, 'profa');
  assert.throws(() => withFile({ codClasa: 'ALBINE7', ziEngleza: 9 }, loadConfig), /englishDay/);
});

test('the new key takes priority over the old one; a missing file gives the defaults', () => {
  const c = withFile({ classroomCode: 'NOU-COD', codClasa: 'VECHI-COD' }, loadConfig);
  assert.strictEqual(c.classroomCode, 'NOU-COD');
  const d = loadConfig(null);
  assert.strictEqual(d.teacher.username, 'invatatoare');
  assert.strictEqual(d.afterschoolDayRate, 30);
});
