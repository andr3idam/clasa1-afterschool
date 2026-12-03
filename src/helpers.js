'use strict';

const TZ = 'Europe/Bucharest';
const LUNI = [
  'ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie',
  'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie',
];
const ZILE = ['duminică', 'luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă'];

/** Data de azi în fusul clasei, format YYYY-MM-DD. */
function aziISO(acum = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(acum);
}

/** Are dată validă de tip YYYY-MM-DD. */
function eData(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00Z'));
}

function eLuna(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

function lunaCurenta(acum = new Date()) {
  return aziISO(acum).slice(0, 7);
}

function zileleLunii(luna) {
  const [an, l] = luna.split('-').map(Number);
  const nr = new Date(Date.UTC(an, l, 0)).getUTCDate();
  const out = [];
  for (let d = 1; d <= nr; d++) out.push(`${luna}-${String(d).padStart(2, '0')}`);
  return out;
}

/** 0 = duminică … 6 = sâmbătă (calculat în UTC pe dată calendaristică). */
function ziSaptamana(data) {
  return new Date(data + 'T12:00:00Z').getUTCDay();
}

/** Implicit: luni–vineri se ține afterschool, sâmbătă/duminică nu. */
function scoalaImplicit(data) {
  const d = ziSaptamana(data);
  return d === 0 || d === 6 ? 0 : 1;
}

function formateazaData(data) {
  const d = new Date(data + 'T12:00:00Z');
  const zi = d.getUTCDate();
  const luna = LUNI[d.getUTCMonth()];
  return `${zi} ${luna}`;
}

function numeZi(data) {
  return ZILE[ziSaptamana(data)];
}

function numeLuna(luna) {
  const [an, l] = luna.split('-').map(Number);
  return `${LUNI[l - 1]} ${an}`;
}

function bani(n) {
  const v = Number(n || 0);
  return v.toFixed(2).replace('.', ',') + ' lei';
}

/**
 * Citește un boolean din orice intrare: JSON (0/1, true/false) sau formular
 * (`application/x-www-form-urlencoded` trimite mereu text — „0" e adevărat ca string!).
 */
function adevar(v) {
  if (typeof v === 'string') return v === '1' || v.toLowerCase() === 'true' || v === 'on';
  return v === 1 || v === true;
}

function vecinaLuna(luna, delta) {
  const [an, l] = luna.split('-').map(Number);
  const d = new Date(Date.UTC(an, l - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

module.exports = {
  TZ, aziISO, eData, eLuna, lunaCurenta, zileleLunii, ziSaptamana, scoalaImplicit,
  formateazaData, numeZi, numeLuna, bani, vecinaLuna, adevar,
};
