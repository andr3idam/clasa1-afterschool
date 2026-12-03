'use strict';

const d = require('../data');
const { rest } = require('../calc');

module.exports = function (r, ctx) {
  const { db, config, h } = ctx;

  r.get('/plati', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    const stare = d.stareLuna(db, config, luna, ctx.clock());
    const colectori = db
      .prepare("SELECT id, nume FROM utilizatori WHERE colector = 1 AND stare = 'activ'")
      .all();
    res.render('plati', {
      titlu: 'Plăți',
      stare,
      numeLuna: h.numeLuna(luna),
      colectori,
      vecina: { trecut: h.vecinaLuna(luna, -1), viitor: h.vecinaLuna(luna, 1) },
    });
  });

  r.post('/api/plata', (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, eroare: 'neautentificat' });
    if (!['invatatoare', 'parinte'].includes(req.user.rol)) return res.status(403).json({ ok: false, eroare: 'interzis' });

    const { facturaId, suma, metoda, motiv } = req.body || {};
    const metodaCeruta = metoda === 'transfer' ? 'transfer' : 'cash';
    const sumaN = Number(suma);
    if (!Number.isFinite(sumaN) || sumaN === 0) return res.status(400).json({ ok: false, eroare: 'sumă invalidă' });

    if (req.user.rol === 'invatatoare' && metodaCeruta !== 'cash') {
      return res.status(403).json({ ok: false, eroare: 'învățătoarea înregistrează doar cash' });
    }
    if (req.user.rol === 'parinte') {
      if (!req.user.colector) return res.status(403).json({ ok: false, eroare: 'doar părintele colector marchează transferuri' });
      if (metodaCeruta !== 'transfer') return res.status(403).json({ ok: false, eroare: 'colectorul marchează doar transferuri' });
    }

    const f = db
      .prepare(
        `SELECT f.*, c.nume, (SELECT inchisa FROM luni WHERE luna = f.luna) AS inchisa
         FROM facturi f JOIN copii c ON c.id = f.copil_id WHERE f.id = ?`
      )
      .get(Number(facturaId));
    if (!f) return res.status(404).json({ ok: false, eroare: 'factura nu există' });
    if (!f.inchisa) return res.status(409).json({ ok: false, eroare: 'luna nu e închisă' });

    const plati = d.platiFactura(db, f.id);
    const restAcum = rest(f.total, plati);

    if (sumaN > 0 && sumaN > restAcum + 0.005) {
      return res.status(400).json({ ok: false, eroare: `suma depășește restul de ${restAcum.toFixed(2)} lei` });
    }
    if (sumaN < 0) {
      if (!motiv || String(motiv).trim().length < 3) {
        return res.status(400).json({ ok: false, eroare: 'corecția are nevoie de motiv' });
      }
      const platit = plati.reduce((a, p) => a + p.suma, 0);
      if (Math.abs(sumaN) > platit + 0.005) {
        return res.status(400).json({ ok: false, eroare: 'corecția depășește ce s-a încasat' });
      }
    }

    db.prepare(
      `INSERT INTO plati(factura_id, suma, metoda, motiv, marcat_de, marcata_la) VALUES(?,?,?,?,?,?)`
    ).run(f.id, sumaN, metodaCeruta, motiv ? String(motiv).slice(0, 200) : null, req.user.id, new Date().toISOString());

    const dupa = d.platiFactura(db, f.id);
    res.json({
      ok: true,
      total: f.total,
      platit: dupa.reduce((a, p) => a + p.suma, 0),
      rest: rest(f.total, dupa),
    });
  });
};
