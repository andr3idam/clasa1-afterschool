'use strict';

const d = require('../data');

function isMonthClosed(db, date) {
  const l = db.prepare('SELECT closed FROM months WHERE month = ?').get(String(date).slice(0, 7));
  return !!(l && l.closed);
}

/** A day off from the school calendar that the teacher has not unlocked: it cannot be recorded. */
function isDayBlocked(db, date) {
  const info = d.dayInfo(db, date);
  return info.blocked && info.school === 0;
}

function neighbors(date) {
  const a = new Date(date + 'T12:00:00Z');
  const b = new Date(date + 'T12:00:00Z');
  a.setUTCDate(a.getUTCDate() - 1);
  b.setUTCDate(b.getUTCDate() + 1);
  return { previous: a.toISOString().slice(0, 10), next: b.toISOString().slice(0, 10) };
}

/**
 * What one day costs: a present child pays the afterschool rate, plus the meal if ordered,
 * plus the English lesson on the lesson's weekday - the same rules as the monthly invoice
 * (`calc.calculateInvoice`). `english` is 0 on the other weekdays.
 */
function pricesFor(config, date) {
  const englishDay = Number(config.englishDay);
  const lessonPrice = Number(config.englishLessonPrice) || 0;
  const isEnglish = Number.isFinite(englishDay) && new Date(date + 'T12:00:00Z').getUTCDay() === englishDay;
  return {
    afterschool: Number(config.afterschoolDayRate) || 0,
    meal: Number(config.mealPriceDay) || 0,
    english: isEnglish ? lessonPrice : 0,
  };
}

function dayCost(row, prices, school) {
  if (!school) return 0;
  if (!row.present) return 0;
  return prices.afterschool + (row.meal_order ? prices.meal : 0) + prices.english;
}

function counter(db, date) {
  const children = d.listChildren(db);
  const attMap = d.attendanceMap(db, date);
  let presentCount = 0;
  let portions = 0;
  for (const c of children) {
    const p = attMap.get(c.id) || { present: 1, meal_order: 0 };
    if (p.present) {
      presentCount++;
      if (p.meal_order) portions++;
    }
  }
  return { presentCount, portions, children: children.length };
}

/**
 * Bulk action on a day, for all active children. Exactly one of the fields:
 * - `present`: everyone present / everyone absent (meals stay as they were);
 * - `meal_order`: a meal for everyone present / no meal for anyone (attendance stays as it was).
 * Values come as text from forms ("0" is truthy as a string), hence `h.truthy`.
 * Returns null if the request does not say what to change.
 */
function applyBulk(db, date, body, h) {
  const hasPresent = body.present !== undefined && body.present !== '';
  const hasMealOrder = body.meal_order !== undefined && body.meal_order !== '';
  if (hasPresent === hasMealOrder) return null;
  const tx = db.transaction(() => {
    for (const c of d.listChildren(db)) {
      const current = d.readDay(db, c.id, date);
      if (hasPresent) current.present = h.truthy(body.present) ? 1 : 0;
      else current.meal_order = h.truthy(body.meal_order) && current.present ? 1 : 0;
      d.writeDay(db, c.id, date, current);
    }
  });
  tx();
  return true;
}

module.exports = function (r, ctx) {
  const { db, bp, h } = ctx;

  r.get('/azi', ctx.requireTeacher, (req, res) => {
    const today = h.todayISO(ctx.clock());
    const date = h.isDate(req.query.data) ? req.query.data : today;
    const day = d.dayInfo(db, date);
    const attMap = d.attendanceMap(db, date);
    const rows = d.listChildren(db).map((c) => {
      const p = attMap.get(c.id) || { present: 1, meal_order: 0 };
      return { child: c, present: p.present, meal_order: p.meal_order };
    });
    const c = counter(db, date);
    const v = neighbors(date);
    const prices = pricesFor(ctx.config, date);
    for (const row of rows) row.cost = dayCost(row, prices, day.school);
    const dayTotal = rows.reduce((sum, row) => sum + row.cost, 0);
    res.render('azi', {
      title: 'Azi',
      date,
      day,
      rows,
      dayTotal,
      prices,
      dayCounter: c,
      isToday: date === today,
      isMonthClosed: isMonthClosed(db, date),
      todayDate: today,
      displayDate: h.formatDate(date),
      dayName: h.dayName(date),
      previous: v.previous,
      next: v.next,
    });
  });

  r.post('/api/azi', ctx.requireTeacher, (req, res) => {
    const { date, childId, field, value } = req.body || {};
    if (!h.isDate(date)) return res.status(400).json({ ok: false, error: 'dată invalidă' });
    if (!['present', 'meal_order'].includes(field)) return res.status(400).json({ ok: false, error: 'câmp invalid' });
    if (isMonthClosed(db, date)) return res.status(409).json({ ok: false, error: 'luna e închisă' });
    if (isDayBlocked(db, date)) {
      return res.status(409).json({ ok: false, error: 'zi liberă în calendarul școlar — deblocheaz-o mai întâi' });
    }
    const child = db.prepare('SELECT * FROM children WHERE id = ? AND active = 1').get(Number(childId));
    if (!child) return res.status(404).json({ ok: false, error: 'copil inexistent' });

    const current = d.readDay(db, child.id, date);
    current[field] = h.truthy(value) ? 1 : 0;
    d.writeDay(db, child.id, date, current);

    let warning = null;
    if (current.meal_order && !current.present) warning = 'comandă pe zi absentă — nu se taxează';

    res.json({ ok: true, ...current, warning, counter: counter(db, date) });
  });

  r.post('/api/azi/bulk', ctx.requireTeacher, (req, res) => {
    const { date } = req.body || {};
    if (!h.isDate(date)) return res.status(400).json({ ok: false, error: 'dată invalidă' });
    if (isMonthClosed(db, date)) return res.status(409).json({ ok: false, error: 'luna e închisă' });
    if (isDayBlocked(db, date)) {
      return res.status(409).json({ ok: false, error: 'zi liberă în calendarul școlar — deblocheaz-o mai întâi' });
    }
    if (!applyBulk(db, date, req.body, h)) return res.status(400).json({ ok: false, error: 'trimite prezent sau comanda' });
    res.json({ ok: true, counter: counter(db, date) });
  });

  r.post('/api/zi', ctx.requireTeacher, (req, res) => {
    const { date, school } = req.body || {};
    if (!h.isDate(date)) return res.status(400).json({ ok: false, error: 'dată invalidă' });
    if (isMonthClosed(db, date)) return res.status(409).json({ ok: false, error: 'luna e închisă' });
    const schoolValue = h.truthy(school) ? 1 : 0;
    d.setDay(db, date, { school: schoolValue }, req.user.id);
    res.json({ ok: true, school: schoolValue, counter: counter(db, date) });
  });

  r.get('/luna', ctx.requireTeacher, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    const today = h.todayISO(ctx.clock());
    const recorded = new Map(
      db
        .prepare('SELECT * FROM days WHERE date LIKE ?')
        .all(month + '-%')
        .map((z) => [z.date, z])
    );
    const cnt = new Map();
    for (const row of db.prepare('SELECT date, SUM(meal_order) AS p FROM attendance WHERE date LIKE ? GROUP BY date').all(month + '-%')) {
      cnt.set(row.date, row.p);
    }
    // Presentation counts: a child with no row counts as present (the app's default), so the
    // per-day figure is active children minus the rows that say "absent".
    const totalChildren = d.listChildren(db).length;
    const absent = new Map();
    for (const row of db
      .prepare(
        `SELECT a.date AS date, SUM(CASE WHEN a.present = 0 THEN 1 ELSE 0 END) AS absent
           FROM attendance a JOIN children c ON c.id = a.child_id AND c.active = 1
          WHERE a.date LIKE ? GROUP BY a.date`
      )
      .all(month + '-%')) {
      absent.set(row.date, row.absent);
    }
    const days = h.daysOfMonth(month).map((date) => {
      const z = recorded.get(date);
      const info = d.dayInfo(db, date);
      return {
        date,
        day: h.weekday(date),
        number: Number(date.slice(8, 10)),
        school: info.school,
        recorded: !!z,
        portions: cnt.get(date) || 0,
        present: totalChildren - (absent.get(date) || 0),
        counted: cnt.has(date), // the teacher actually marked this day (attendance rows exist)
        future: date > today,
        today: date === today,
        description: info.description,
        fromCalendar: info.blocked,
        weekend: info.weekend,
      };
    });
    const l = db.prepare('SELECT * FROM months WHERE month = ?').get(month);
    res.render('luna', {
      title: 'Luna',
      month,
      monthName: h.monthName(month),
      days,
      closed: !!(l && l.closed),
      neighbor: { past: h.neighborMonth(month, -1), future: h.neighborMonth(month, 1) },
      currentMonth: h.currentMonth(ctx.clock()),
    });
  });

  // ---- form variants (they work without JS too) ----
  r.post('/azi/toggle', ctx.requireTeacher, (req, res) => {
    const { date, childId, a } = req.body || {};
    if (!h.isDate(date)) return res.status(400).send('dată invalidă');
    if (isMonthClosed(db, date)) return res.status(409).send('Luna e închisă. Redeschide luna din Facturi.');
    if (isDayBlocked(db, date))
      return res.status(409).send('Zi liberă în calendarul școlar. Deblocheaz-o din ecranul „Azi" dacă totuși ați ținut program.');
    const child = db.prepare('SELECT * FROM children WHERE id = ? AND active = 1').get(Number(childId));
    if (!child) return res.status(404).send('copil inexistent');
    const current = d.readDay(db, child.id, date);
    if (a === 'meal_order') current.meal_order = current.meal_order ? 0 : 1;
    else current.present = current.present ? 0 : 1;
    d.writeDay(db, child.id, date, current);
    res.redirect(bp + '/azi?data=' + encodeURIComponent(date));
  });

  // The segmented controls on Azi post an explicit value (present / absent / meal / no_meal).
  // /azi/toggle stays for bookmarks and older clients.
  const SET_VALUES = {
    present: ['present', 1],
    absent: ['present', 0],
    meal: ['meal_order', 1],
    no_meal: ['meal_order', 0],
  };
  r.post('/azi/set', ctx.requireTeacher, (req, res) => {
    const { date, childId, set } = req.body || {};
    if (!h.isDate(date)) return res.status(400).send('dată invalidă');
    if (!SET_VALUES[set]) return res.status(400).send('Acțiune necunoscută.');
    if (isMonthClosed(db, date)) return res.status(409).send('Luna e închisă. Redeschide luna din Facturi.');
    if (isDayBlocked(db, date))
      return res.status(409).send('Zi liberă în calendarul școlar. Deblocheaz-o din ecranul „Azi" dacă totuși ați ținut program.');
    const child = db.prepare('SELECT * FROM children WHERE id = ? AND active = 1').get(Number(childId));
    if (!child) return res.status(404).send('copil inexistent');
    const current = d.readDay(db, child.id, date);
    const [field, value] = SET_VALUES[set];
    current[field] = value;
    d.writeDay(db, child.id, date, current);
    res.redirect(bp + '/azi?data=' + encodeURIComponent(date));
  });

  r.post('/azi/bulk', ctx.requireTeacher, (req, res) => {
    const { date } = req.body || {};
    if (!h.isDate(date)) return res.status(400).send('dată invalidă');
    if (isMonthClosed(db, date)) return res.status(409).send('Luna e închisă.');
    if (isDayBlocked(db, date)) return res.status(409).send('Zi liberă în calendarul școlar.');
    if (!applyBulk(db, date, req.body, h)) return res.status(400).send('Acțiune necunoscută.');
    res.redirect(bp + '/azi?data=' + encodeURIComponent(date));
  });

  r.post('/azi/zi', ctx.requireTeacher, (req, res) => {
    const { date, school } = req.body || {};
    if (!h.isDate(date)) return res.status(400).send('dată invalidă');
    if (isMonthClosed(db, date)) return res.status(409).send('Luna e închisă.');
    d.setDay(db, date, { school: h.truthy(school) }, req.user.id);
    res.redirect(bp + '/azi?data=' + encodeURIComponent(date));
  });
};

module.exports.isMonthClosed = isMonthClosed;
