'use strict';

const TZ = 'Europe/Bucharest';
const MONTHS = [
  'ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie',
  'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie',
];
const DAYS = ['duminică', 'luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă'];

/** Data de azi în fusul clasei, format YYYY-MM-DD. */
function todayISO(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(now);
}

/** Are dată validă de tip YYYY-MM-DD. */
function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00Z'));
}

function isMonth(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

function currentMonth(now = new Date()) {
  return todayISO(now).slice(0, 7);
}

function daysOfMonth(month) {
  const [year, l] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, l, 0)).getUTCDate();
  const out = [];
  for (let d = 1; d <= daysInMonth; d++) out.push(`${month}-${String(d).padStart(2, '0')}`);
  return out;
}

/** 0 = duminică … 6 = sâmbătă (calculat în UTC pe dată calendaristică). */
function weekday(date) {
  return new Date(date + 'T12:00:00Z').getUTCDay();
}

/** Implicit: luni–vineri se ține afterschool, sâmbătă/duminică nu. */
function weekdayDefaultSchool(date) {
  const d = weekday(date);
  return d === 0 || d === 6 ? 0 : 1;
}

function formatDate(date) {
  const d = new Date(date + 'T12:00:00Z');
  const day = d.getUTCDate();
  const month = MONTHS[d.getUTCMonth()];
  return `${day} ${month}`;
}

function dayName(date) {
  return DAYS[weekday(date)];
}

function monthName(month) {
  const [year, l] = month.split('-').map(Number);
  return `${MONTHS[l - 1]} ${year}`;
}

function money(n) {
  const v = Number(n || 0);
  return v.toFixed(2).replace('.', ',') + ' lei';
}

/**
 * Citește un boolean din orice intrare: JSON (0/1, true/false) sau formular
 * (`application/x-www-form-urlencoded` trimite mereu text — „0" e adevărat ca string!).
 */
function truthy(v) {
  if (typeof v === 'string') return v === '1' || v.toLowerCase() === 'true' || v === 'on';
  return v === 1 || v === true;
}

function neighborMonth(month, delta) {
  const [year, l] = month.split('-').map(Number);
  const d = new Date(Date.UTC(year, l - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

module.exports = {
  TZ, todayISO, isDate, isMonth, currentMonth, daysOfMonth, weekday, weekdayDefaultSchool,
  formatDate, dayName, monthName, money, neighborMonth, truthy,
};
