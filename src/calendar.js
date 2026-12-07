'use strict';

/**
 * Calendarul școlar — zile fără cursuri, pe an școlar.
 *
 * Sursa: structura anului școlar 2026-2027 (Ordinul M.E. nr. 3.194/2026) + pagina
 * județului Cluj (https://calendarscolar.ro/judet/cluj, Grupa A la vacanța intersemestrială).
 * Când se schimbă ceva în calendar, se corectează aici și aplicația reîmprospătează zilele
 * pe care nu le-a notat învățătoarea (vezi `aplicaCalendar` în src/data.js).
 */

const SCHOOL_YEARS = {
  '2026-2027': {
    county: 'Cluj',
    source: 'Ordinul M.E. nr. 3.194/2026; calendarscolar.ro/judet/cluj (Grupa A)',
    start: '2026-09-07',
    end: '2027-06-18',
    ranges: [
      { name: 'Vacanța de toamnă', from: '2026-10-24', to: '2026-11-01', type: 'vacanta' },
      { name: 'Vacanța de iarnă', from: '2026-12-23', to: '2027-01-10', type: 'vacanta' },
      { name: 'Vacanța intersemestrială (schi)', from: '2027-02-15', to: '2027-02-21', type: 'vacanta' },
      { name: 'Vacanța de primăvară', from: '2027-04-24', to: '2027-05-04', type: 'vacanta' },
      { name: 'Vacanța de vară', from: '2027-06-19', to: '2027-09-05', type: 'vacanta' },
    ],
    days: [
      { date: '2026-10-05', name: 'Ziua internațională a educației', type: 'libera' },
      { date: '2026-11-30', name: 'Sfântul Andrei', type: 'libera' },
      { date: '2026-12-01', name: 'Ziua Națională a României', type: 'libera' },
      { date: '2027-01-24', name: 'Unirea Principatelor Române', type: 'libera' },
      { date: '2027-04-30', name: 'Zi liberă (1 Mai, sâmbătă)', type: 'libera' },
      { date: '2027-05-31', name: 'Zi liberă (1 Iunie, marți)', type: 'libera' },
      { date: '2027-06-01', name: 'Ziua Copilului', type: 'libera' },
    ],
  },
};

function addDays(out, from, to, name, type) {
  const d = new Date(from + 'T12:00:00Z');
  const end = new Date(to + 'T12:00:00Z');
  while (d <= end) {
    out.set(d.toISOString().slice(0, 10), { name, type });
    d.setUTCDate(d.getUTCDate() + 1);
  }
}

/** Map: 'YYYY-MM-DD' → { nume, tip } pentru toate zilele fără cursuri. */
function nonworkingDays(schoolYear = '2026-2027') {
  const year = SCHOOL_YEARS[schoolYear];
  const out = new Map();
  if (!year) return out;
  for (const i of year.ranges) addDays(out, i.from, i.to, i.name, i.type);
  for (const z of year.days) out.set(z.date, { name: z.name, type: z.type });
  return out;
}

/** Listă ordonată, pentru afișare: [{ de, pana, nume, tip, zile }]. */
function calendarList(schoolYear = '2026-2027') {
  const year = SCHOOL_YEARS[schoolYear];
  if (!year) return { schoolYear, county: '', source: '', items: [] };
  const items = year.ranges.map((i) => ({
    from: i.from,
    to: i.to,
    name: i.name,
    type: i.type,
    days: dayCount(i.from, i.to),
  }));
  for (const z of year.days) items.push({ from: z.date, to: z.date, name: z.name, type: z.type, days: 1 });
  items.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return { schoolYear, county: year.county, source: year.source, start: year.start, end: year.end, items };
}

function dayCount(from, to) {
  const a = new Date(from + 'T12:00:00Z');
  const b = new Date(to + 'T12:00:00Z');
  return Math.round((b - a) / 86400000) + 1;
}

/** Anul școlar căruia îi aparține o dată (1 septembrie → 31 august). */
function schoolYearFor(date) {
  const [year, month] = date.split('-').map(Number);
  const start = month >= 9 ? year : year - 1;
  const key = `${start}-${start + 1}`;
  return SCHOOL_YEARS[key] ? key : null;
}

module.exports = { SCHOOL_YEARS, nonworkingDays, calendarList, schoolYearFor, dayCount };
