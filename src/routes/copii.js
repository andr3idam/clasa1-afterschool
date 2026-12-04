'use strict';

const auth = require('../auth');
const d = require('../data');

module.exports = function (r, ctx) {
  const { db, bp, h, config } = ctx;

  r.get('/copii', ctx.cereInvatatoare, (req, res) => {
    const copii = db
      .prepare(
        `SELECT c.*,
           (SELECT COUNT(*) FROM utilizatori u WHERE u.copil_id = c.id AND u.stare = 'activ') AS parinti,
           (SELECT COUNT(*) FROM utilizatori u WHERE u.copil_id = c.id AND u.stare = 'in_asteptare') AS cereri,
           (SELECT COUNT(*) FROM utilizatori u WHERE u.copil_id = c.id) AS conturi,
           (SELECT COUNT(*) FROM plati p JOIN facturi f ON f.id = p.factura_id WHERE f.copil_id = c.id) AS plati,
           (SELECT COALESCE(SUM(p.suma), 0) FROM plati p JOIN facturi f ON f.id = p.factura_id WHERE f.copil_id = c.id) AS suma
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
      inactivi: parinti.filter((p) => p.stare === 'dezactivat'),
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

  r.post('/api/copil/sterge', ctx.cereInvatatoare, (req, res) => {
    const { id, confirmare } = req.body || {};
    const c = db.prepare('SELECT * FROM copii WHERE id = ?').get(Number(id));
    if (!c) return res.status(404).json({ ok: false, eroare: 'copil inexistent' });

    const info = db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(p.suma), 0) AS s
         FROM plati p JOIN facturi f ON f.id = p.factura_id WHERE f.copil_id = ?`
      )
      .get(c.id);

    // Fără plăți nu se pierde nimic financiar. Cu plăți, ștergerea ia cu ea istoricul:
    // cerem numele copilului scris de mână, nu doar un „Da" din reflex.
    if (info.n > 0 && String(confirmare || '').trim() !== c.nume.trim()) {
      const cate = info.n === 1 ? 'o plată' : `${info.n} plăți`;
      return res.status(400).json({
        ok: false,
        eroare: `„${c.nume}" are ${cate} în istoric (${info.s.toFixed(2)} lei). Scrie numele copilului ca să confirmi, sau dezactivează-l.`,
      });
    }

    db.transaction(() => {
      db.prepare('DELETE FROM plati WHERE factura_id IN (SELECT id FROM facturi WHERE copil_id = ?)').run(c.id);
      db.prepare('DELETE FROM facturi WHERE copil_id = ?').run(c.id);
      db.prepare('DELETE FROM prezenta WHERE copil_id = ?').run(c.id);
      db.prepare('DELETE FROM utilizatori WHERE copil_id = ?').run(c.id);
      db.prepare('DELETE FROM copii WHERE id = ?').run(c.id);
    })();
    res.json({ ok: true, sters: c.nume });
  });

  r.post('/api/copil/activ', ctx.cereInvatatoare, (req, res) => {
    const { copilId, activ } = req.body || {};
    const c = db.prepare('SELECT * FROM copii WHERE id = ?').get(Number(copilId));
    if (!c) return res.status(404).json({ ok: false, eroare: 'copil inexistent' });
    db.prepare('UPDATE copii SET activ = ? WHERE id = ?').run(h.adevar(activ) ? 1 : 0, c.id);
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
    db.prepare(
      'UPDATE utilizatori SET parola_hash = ?, parola_temporara = 1, sesiune_ver = sesiune_ver + 1 WHERE id = ?'
    ).run(hash, u.id);
    res.json({ ok: true, parola, utilizator: u.nume_utilizator });
  });

  // Învățătoarea poate crea direct un cont de părinte, pe numele de familie al copilului.
  r.post('/api/utilizator/creaza', ctx.cereInvatatoare, async (req, res) => {
    const { copilId } = req.body || {};
    const utilizator = String((req.body && req.body.utilizator) || '').trim();
    const nume = String((req.body && req.body.nume) || '').trim();
    const copil = db.prepare('SELECT * FROM copii WHERE id = ? AND activ = 1').get(Number(copilId));
    if (!copil) return res.status(404).json({ ok: false, eroare: 'copil inexistent' });
    if (!/^[a-zA-Z0-9._-]{3,20}$/.test(utilizator)) {
      return res.status(400).json({ ok: false, eroare: 'nume de utilizator: 3–20 caractere (litere, cifre, . _ -)' });
    }
    if (db.prepare('SELECT id FROM utilizatori WHERE nume_utilizator = ?').get(utilizator)) {
      return res.status(409).json({ ok: false, eroare: 'numele de utilizator e luat' });
    }
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM utilizatori WHERE copil_id = ? AND stare = 'activ'")
      .get(copil.id).n;
    if (n >= 2) return res.status(409).json({ ok: false, eroare: 'copilul are deja 2 conturi active' });

    const parola = auth.parolaTemporara();
    const hash = await auth.hashParola(parola);
    db.prepare(
      `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, parola_temporara, creat_la)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(utilizator, hash, nume || copil.nume, 'parinte', copil.id, 'activ', 1, new Date().toISOString());
    res.json({ ok: true, utilizator, parola });
  });

  r.post('/api/utilizator/colector', ctx.cereInvatatoare, (req, res) => {
    const { id, colector } = req.body || {};
    const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, eroare: 'cont inexistent' });
    if (u.rol !== 'parinte') return res.status(400).json({ ok: false, eroare: 'doar un părinte poate fi colector' });
    db.prepare('UPDATE utilizatori SET colector = ? WHERE id = ?').run(h.adevar(colector) ? 1 : 0, u.id);
    res.json({ ok: true });
  });

  r.post('/api/utilizator/stare', ctx.cereInvatatoare, (req, res) => {
    const { id, stare } = req.body || {};
    if (!['activ', 'dezactivat'].includes(stare)) return res.status(400).json({ ok: false, eroare: 'stare invalidă' });
    const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(Number(id));
    if (!u) return res.status(404).json({ ok: false, eroare: 'cont inexistent' });
    // dezactivarea scoate și sesiunile: o reactivare ulterioară cere o autentificare nouă
    db.prepare(
      'UPDATE utilizatori SET stare = ?, sesiune_ver = sesiune_ver + (CASE WHEN ? = \'dezactivat\' THEN 1 ELSE 0 END) WHERE id = ?'
    ).run(stare, stare, u.id);
    res.json({ ok: true });
  });

  r.post('/api/utilizator/sterge', ctx.cereInvatatoare, (req, res) => {
    const id = Number((req.body || {}).id);
    const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(id);
    if (!u) return res.status(404).json({ ok: false, eroare: 'cont inexistent' });
    if (u.rol === 'invatatoare') {
      return res.status(400).json({ ok: false, eroare: 'contul învățătoarei nu se poate șterge' });
    }
    // Plățile rămân: `marcat_de_nume` a fost scris la fiecare plată, deci istoricul păstrează
    // „cine a marcat" și după ce contul dispare. Ștergem doar legătura cu rândul de utilizator.
    db.transaction(() => {
      db.prepare('UPDATE plati SET marcat_de = NULL WHERE marcat_de = ?').run(u.id);
      db.prepare('DELETE FROM utilizatori WHERE id = ?').run(u.id);
    })();
    res.json({ ok: true, sters: u.nume_utilizator });
  });

  // setări vizibile în aplicație (tarifele sunt fixe, din config)
  r.get('/setari', ctx.cereInvatatoare, (req, res) => {
    const anCurent = require('../calendar').anScolarPentru(ctx.h.aziISO(ctx.clock())) || '2026-2027';
    res.render('setari', { titlu: 'Setări', config, calendar: d.calendarCuStare(db, anCurent) });
  });
};
