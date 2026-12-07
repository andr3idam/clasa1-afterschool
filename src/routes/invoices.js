'use strict';

const d = require('../data');
const { isMonthClosed } = require('./today');

module.exports = function (r, ctx) {
  const { db, config, bp, h } = ctx;

  r.get('/facturi', ctx.requireTeacher, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    const state = d.monthState(db, config, month, ctx.clock());
    res.render('facturi', {
      title: 'Facturi',
      state,
      monthName: h.monthName(month),
      neighbor: { past: h.neighborMonth(month, -1), future: h.neighborMonth(month, 1) },
      currentMonth: h.currentMonth(ctx.clock()),
      remainingDays: d.remainingDays(db, month, ctx.clock()).length,
      monthPayments: state.rows.reduce((n, r) => n + ((r.payments && r.payments.length) || 0), 0),
    });
  });

  r.get('/facturi/print', ctx.requireTeacher, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    const state = d.monthState(db, config, month, ctx.clock());
    res.render('print', { title: 'Raport', state, monthName: h.monthName(month), config });
  });

  r.post('/api/inchide-luna', ctx.requireTeacher, (req, res) => {
    const month = req.body && req.body.month;
    if (!h.isMonth(month)) return res.status(400).json({ ok: false, error: 'lună invalidă' });
    if (!ctx.billableMonth(month)) {
      return res.status(400).json({
        ok: false,
        error: `se pot închide doar lunile de la ${h.monthName(config.firstMonth)} până la luna curentă`,
      });
    }
    const remaining = d.remainingDays(db, month, ctx.clock());
    if (remaining.length && !h.truthy(req.body.confirmRemainingDays)) {
      return res.status(409).json({ ok: false, error: 'zile-ramase', remainingDays: remaining.length });
    }
    const result = d.closeMonth(db, config, month, req.user.id, ctx.clock());
    res.json({ ok: true, already: result.already, totals: result.state.totals, unrecordedDays: result.state.unrecordedDays });
  });

  r.post('/api/redeschide-luna', ctx.requireTeacher, (req, res) => {
    const month = req.body && req.body.month;
    if (!h.isMonth(month)) return res.status(400).json({ ok: false, error: 'lună invalidă' });
    const result = d.reopenMonth(db, month);
    if (!result.ok) return res.status(409).json({ ok: false, error: result.reason });
    res.json({ ok: true, payments: result.payments });
  });

  // Resetează luna: șterge tot ce ține de ea. Confirmarea = luna scrisă de mână (AAAA-LL).
  r.post('/api/reseteaza-luna', ctx.requireTeacher, (req, res) => {
    const month = req.body && req.body.month;
    if (!h.isMonth(month)) return res.status(400).json({ ok: false, error: 'lună invalidă' });
    if (String((req.body && req.body.confirmation) || '').trim() !== month) {
      return res.status(400).json({ ok: false, error: `scrie ${month} ca să confirmi` });
    }
    const result = d.resetMonth(db, month, req.user.id);
    console.log(`[clasa1] luna ${month} resetată de ${req.user.username}:`, JSON.stringify(result.deleted), result.backupFile || '');
    res.json({ ok: true, ...result });
  });

  // compat: /api/plati listă rapidă pentru ecranul de plăți
  r.get('/api/stare-luna', ctx.requireTeacher, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    res.json({ ok: true, state: d.monthState(db, config, month, ctx.clock()) });
  });

  // evidența zilelor lipsă, utilă înainte de închidere
  r.get('/api/zile-nenotate', ctx.requireTeacher, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    const { unrecorded } = d.daysForCalculation(db, month, ctx.clock());
    res.json({ ok: true, month, unrecorded });
  });

  // folosit doar ca verificare rapidă a stării de închidere
  r.get('/api/luna-inchisa', ctx.requireTeacher, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    res.json({ ok: true, month, closed: isMonthClosed(db, month + '-01') });
  });
};
