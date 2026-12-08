'use strict';

const { calculateInvoice, totalPaid, balance, round2, balances } = require('./calc');
const h = require('./helpers');
const cal = require('./calendar');

function listChildren(db, { onlyActive = true } = {}) {
  const sql = onlyActive
    ? 'SELECT * FROM children WHERE active = 1 ORDER BY name COLLATE NOCASE'
    : 'SELECT * FROM children ORDER BY active DESC, name COLLATE NOCASE';
  return db.prepare(sql).all();
}

/** The day: school (is there a program?) + menu + the calendar description, if any. */
function dayInfo(db, date) {
  const z = db.prepare('SELECT * FROM days WHERE date = ?').get(date);
  const fromCalendar = cal.nonworkingDays(cal.schoolYearFor(date) || '');
  const c = fromCalendar.get(date) || null;
  return {
    date,
    school: z ? z.school : defaultSchoolFor(db, date),
    menu: z ? z.menu || '' : '',
    recorded: !!z,
    description: z && z.description ? z.description : c ? c.name : null,
    source: z ? z.source || null : c ? 'calendar' : null,
    blocked: !!(z ? z.source === 'calendar' : c),
    weekend: h.weekday(date) === 0 || h.weekday(date) === 6,
  };
}

/**
 * Does the class run a program on that day?
 * Order: the teacher's entry → school calendar → weekend → Monday–Friday.
 */
function defaultSchoolFor(db, date) {
  const z = db.prepare('SELECT school FROM days WHERE date = ?').get(date);
  if (z) return z.school;
  const year = cal.schoolYearFor(date);
  if (year && cal.nonworkingDays(year).has(date)) return 0;
  return h.weekdayDefaultSchool(date);
}

function attendanceMap(db, date) {
  const rows = db.prepare('SELECT * FROM attendance WHERE date = ?').all(date);
  const m = new Map();
  for (const r of rows) m.set(r.child_id, { present: r.present, meal_order: r.meal_order });
  return m;
}

function readDay(db, childId, date) {
  const p = db.prepare('SELECT * FROM attendance WHERE child_id = ? AND date = ?').get(childId, date);
  return p ? { present: p.present, meal_order: p.meal_order } : { present: 1, meal_order: 0 };
}

function writeDay(db, childId, date, { present, meal_order }) {
  db.prepare(
    `INSERT INTO attendance(child_id, date, present, meal_order) VALUES(?,?,?,?)
     ON CONFLICT(child_id, date) DO UPDATE SET present = excluded.present, meal_order = excluded.meal_order`
  ).run(childId, date, present ? 1 : 0, meal_order ? 1 : 0);
}

/**
 * Writes the day. `source` = 'manual' by default (the teacher's decision); 'calendar' only on import.
 */
function setDay(db, date, { school, source, description, menu } = {}, userId) {
  const info = dayInfo(db, date);
  const fresh = {
    school: school === undefined ? info.school : school ? 1 : 0,
    menu: menu === undefined ? info.menu : menu || null,
    description: description === undefined ? info.description : description || null,
    source: source === undefined ? 'manual' : source,
  };
  db.prepare(
    `INSERT INTO days(date, school, menu, description, source, recorded_by, recorded_at) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(date) DO UPDATE SET school = excluded.school, menu = excluded.menu,
       description = excluded.description, source = excluded.source,
       recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at`
  ).run(date, fresh.school, fresh.menu, fresh.description, fresh.source, userId || null, new Date().toISOString());
}

function setMenu(db, date, menu, userId) {
  const info = dayInfo(db, date);
  db.prepare(
    `INSERT INTO days(date, school, menu, description, source, recorded_by, recorded_at) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(date) DO UPDATE SET menu = excluded.menu, recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at`
  ).run(date, info.school ? 1 : 0, menu || null, info.description || null, info.source || null, userId || null, new Date().toISOString());
}

/**
 * Imports the school calendar: adds the days without classes that have no entry and
 * refreshes the descriptions of those that came from the calendar. Never touches
 * a day the teacher recorded manually; those are reported as "skipped".
 */
function applyCalendar(db, now = new Date()) {
  const year = cal.schoolYearFor(h.todayISO(now)) || '2026-2027';
  const days = cal.nonworkingDays(year);
  const read = db.prepare('SELECT * FROM days WHERE date = ?');
  const insert = db.prepare(
    `INSERT INTO days(date, school, menu, description, source, recorded_by, recorded_at) VALUES(?,0,NULL,?,'calendar',NULL,?)`
  );
  const update = db.prepare("UPDATE days SET description = ? WHERE date = ? AND source = 'calendar'");
  const report = { year, added: [], updated: [], skipped: [] };
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const [date, info] of days) {
      const z = read.get(date);
      if (!z) {
        insert.run(date, info.name, nowIso);
        report.added.push(date);
      } else if (z.source === 'calendar') {
        update.run(info.name, date);
        report.updated.push(date);
      } else {
        report.skipped.push({ date, name: info.name, school: z.school });
      }
    }
  });
  tx();
  return report;
}

/** The school-year calendar + the state of each day in the app (for the Settings screen). */
function calendarWithState(db, schoolYear) {
  const list = cal.calendarList(schoolYear);
  const read = db.prepare('SELECT * FROM days WHERE date = ?');
  return {
    ...list,
    items: list.items.map((e) => {
      const own = e.from === e.to ? read.get(e.from) : null;
      return {
        ...e,
        state: !own ? 'calendar' : own.source === 'calendar' ? 'calendar' : 'manual',
        schoolHeld: own ? own.school === 1 : false,
      };
    }),
  };
}

/** The days of the month that count toward the calculation + those with a program but no entry. */
function daysForCalculation(db, month, now = new Date()) {
  const today = h.todayISO(now);
  const isCurrent = month === today.slice(0, 7);
  const recorded = new Map(
    db
      .prepare('SELECT * FROM days')
      .all()
      .map((z) => [z.date, z])
  );
  // A day is "recorded" if something was written about the day (school/menu, a row in `days`) OR if at
  // least one child was marked in it (`attendance`). Otherwise the warning before closing lies:
  // the teacher marks attendance from Today/People without ever touching the `days` row.
  const withAttendance = new Set(
    db
      .prepare('SELECT DISTINCT date FROM attendance')
      .all()
      .map((r) => r.date)
  );
  const included = [];
  const unrecorded = [];
  const free = [];
  for (const d of h.daysOfMonth(month)) {
    if (isCurrent && d > today) break;
    const z = recorded.get(d);
    const school = defaultSchoolFor(db, d);
    if (!school) {
      const info = dayInfo(db, d);
      free.push({ date: d, description: info.description, weekend: info.weekend });
      continue;
    }
    included.push(d);
    if (!z && !withAttendance.has(d)) unrecorded.push(d);
  }
  return { included, unrecorded, free };
}

/** The program days of the current month that come after today (for the closing confirmation). */
function remainingDays(db, month, now = new Date()) {
  const today = h.todayISO(now);
  if (month !== today.slice(0, 7)) return [];
  return h.daysOfMonth(month).filter((z) => z > today && defaultSchoolFor(db, z) === 1);
}

function invoicePayments(db, invoiceId) {
  return db
    .prepare(
      `SELECT p.*, COALESCE(p.marked_by_name, u.name) AS author FROM payments p
       LEFT JOIN users u ON u.id = p.marked_by
       WHERE p.invoice_id = ? ORDER BY p.marked_at`
    )
    .all(invoiceId);
}

/**
 * The state of a month: if closed, reads the frozen invoices;
 * otherwise computes in real time from attendance.
 */
function monthState(db, cfg, month, now = new Date()) {
  const l = db.prepare('SELECT * FROM months WHERE month = ?').get(month);
  const closed = !!(l && l.closed);

  const withPayments = (f) => {
    const payments = invoicePayments(db, f.id);
    const paid = totalPaid(payments);
    return {
      ...f,
      payments,
      paid,
      balance: balance(f.total, payments),
      ...balances(f.totalAfterschool, f.totalFood, payments),
    };
  };

  if (closed) {
    const rows = db
      .prepare(
        `SELECT f.*, c.name, c.active FROM invoices f JOIN children c ON c.id = f.child_id
         WHERE f.month = ? ORDER BY c.name COLLATE NOCASE`
      )
      .all(month)
      .map((f) =>
        withPayments({
          id: f.id,
          month: f.month,
          child_id: f.child_id,
          name: f.name,
          active: f.active,
          daysPresent: f.days_present,
          portions: f.portions,
          absencesWithMeal: 0,
          englishLessons: f.english_lessons || 0,
          totalEnglish: f.total_english || 0,
          totalAfterschool: f.total_afterschool,
          totalFood: f.total_food,
          total: f.total,
          generated_at: f.generated_at,
          provisional: f.provisional || 0,
        })
      );
    return {
      month,
      closed: true,
      closed_at: l.closed_at,
      rows,
      includedDays: [],
      unrecordedDays: [],
      totals: totals(rows),
    };
  }

  const { included, unrecorded } = daysForCalculation(db, month, now);
  const rows = openMonthRows(db, cfg, month, now, included);

  return { month, closed: false, rows, includedDays: included, unrecordedDays: unrecorded, totals: totals(rows) };
}

/**
 * The rows of an open month: the total is computed in real time from attendance, and the payments
 * are read from the child's provisional invoice (if one already exists).
 */
function openMonthRows(db, cfg, month, now, included) {
  if (!included) included = daysForCalculation(db, month, now).included;
  const children = listChildren(db);
  const attRows = db.prepare('SELECT * FROM attendance WHERE date LIKE ?').all(month + '-%');
  const attMap = new Map(attRows.map((p) => [p.child_id + '|' + p.date, p]));
  const findInvoice = db.prepare('SELECT id, provisional FROM invoices WHERE month = ? AND child_id = ?');

  const rows = children.map((c) => {
    const days = included.map((d) => {
      const p = attMap.get(c.id + '|' + d);
      return { date: d, school: 1, present: p ? p.present : 1, meal_order: p ? p.meal_order : 0 };
    });
    const calc = calculateInvoice(days, cfg.afterschoolDayRate, cfg.mealPriceDay, {
      price: cfg.englishLessonPrice,
      weekday: cfg.englishDay,
    });
    const f = findInvoice.get(month, c.id);
    const payments = f ? invoicePayments(db, f.id) : [];
    const paid = totalPaid(payments);
    return {
      id: f ? f.id : null,
      provisional: f ? f.provisional : 0,
      month,
      child_id: c.id,
      name: c.name,
      active: c.active,
      ...calc,
      payments,
      paid,
      balance: balance(calc.total, payments),
      ...balances(calc.totalAfterschool, calc.totalFood, payments),
    };
  });

  // a child deactivated after their invoice was made does not disappear from the list
  const active = new Set(children.map((c) => c.id));
  const others = db
    .prepare('SELECT f.*, c.name, c.active FROM invoices f JOIN children c ON c.id = f.child_id WHERE f.month = ?')
    .all(month);
  for (const f of others) {
    if (active.has(f.child_id)) continue;
    const payments = invoicePayments(db, f.id);
    rows.push({
      id: f.id,
      provisional: f.provisional || 0,
      month,
      child_id: f.child_id,
      name: f.name,
      active: f.active,
      daysPresent: f.days_present,
      portions: f.portions,
      absencesWithMeal: 0,
      englishLessons: f.english_lessons || 0,
      totalEnglish: f.total_english || 0,
      totalAfterschool: f.total_afterschool,
      totalFood: f.total_food,
      total: f.total,
      generated_at: f.generated_at,
      payments,
      paid: totalPaid(payments),
      balance: balance(f.total, payments),
      ...balances(f.total_afterschool, f.total_food, payments),
    });
  }
  return rows;
}

/**
 * Provisional invoices for an open month: created/updated from the attendance so far,
 * so the collector parent can mark money received during the month, not only after closing.
 * Nothing is touched if the month is closed, and a payment is never deleted.
 */
function ensureProvisionalInvoices(db, cfg, month, now = new Date()) {
  const l = db.prepare('SELECT closed FROM months WHERE month = ?').get(month);
  if (l && l.closed) return { ok: false, reason: 'luna e închisă' };
  const rows = openMonthRows(db, cfg, month, now);
  const write = db.prepare(
    `INSERT INTO invoices(month, child_id, days_present, portions, total_afterschool, total_food, total, generated_at, provisional,
       english_lessons, total_english)
     VALUES(?,?,?,?,?,?,?,?,1,?,?)
     ON CONFLICT(month, child_id) DO UPDATE SET
       days_present = excluded.days_present, portions = excluded.portions,
       english_lessons = excluded.english_lessons, total_english = excluded.total_english,
       total_afterschool = excluded.total_afterschool, total_food = excluded.total_food,
       total = excluded.total, generated_at = excluded.generated_at, provisional = 1`
  );
  const tx = db.transaction(() => {
    for (const r of rows) {
      write.run(
        month,
        r.child_id,
        r.daysPresent,
        r.portions,
        r.totalAfterschool,
        r.totalFood,
        r.total,
        new Date().toISOString(),
        r.englishLessons || 0,
        r.totalEnglish || 0
      );
    }
  });
  tx();
  return { ok: true, children: rows.length };
}

function totals(rows) {
  const t = {
    total: 0,
    paid: 0,
    balance: 0,
    daysPresent: 0,
    portions: 0,
    children: rows.length,
    englishLessons: 0,
    totalEnglish: 0,
    teacherTotal: 0,
    mealTotal: 0,
    teacherPaid: 0,
    mealPaid: 0,
    teacherBalance: 0,
    mealBalance: 0,
  };
  for (const r of rows) {
    t.total = round2(t.total + r.total);
    t.paid = round2(t.paid + (r.paid || 0));
    t.balance = round2(t.balance + (r.balance || 0));
    t.daysPresent += r.daysPresent;
    t.portions += r.portions;
    t.englishLessons += r.englishLessons || 0;
    t.totalEnglish = round2(t.totalEnglish + (r.totalEnglish || 0));
    t.teacherTotal = round2(t.teacherTotal + (r.totalAfterschool || 0));
    t.mealTotal = round2(t.mealTotal + (r.totalFood || 0));
    t.teacherPaid = round2(t.teacherPaid + (r.teacherPaid || 0));
    t.mealPaid = round2(t.mealPaid + (r.mealPaid || 0));
    t.teacherBalance = round2(t.teacherBalance + (r.teacherBalance || 0));
    t.mealBalance = round2(t.mealBalance + (r.mealBalance || 0));
  }
  t.totalAfterschoolOnly = round2(t.teacherTotal - t.totalEnglish); // without English, for the separate column
  return t;
}

/** Closes the month: generates/updates the invoices and freezes them. */
function closeMonth(db, cfg, month, userId, now = new Date()) {
  const state = monthState(db, cfg, month, now);
  if (state.closed) return { already: true, state };
  const tx = db.transaction(() => {
    for (const r of state.rows) {
      db.prepare(
        `INSERT INTO invoices(month, child_id, days_present, portions, total_afterschool, total_food, total, generated_at, provisional,
           english_lessons, total_english)
         VALUES(?,?,?,?,?,?,?,?,0,?,?)
         ON CONFLICT(month, child_id) DO UPDATE SET
           days_present = excluded.days_present, portions = excluded.portions,
           english_lessons = excluded.english_lessons, total_english = excluded.total_english,
           total_afterschool = excluded.total_afterschool, total_food = excluded.total_food,
           total = excluded.total, generated_at = excluded.generated_at, provisional = 0`
      ).run(
        month,
        r.child_id,
        r.daysPresent,
        r.portions,
        r.totalAfterschool,
        r.totalFood,
        r.total,
        new Date().toISOString(),
        r.englishLessons || 0,
        r.totalEnglish || 0
      );
    }
    db.prepare(
      `INSERT INTO months(month, closed, closed_at, closed_by) VALUES(?,1,?,?)
       ON CONFLICT(month) DO UPDATE SET closed = 1, closed_at = excluded.closed_at, closed_by = excluded.closed_by`
    ).run(month, new Date().toISOString(), userId || null);
  });
  tx();
  return { already: false, state: monthState(db, cfg, month, now) };
}

/**
 * Reopens the month, even with payments: invoices are NOT deleted (payments are linked to them); they become
 * provisional again and are recalculated from attendance; "Close month" freezes them again with the same ids.
 */
function reopenMonth(db, month) {
  const l = db.prepare('SELECT closed FROM months WHERE month = ?').get(month);
  if (!l || !l.closed) return { ok: false, reason: 'luna nu e închisă' };
  const payments = db.prepare(`SELECT COUNT(*) AS n FROM payments p JOIN invoices f ON f.id = p.invoice_id WHERE f.month = ?`).get(month).n;
  const tx = db.transaction(() => {
    db.prepare('UPDATE invoices SET provisional = 1 WHERE month = ?').run(month);
    db.prepare('UPDATE months SET closed = 0, closed_at = NULL, closed_by = NULL WHERE month = ?').run(month);
  });
  tx();
  return { ok: true, payments };
}

/**
 * Deletes everything tied to a month: payments, invoices, the closed state, attendance and the day notes
 * (menu, "day off", unlocks). What stays: school calendar days, children, accounts, other months.
 * Before deleting, writes a JSON copy in `<base dir>/backups/` (not for the in-memory database).
 */
function resetMonth(db, month, userId) {
  const pattern = month + '-%';
  const monthData = {
    payments: db.prepare('SELECT p.* FROM payments p JOIN invoices f ON f.id = p.invoice_id WHERE f.month = ?').all(month),
    invoices: db.prepare('SELECT * FROM invoices WHERE month = ?').all(month),
    months: db.prepare('SELECT * FROM months WHERE month = ?').all(month),
    attendance: db.prepare('SELECT * FROM attendance WHERE date LIKE ?').all(pattern),
    days: db.prepare("SELECT * FROM days WHERE date LIKE ? AND COALESCE(source, '') <> 'calendar'").all(pattern),
  };

  let backupFile = null;
  const dbFilePath = db.name && db.name !== ':memory:' ? db.name : null;
  if (dbFilePath) {
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(path.dirname(dbFilePath), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    backupFile = `reset-${month}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    fs.writeFileSync(
      path.join(dir, backupFile),
      JSON.stringify({ month, reset_at: new Date().toISOString(), reset_by: userId || null, ...monthData }, null, 1)
    );
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE month = ?)').run(month);
    db.prepare('DELETE FROM invoices WHERE month = ?').run(month);
    db.prepare('DELETE FROM months WHERE month = ?').run(month);
    db.prepare('DELETE FROM attendance WHERE date LIKE ?').run(pattern);
    db.prepare("DELETE FROM days WHERE date LIKE ? AND COALESCE(source, '') <> 'calendar'").run(pattern);
  });
  tx();

  const deleted = {};
  for (const [k, v] of Object.entries(monthData)) deleted[k] = v.length;
  return { deleted, backupFile };
}

module.exports = {
  resetMonth,
  listChildren,
  dayInfo,
  defaultSchoolFor,
  attendanceMap,
  readDay,
  writeDay,
  setDay,
  setMenu,
  applyCalendar,
  calendarWithState,
  daysForCalculation,
  monthState,
  openMonthRows,
  ensureProvisionalInvoices,
  closeMonth,
  reopenMonth,
  invoicePayments,
  totals,
  remainingDays,
};
