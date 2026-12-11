'use strict';

const d = require('../data');
const { balance, balances, amountsByCategory } = require('../calc');
const { summaryText } = require('../summary');

module.exports = function (r, ctx) {
  const { db, config, h } = ctx;

  r.get('/plati', ctx.requireTeacher, (req, res) => {
    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    if (ctx.billableMonth(month)) d.ensureProvisionalInvoices(db, config, month, ctx.clock());
    const state = d.monthState(db, config, month, ctx.clock());
    // O copie sortată rest-desc (doar banii învățătoarei), nume ca tiebreak — /clasa, portalul
    // părinților și rezumatul WhatsApp primesc monthState nesortat, ca înainte.
    state.rows = state.rows.slice().sort((a, b) =>
      (b.teacherBalance - a.teacherBalance) || a.name.localeCompare(b.name, 'ro'));
    const collectors = db.prepare("SELECT id, name FROM users WHERE collector = 1 AND state = 'active'").all();
    res.render('plati', {
      title: 'Plăți',
      state,
      monthName: h.monthName(month),
      collectors,
      neighbor: { past: h.neighborMonth(month, -1), future: h.neighborMonth(month, 1) },
    });
  });

  /**
   * The text to paste into the WhatsApp group. Only the teacher and the collector parent:
   * it contains every child's amounts. Does not touch anything in the database.
   */
  r.get('/api/rezumat', (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: 'neautentificat' });
    const isTeacher = req.user.role === 'teacher';
    const isCollector = req.user.role === 'parent' && !!req.user.collector;
    if (!isTeacher && !isCollector) return res.status(403).json({ ok: false, error: 'interzis' });

    const month = h.isMonth(req.query.luna) ? req.query.luna : h.currentMonth(ctx.clock());
    if (!ctx.billableMonth(month)) return res.status(400).json({ ok: false, error: 'luna nu se poate factura' });

    const state = d.monthState(db, config, month, ctx.clock());
    const text = summaryText({
      rows: state.rows,
      title: [ctx.brand && ctx.brand.title, ctx.brand && ctx.brand.classroom, ctx.brand && ctx.brand.name].filter(Boolean).join(' '),
      monthName: h.monthName(month),
      closed: state.closed,
    });
    res.json({ ok: true, month, text });
  });

  r.post('/api/plata', (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: 'neautentificat' });
    if (!['teacher', 'parent'].includes(req.user.role)) return res.status(403).json({ ok: false, error: 'interzis' });

    const { invoiceId, amount, method, reason, category } = req.body || {};
    const requestedMethod = method === 'transfer' ? 'transfer' : 'cash';
    const requestedCategory = category === 'meal' ? 'meal' : 'teacher';
    const amountNum = Number(amount);
    if (!Number.isFinite(amountNum) || amountNum === 0) return res.status(400).json({ ok: false, error: 'sumă invalidă' });

    if (req.user.role === 'teacher') {
      if (requestedMethod !== 'cash' || requestedCategory !== 'teacher') {
        return res.status(403).json({
          ok: false,
          error: 'învățătoarea înregistrează doar cash pe afterschool; masa se plătește prin transfer către părintele colector',
        });
      }
    }
    if (req.user.role === 'parent') {
      if (!req.user.collector) return res.status(403).json({ ok: false, error: 'doar părintele colector marchează transferuri' });
      if (requestedMethod !== 'transfer' || requestedCategory !== 'meal') {
        return res.status(403).json({ ok: false, error: 'colectorul marchează doar transferuri pentru masă' });
      }
    }

    const f = db
      .prepare(
        `SELECT f.*, c.name, (SELECT closed FROM months WHERE month = f.month) AS closed
         FROM invoices f JOIN children c ON c.id = f.child_id WHERE f.id = ?`
      )
      .get(Number(invoiceId));
    if (!f) return res.status(404).json({ ok: false, error: 'factura nu există' });
    // payment is also possible on an open month (provisional invoice), as long as the invoice exists
    if (!f.closed && !ctx.billableMonth(f.month)) {
      return res.status(409).json({ ok: false, error: 'luna nu se poate plăti (e în viitor sau înainte de începutul clasei)' });
    }
    if (!f.closed && !f.provisional) {
      return res.status(409).json({ ok: false, error: 'luna nu e închisă; deschide ecranul Plăți pentru a pregăti facturile' });
    }

    const payments = d.invoicePayments(db, f.id);
    const r = balances(f.total_afterschool, f.total_food, payments);
    const currentBalance = requestedCategory === 'meal' ? r.mealBalance : r.teacherBalance;
    const label = requestedCategory === 'meal' ? 'meal' : 'afterschool';

    if (amountNum > 0 && amountNum > currentBalance + 0.005) {
      return res.status(400).json({ ok: false, error: `suma depășește restul de ${currentBalance.toFixed(2)} lei la ${label}` });
    }
    if (amountNum < 0) {
      if (!reason || String(reason).trim().length < 3) {
        return res.status(400).json({ ok: false, error: 'corecția are nevoie de motiv' });
      }
      const paidInCategory = amountsByCategory(payments)[requestedCategory];
      if (Math.abs(amountNum) > paidInCategory + 0.005) {
        return res.status(400).json({ ok: false, error: 'corecția depășește ce s-a încasat la ' + label });
      }
    }

    db.prepare(
      `INSERT INTO payments(invoice_id, amount, method, category, reason, marked_by, marked_by_name, marked_at)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(
      f.id,
      amountNum,
      requestedMethod,
      requestedCategory,
      reason ? String(reason).slice(0, 200) : null,
      req.user.id,
      req.user.name || req.user.username || null,
      ctx.clock().toISOString()
    );

    const after = d.invoicePayments(db, f.id);
    const rAfter = balances(f.total_afterschool, f.total_food, after);
    res.json({
      ok: true,
      category: requestedCategory,
      total: f.total,
      totalAfterschool: f.total_afterschool,
      totalFood: f.total_food,
      paid: after.reduce((a, p) => a + p.amount, 0),
      balance: balance(f.total, after),
      ...rAfter,
    });
  });
};
