'use strict';

const d = require('../data');
const { round2 } = require('../calc');

function dayDetails(db, config, childId, month, now = new Date()) {
  const today = require('../helpers').todayISO(now);
  const h = require('../helpers');
  const d = require('../data');
  const isCurrent = month === today.slice(0, 7);
  const attMap = new Map(
    db
      .prepare('SELECT * FROM attendance WHERE child_id = ? AND date LIKE ?')
      .all(childId, month + '-%')
      .map((r) => [r.date, r])
  );
  const out = [];
  for (const date of h.daysOfMonth(month)) {
    if (isCurrent && date > today) break;
    const school = d.defaultSchoolFor(db, date);
    const p = attMap.get(date) || { present: 1, meal_order: 0 };
    if (!school) {
      out.push({ date, free: true, cost: 0, costAfterschool: 0, mealCost: 0 });
      continue;
    }
    const english = p.present && h.weekday(date) === Number(config.englishDay) ? Number(config.englishLessonPrice) || 0 : 0;
    const costAfterschool = p.present ? round2(Number(config.afterschoolDayRate) + english) : 0;
    const mealCost = p.present && p.meal_order ? round2(Number(config.mealPriceDay)) : 0;
    out.push({
      date,
      free: false,
      present: p.present,
      meal_order: p.meal_order,
      costAfterschool,
      mealCost,
      english: english > 0,
      cost: round2(costAfterschool + mealCost),
    });
  }
  return out;
}

module.exports = function (r, ctx) {
  const { db, config, h } = ctx;

  r.get('/parinte', ctx.requireParent, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    const child = db.prepare('SELECT * FROM children WHERE id = ?').get(req.user.child_id);
    if (!child) {
      return res.render('parinte', {
        title: 'Copilul meu',
        child: null,
        month,
        monthName: h.monthName(month),
        row: null,
        days: [],
        currentTotal: 0,
        neighbor: { past: h.neighborMonth(month, -1), future: h.neighborMonth(month, 1) },
      });
    }
    const state = d.monthState(db, config, month, ctx.clock());
    const row = state.rows.find((x) => x.child_id === child.id) || null;
    const days = dayDetails(db, config, child.id, month, ctx.clock());
    const currentTotal = round2(days.reduce((a, z) => a + (z.cost || 0), 0));
    const currentTotalAfterschool = round2(days.reduce((a, z) => a + (z.costAfterschool || 0), 0));
    const currentTotalFood = round2(days.reduce((a, z) => a + (z.mealCost || 0), 0));
    res.render('parinte', {
      title: 'Copilul meu',
      child,
      month,
      monthName: h.monthName(month),
      row,
      state,
      days,
      currentTotal,
      currentTotalAfterschool,
      currentTotalFood,
      neighbor: { past: h.neighborMonth(month, -1), future: h.neighborMonth(month, 1) },
      isCurrentMonth: month === h.currentMonth(ctx.clock()),
    });
  });

  r.get('/clasa', ctx.requireParent, (req, res) => {
    if (!req.user.collector) return res.status(403).send('Doar părintele colector vede raportul clasei.');
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    if (ctx.billableMonth(month)) d.ensureProvisionalInvoices(db, config, month, ctx.clock());
    const state = d.monthState(db, config, month, ctx.clock());
    res.render('clasa', {
      title: 'Raportul clasei',
      state,
      monthName: h.monthName(month),
      neighbor: { past: h.neighborMonth(month, -1), future: h.neighborMonth(month, 1) },
    });
  });

  r.get('/clasa/print', ctx.requireParent, (req, res) => {
    if (!req.user.collector) return res.status(403).send('Doar părintele colector vede raportul clasei.');
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    if (ctx.billableMonth(month)) d.ensureProvisionalInvoices(db, config, month, ctx.clock());
    const state = d.monthState(db, config, month, ctx.clock());
    res.render('print', { title: 'Raport', state, monthName: h.monthName(month), config });
  });
};

module.exports.dayDetails = dayDetails;
