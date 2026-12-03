'use strict';

const auth = require('../auth');

module.exports = function (r, ctx) {
  const { db, bp, h, config } = ctx;

  r.get('/copii', ctx.cereInvatatoare, (req, res) => {
    const copii = db
      .prepare(
        `SELECT c.*,
           (SELECT COUNT(*) FROM utilizatori u WHERE u.copil_id = c.id AND u.stare = 'activ') AS parinti,
           (SELECT COUNT(*) FROM utilizatori u WHERE u.copil_id = c.id AND u.stare = 'in_asteptare') AS cereri
         FROM copii c ORDER BY c.activ DESC, c.nume COLLATE NOCASE`
      )
      .all();
    const parinti = db
      .prepare("SELECT * FROM utilizatori WHERE rol = 'parinte' ORDER BY stare, nume COLLATE NOCASE")
      .all();
    res.render('copii', {
      titlu: 'Copii & conturi',
      copii,
      parinti,
      inAsteptare: parinti.filter((p) => p.stare === 'in_asteptare'),
      activi: parinti.filter((p) => p.stare === 'activ'),
    });
  });

  r.post('/api/copil', ctx.cereInvatatoare, (req, res) => {
    const nume = String((req.body && req.body.nume) || '').trim();
    if (nume.length < 2) return res.status(400).json({ ok: false, eroare: 'nume prea scurt' });
    const info = db
      .prepare('INSERT INTO copii(nume, activ, creat_la) VALUES(?,1,?)')
      .run(nume.slice(0, 80), new Date().toISOString());
    res.json({ ok: true, id: info.lastInsertRowid });
  });

  r.post('/api/copil/activ', ctx.cereInvatatoare, (req, res) => {
    const { copilId, activ } = req.body || {};
    const c = db.prepare('SELECT * FROM copii WHERE id = ?').get(Number(copilId));
    if (!c) return res.status(404).json({ ok: false, eroare: 'copil inexistent' });
    db.prepare('UPDATE copii SET activ = ? WHERE id = ?').run(activ ? 1 : 0, c.id);
    res.json({ ok: true });
  });

  r.post('/api/utilizator/aprobare', ctx.cereInvatatoare, (req, res) => {
    const { id, decizie } = req.body || {};
    const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, eroare: 'cont inexistent' });
    if (u.rol !== 'parinte') return res.status(400).json({ ok: false, eroare: 'cont de părinte așteptat' });

    if (decizie === 'respinge') {
      db.prepare('DELETE FROM utilizatori WHERE id = ?').run(u.id);
      return res.json({ ok: true, sters: true });
    }
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM utilizatori WHERE copil_id = ? AND stare = 'activ' AND id != ?")
      .get(u.copil_id, u.id).n;
    if (n >= 2) return res.status(409).json({ ok: false, eroare: 'copilul are deja 2 conturi active' });
    db.prepare("UPDATE utilizatori SET stare = 'activ' WHERE id = ?").run(u.id);
    res.json({ ok: true, sters: false });
  });

  r.post('/api/utilizator/reset-parola', ctx.cereInvatatoare, async (req, res) => {
    const { id } = req.body || {};
    const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, eroare: 'cont inexistent' });
    const parola = auth.parolaTemporara();
    const hash = await auth.hashParola(parola);
    db.prepare('UPDATE utilizatori SET parola_hash = ?, parola_temporara = 1 WHERE id = ?').run(hash, u.id);
    res.json({ ok: true, parola, email: u.email });
  });

  r.post('/api/utilizator/colector', ctx.cereInvatatoare, (req, res) => {
    const { id, colector } = req.body || {};
    const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, eroare: 'cont inexistent' });
    if (u.rol !== 'parinte') return res.status(400).json({ ok: false, eroare: 'doar un părinte poate fi colector' });
    db.prepare('UPDATE utilizatori SET colector = ? WHERE id = ?').run(colector ? 1 : 0, u.id);
    res.json({ ok: true });
  });

  r.post('/api/utilizator/stare', ctx.cereInvatatoare, (req, res) => {
    const { id, stare } = req.body || {};
    if (!['activ', 'dezactivat'].includes(stare)) return res.status(400).json({ ok: false, eroare: 'stare invalidă' });
    const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, eroare: 'cont inexistent' });
    db.prepare('UPDATE utilizatori SET stare = ? WHERE id = ?').run(stare, u.id);
    res.json({ ok: true });
  });

  // setări vizibile în aplicație (tarifele sunt fixe, din config)
  r.get('/setari', ctx.cereInvatatoare, (req, res) => {
    res.render('setari', { titlu: 'Setări', config });
  });
};
