'use strict';

const fs = require('fs');
const path = require('path');

// Public placeholder for the teacher's first login; the app forces a change at first sign-in.
const DEFAULT_FIRST_LOGIN = 'schimba-ma-acum';

const DEFAULTS = {
  classroomName: 'Clasa 1',
  classroomCode: 'CLASA1',
  afterschoolDayRate: 30,
  mealPriceDay: 20,
  // English lesson: price per lesson, held on weekday `englishDay` (0 = Sunday ... 3 = Wednesday);
  // paid to the teacher
  englishLessonPrice: 20,
  englishDay: 3,
  // first month the class runs; no invoices are made for earlier months
  firstMonth: '2026-09',
  // how long a logged-in user stays logged in, in days (sliding: counted from the last use)
  sessionDays: 30,
  teacher: { username: 'invatatoare', initialPassword: DEFAULT_FIRST_LOGIN },
};

// Old (Romanian) config keys, still accepted so an existing config.json keeps working.
// The new key wins when both are present.
const LEGACY_KEYS = {
  numeClasa: 'classroomName',
  codClasa: 'classroomCode',
  tarifAfterschoolZi: 'afterschoolDayRate',
  pretMasaZi: 'mealPriceDay',
  pretEnglezaLectie: 'englishLessonPrice',
  ziEngleza: 'englishDay',
  primaLuna: 'firstMonth',
  zileSesiune: 'sessionDays',
};
const LEGACY_TEACHER_KEYS = {
  utilizator: 'username',
  parolaInitiala: 'initialPassword',
  email: 'username', // until v2, login was by email
};

function normalizeLegacyKeys(raw) {
  const out = { ...raw };
  for (const [oldKey, newKey] of Object.entries(LEGACY_KEYS)) {
    if (out[newKey] === undefined && raw[oldKey] !== undefined) out[newKey] = raw[oldKey];
    delete out[oldKey];
  }
  const rawTeacher = raw.teacher || raw.invatatoare || {};
  const teacher = { ...rawTeacher };
  for (const [oldKey, newKey] of Object.entries(LEGACY_TEACHER_KEYS)) {
    if (teacher[newKey] === undefined && rawTeacher[oldKey] !== undefined) teacher[newKey] = rawTeacher[oldKey];
    delete teacher[oldKey];
  }
  delete out.invatatoare;
  out.teacher = teacher;
  return out;
}

function loadConfig(filePath) {
  let fromFile = {};
  if (filePath && fs.existsSync(filePath)) {
    fromFile = normalizeLegacyKeys(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } else {
    fromFile = normalizeLegacyKeys({});
  }
  const cfg = {
    ...DEFAULTS,
    ...fromFile,
    teacher: {
      ...DEFAULTS.teacher,
      ...fromFile.teacher,
      username: String(fromFile.teacher.username || DEFAULTS.teacher.username).trim(),
    },
    afterschoolDayRate: Number(fromFile.afterschoolDayRate ?? DEFAULTS.afterschoolDayRate),
    mealPriceDay: Number(fromFile.mealPriceDay ?? DEFAULTS.mealPriceDay),
    englishLessonPrice: Number(fromFile.englishLessonPrice ?? DEFAULTS.englishLessonPrice),
    englishDay: Number(fromFile.englishDay ?? DEFAULTS.englishDay),
    sessionDays: Number(fromFile.sessionDays ?? DEFAULTS.sessionDays),
  };
  if (!Number.isInteger(cfg.sessionDays) || cfg.sessionDays < 1 || cfg.sessionDays > 365) {
    throw new Error('config: sessionDays must be a whole number of days, 1-365');
  }
  if (!Number.isInteger(cfg.englishDay) || cfg.englishDay < 0 || cfg.englishDay > 6) {
    throw new Error('config: englishDay must be 0-6 (0 = Sunday, 3 = Wednesday)');
  }
  if (!Number.isFinite(cfg.englishLessonPrice) || cfg.englishLessonPrice < 0) {
    throw new Error('config: englishLessonPrice must be a number >= 0 (0 = no English)');
  }
  if (!cfg.classroomCode || String(cfg.classroomCode).length < 4) {
    throw new Error('config: classroomCode must have at least 4 characters');
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(cfg.firstMonth))) {
    throw new Error('config: firstMonth must look like YYYY-MM (for example 2026-09)');
  }
  if (!/^[a-zA-Z0-9._-]{3,}$/.test(cfg.teacher.username)) {
    throw new Error('config: teacher.username needs at least 3 characters (letters, digits, . _ -)');
  }
  return cfg;
}

function defaultConfigPath() {
  return process.env.CONFIG_PATH || path.join(__dirname, '..', 'config', 'config.json');
}

module.exports = { loadConfig, defaultConfigPath, DEFAULTS };
