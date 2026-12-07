'use strict';

const auth = require('../auth');
const d = require('../data');

module.exports = function (r, ctx) {
  const { db, bp, h, config } = ctx;

  r.get('/copii', ctx.requireTeacher, (req, res) => {
    const children = db
      .prepare(
        `SELECT c.*,
           (SELECT COUNT(*) FROM users u WHERE u.child_id = c.id AND u.state = 'active') AS parents,
           (SELECT COUNT(*) FROM users u WHERE u.child_id = c.id AND u.state = 'pending') AS requests,
           (SELECT COUNT(*) FROM users u WHERE u.child_id = c.id) AS accounts,
           (SELECT COUNT(*) FROM payments p JOIN invoices f ON f.id = p.invoice_id WHERE f.child_id = c.id) AS payments,
           (SELECT COALESCE(SUM(p.amount), 0) FROM payments p JOIN invoices f ON f.id = p.invoice_id WHERE f.child_id = c.id) AS amount
         FROM children c ORDER BY c.active DESC, c.name COLLATE NOCASE`
      )
      .all();
    const parents = db
      .prepare("SELECT * FROM users WHERE role = 'parent' ORDER BY state, name COLLATE NOCASE")
      .all();
    res.render('copii', {
      title: 'Copii & conturi',
      children,
      parents,
      pending: parents.filter((p) => p.state === 'pending'),
      active: parents.filter((p) => p.state === 'active'),
      inactive: parents.filter((p) => p.state === 'disabled'),
    });
  });

  r.post('/api/copil', ctx.requireTeacher, (req, res) => {
    const name = String((req.body && req.body.name) || '').trim();
    if (name.length < 2) return res.status(400).json({ ok: false, error: 'nume prea scurt' });
    const info = db
      .prepare('INSERT INTO children(name, active, created_at) VALUES(?,1,?)')
      .run(name.slice(0, 80), new Date().toISOString());
    res.json({ ok: true, id: info.lastInsertRowid });
  });

  r.post('/api/copil/sterge', ctx.requireTeacher, (req, res) => {
    const { id, confirmation } = req.body || {};
    const c = db.prepare('SELECT * FROM children WHERE id = ?').get(Number(id));
    if (!c) return res.status(404).json({ ok: false, error: 'copil inexistent' });

    const info = db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(p.amount), 0) AS s
         FROM payments p JOIN invoices f ON f.id = p.invoice_id WHERE f.child_id = ?`
      )
      .get(c.id);

    // Without payments nothing financial is lost. With payments, deleting takes the history with it:
    // we ask for the child's name typed by hand, not just a reflex "Yes".
    if (info.n > 0 && String(confirmation || '').trim() !== c.name.trim()) {
      const countLabel = info.n === 1 ? 'o plată' : `${info.n} plăți`;
      return res.status(400).json({
        ok: false,
        error: `„${c.name}" are ${countLabel} în istoric (${info.s.toFixed(2)} lei). Scrie numele copilului ca să confirmi, sau dezactivează-l.`,
      });
    }

    db.transaction(() => {
      db.prepare('DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE child_id = ?)').run(c.id);
      db.prepare('DELETE FROM invoices WHERE child_id = ?').run(c.id);
      db.prepare('DELETE FROM attendance WHERE child_id = ?').run(c.id);
      db.prepare('DELETE FROM users WHERE child_id = ?').run(c.id);
      db.prepare('DELETE FROM children WHERE id = ?').run(c.id);
    })();
    res.json({ ok: true, deleted: c.name });
  });

  r.post('/api/copil/activ', ctx.requireTeacher, (req, res) => {
    const { childId, active } = req.body || {};
    const c = db.prepare('SELECT * FROM children WHERE id = ?').get(Number(childId));
    if (!c) return res.status(404).json({ ok: false, error: 'copil inexistent' });
    db.prepare('UPDATE children SET active = ? WHERE id = ?').run(h.truthy(active) ? 1 : 0, c.id);
    res.json({ ok: true });
  });

  r.post('/api/utilizator/aprobare', ctx.requireTeacher, (req, res) => {
    const { id, decision } = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, error: 'cont inexistent' });
    if (u.role !== 'parent') return res.status(400).json({ ok: false, error: 'cont de părinte așteptat' });

    if (decision === 'reject') {
      db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
      return res.json({ ok: true, deleted: true });
    }
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE child_id = ? AND state = 'active' AND id != ?")
      .get(u.child_id, u.id).n;
    if (n >= 2) return res.status(409).json({ ok: false, error: 'copilul are deja 2 conturi active' });
    db.prepare("UPDATE users SET state = 'active' WHERE id = ?").run(u.id);
    res.json({ ok: true, deleted: false });
  });

  r.post('/api/utilizator/reset-parola', ctx.requireTeacher, async (req, res) => {
    const { id } = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, error: 'cont inexistent' });
    const password = auth.temporaryPassword();
    const hash = await auth.hashPassword(password);
    db.prepare(
      'UPDATE users SET password_hash = ?, temporary_password = 1, session_version = session_version + 1 WHERE id = ?'
    ).run(hash, u.id);
    res.json({ ok: true, password, username: u.username });
  });

  // The teacher can directly create a parent account, under the child's family name.
  r.post('/api/utilizator/creaza', ctx.requireTeacher, async (req, res) => {
    const { childId } = req.body || {};
    const username = String((req.body && req.body.username) || '').trim();
    const name = String((req.body && req.body.name) || '').trim();
    const child = db.prepare('SELECT * FROM children WHERE id = ? AND active = 1').get(Number(childId));
    if (!child) return res.status(404).json({ ok: false, error: 'copil inexistent' });
    if (!/^[a-zA-Z0-9._-]{3,20}$/.test(username)) {
      return res.status(400).json({ ok: false, error: 'nume de utilizator: 3–20 caractere (litere, cifre, . _ -)' });
    }
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
      return res.status(409).json({ ok: false, error: 'numele de utilizator e luat' });
    }
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE child_id = ? AND state = 'active'")
      .get(child.id).n;
    if (n >= 2) return res.status(409).json({ ok: false, error: 'copilul are deja 2 conturi active' });

    const password = auth.temporaryPassword();
    const hash = await auth.hashPassword(password);
    db.prepare(
      `INSERT INTO users(username, password_hash, name, role, child_id, state, temporary_password, created_at)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(username, hash, name || child.name, 'parent', child.id, 'active', 1, new Date().toISOString());
    res.json({ ok: true, username, password });
  });

  r.post('/api/utilizator/colector', ctx.requireTeacher, (req, res) => {
    const { id, collector } = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, error: 'cont inexistent' });
    if (u.role !== 'parent') return res.status(400).json({ ok: false, error: 'doar un părinte poate fi colector' });
    db.prepare('UPDATE users SET collector = ? WHERE id = ?').run(h.truthy(collector) ? 1 : 0, u.id);
    res.json({ ok: true });
  });

  r.post('/api/utilizator/stare', ctx.requireTeacher, (req, res) => {
    const { id, state } = req.body || {};
    if (!['active', 'disabled'].includes(state)) return res.status(400).json({ ok: false, error: 'stare invalidă' });
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, error: 'cont inexistent' });
    // deactivation also kills the sessions: a later reactivation requires a fresh sign-in
    db.prepare(
      'UPDATE users SET state = ?, session_version = session_version + (CASE WHEN ? = \'disabled\' THEN 1 ELSE 0 END) WHERE id = ?'
    ).run(state, state, u.id);
    res.json({ ok: true });
  });

  r.post('/api/utilizator/sterge', ctx.requireTeacher, (req, res) => {
    const id = Number((req.body || {}).id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) return res.status(404).json({ ok: false, error: 'cont inexistent' });
    if (u.role === 'teacher') {
      return res.status(400).json({ ok: false, error: 'contul învățătoarei nu se poate șterge' });
    }
    // Payments stay: `marked_by_name` was written on every payment, so the history keeps
    // "who marked it" even after the account is gone. We only delete the link to the user row.
    db.transaction(() => {
      db.prepare('UPDATE payments SET marked_by = NULL WHERE marked_by = ?').run(u.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    })();
    res.json({ ok: true, deleted: u.username });
  });

  // settings visible in the app (rates are fixed, from the config)
  r.get('/setari', ctx.requireTeacher, (req, res) => {
    const currentYear = require('../calendar').schoolYearFor(ctx.h.todayISO(ctx.clock())) || '2026-2027';
    res.render('setari', { title: 'Setări', config, calendar: d.calendarWithState(db, currentYear) });
  });
};
