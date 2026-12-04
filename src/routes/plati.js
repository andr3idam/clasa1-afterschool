'use strict';

const d = require('../data');
const { rest, resturi, sumePeCategorii } = require('../calc');
const { textRezumat } = require('../rezumat');

module.exports = function (r, ctx) {
  const { db, config, h } = ctx;

  r.get('/plati', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    if (ctx.lunaFacturabila(luna)) d.asiguraFacturiProvizorii(db, config, luna, ctx.clock());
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

  /**
   * Textul de lipit în grupul de WhatsApp. Doar învățătoarea și părintele colector:
   * conține sumele tuturor copiilor. Nu atinge nimic în baza de date.
   */
  r.get('/api/rezumat', (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, eroare: 'neautentificat' });
    const esteInvatatoare = req.user.rol === 'invatatoare';
    const esteColector = req.user.rol === 'parinte' && !!req.user.colector;
    if (!esteInvatatoare && !esteColector) return res.status(403).json({ ok: false, eroare: 'interzis' });

    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    if (!ctx.lunaFacturabila(luna)) return res.status(400).json({ ok: false, eroare: 'luna nu se poate factura' });

    const stare = d.stareLuna(db, config, luna, ctx.clock());
    const text = textRezumat({
      randuri: stare.randuri,
      titlu: [ctx.marca && ctx.marca.titlu, ctx.marca && ctx.marca.clasa, ctx.marca && ctx.marca.nume]
        .filter(Boolean)
        .join(' '),
      numeLuna: h.numeLuna(luna),
      inchisa: stare.inchisa,
    });
    res.json({ ok: true, luna, text });
  });

  r.post('/api/plata', (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, eroare: 'neautentificat' });
    if (!['invatatoare', 'parinte'].includes(req.user.rol)) return res.status(403).json({ ok: false, eroare: 'interzis' });

    const { facturaId, suma, metoda, motiv, categorie } = req.body || {};
    const metodaCeruta = metoda === 'transfer' ? 'transfer' : 'cash';
    const categorieCeruta = categorie === 'masa' ? 'masa' : 'invatatoare';
    const sumaN = Number(suma);
    if (!Number.isFinite(sumaN) || sumaN === 0) return res.status(400).json({ ok: false, eroare: 'sumă invalidă' });

    if (req.user.rol === 'invatatoare') {
      if (metodaCeruta !== 'cash' || categorieCeruta !== 'invatatoare') {
        return res.status(403).json({
          ok: false,
          eroare: 'învățătoarea înregistrează doar cash pe afterschool; masa se plătește prin transfer către părintele colector',
        });
      }
    }
    if (req.user.rol === 'parinte') {
      if (!req.user.colector) return res.status(403).json({ ok: false, eroare: 'doar părintele colector marchează transferuri' });
      if (metodaCeruta !== 'transfer' || categorieCeruta !== 'masa') {
        return res.status(403).json({ ok: false, eroare: 'colectorul marchează doar transferuri pentru masă' });
      }
    }

    const f = db
      .prepare(
        `SELECT f.*, c.nume, (SELECT inchisa FROM luni WHERE luna = f.luna) AS inchisa
         FROM facturi f JOIN copii c ON c.id = f.copil_id WHERE f.id = ?`
      )
      .get(Number(facturaId));
    if (!f) return res.status(404).json({ ok: false, eroare: 'factura nu există' });
    // se poate plăti și pe o lună deschisă (factura provizorie), cât timp există factura
    if (!f.inchisa && !ctx.lunaFacturabila(f.luna)) {
      return res.status(409).json({ ok: false, eroare: 'luna nu se poate plăti (e în viitor sau înainte de începutul clasei)' });
    }
    if (!f.inchisa && !f.provizoriu) {
      return res.status(409).json({ ok: false, eroare: 'luna nu e închisă; deschide ecranul Plăți pentru a pregăti facturile' });
    }

    const plati = d.platiFactura(db, f.id);
    const r = resturi(f.total_afterschool, f.total_mancare, plati);
    const restAcum = categorieCeruta === 'masa' ? r.restMasa : r.restInvatatoare;
    const eticheta = categorieCeruta === 'masa' ? 'masa' : 'afterschool';

    if (sumaN > 0 && sumaN > restAcum + 0.005) {
      return res.status(400).json({ ok: false, eroare: `suma depășește restul de ${restAcum.toFixed(2)} lei la ${eticheta}` });
    }
    if (sumaN < 0) {
      if (!motiv || String(motiv).trim().length < 3) {
        return res.status(400).json({ ok: false, eroare: 'corecția are nevoie de motiv' });
      }
      const platitCategoria = sumePeCategorii(plati)[categorieCeruta];
      if (Math.abs(sumaN) > platitCategoria + 0.005) {
        return res.status(400).json({ ok: false, eroare: 'corecția depășește ce s-a încasat la ' + eticheta });
      }
    }

    db.prepare(
      `INSERT INTO plati(factura_id, suma, metoda, categorie, motiv, marcat_de, marcat_de_nume, marcata_la)
       VALUES(?,?,?,?,?,?,?,?)`
    ).run(
      f.id,
      sumaN,
      metodaCeruta,
      categorieCeruta,
      motiv ? String(motiv).slice(0, 200) : null,
      req.user.id,
      req.user.nume || req.user.nume_utilizator || null,
      ctx.clock().toISOString()
    );

    const dupa = d.platiFactura(db, f.id);
    const rDupa = resturi(f.total_afterschool, f.total_mancare, dupa);
    res.json({
      ok: true,
      categorie: categorieCeruta,
      total: f.total,
      totalAfterschool: f.total_afterschool,
      totalMancare: f.total_mancare,
      platit: dupa.reduce((a, p) => a + p.suma, 0),
      rest: rest(f.total, dupa),
      ...rDupa,
    });
  });
};
