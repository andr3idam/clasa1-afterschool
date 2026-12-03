'use strict';

const d = require('../data');
const { lunaInchisa } = require('./azi');

module.exports = function (r, ctx) {
  const { db, config, bp, h } = ctx;

  r.get('/facturi', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    const stare = d.stareLuna(db, config, luna, ctx.clock());
    res.render('facturi', {
      titlu: 'Facturi',
      stare,
      numeLuna: h.numeLuna(luna),
      vecina: { trecut: h.vecinaLuna(luna, -1), viitor: h.vecinaLuna(luna, 1) },
      lunaCurenta: h.lunaCurenta(ctx.clock()),
      zileRamase: d.zileRamase(db, luna, ctx.clock()).length,
      platiLuna: stare.randuri.reduce((n, r) => n + ((r.plati && r.plati.length) || 0), 0),
    });
  });

  r.get('/facturi/print', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    const stare = d.stareLuna(db, config, luna, ctx.clock());
    res.render('print', { titlu: 'Raport', stare, numeLuna: h.numeLuna(luna), config });
  });

  r.post('/api/inchide-luna', ctx.cereInvatatoare, (req, res) => {
    const luna = req.body && req.body.luna;
    if (!h.eLuna(luna)) return res.status(400).json({ ok: false, eroare: 'lună invalidă' });
    if (!ctx.lunaFacturabila(luna)) {
      return res.status(400).json({
        ok: false,
        eroare: `se pot închide doar lunile de la ${h.numeLuna(config.primaLuna)} până la luna curentă`,
      });
    }
    const ramase = d.zileRamase(db, luna, ctx.clock());
    if (ramase.length && !h.adevar(req.body.confirmaZileRamase)) {
      return res.status(409).json({ ok: false, eroare: 'zile-ramase', zileRamase: ramase.length });
    }
    const rez = d.inchideLuna(db, config, luna, req.user.id, ctx.clock());
    res.json({ ok: true, deja: rez.deja, totaluri: rez.stare.totaluri, zileNenotate: rez.stare.zileNenotate });
  });

  r.post('/api/redeschide-luna', ctx.cereInvatatoare, (req, res) => {
    const luna = req.body && req.body.luna;
    if (!h.eLuna(luna)) return res.status(400).json({ ok: false, eroare: 'lună invalidă' });
    const rez = d.redeschideLuna(db, luna);
    if (!rez.ok) return res.status(409).json({ ok: false, eroare: rez.motiv });
    res.json({ ok: true, plati: rez.plati });
  });

  // Resetează luna: șterge tot ce ține de ea. Confirmarea = luna scrisă de mână (AAAA-LL).
  r.post('/api/reseteaza-luna', ctx.cereInvatatoare, (req, res) => {
    const luna = req.body && req.body.luna;
    if (!h.eLuna(luna)) return res.status(400).json({ ok: false, eroare: 'lună invalidă' });
    if (String((req.body && req.body.confirmare) || '').trim() !== luna) {
      return res.status(400).json({ ok: false, eroare: `scrie ${luna} ca să confirmi` });
    }
    const rez = d.reseteazaLuna(db, luna, req.user.id);
    console.log(`[clasa1] luna ${luna} resetată de ${req.user.nume_utilizator}:`, JSON.stringify(rez.sterse), rez.copie || '');
    res.json({ ok: true, ...rez });
  });

  // compat: /api/plati listă rapidă pentru ecranul de plăți
  r.get('/api/stare-luna', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    res.json({ ok: true, stare: d.stareLuna(db, config, luna, ctx.clock()) });
  });

  // evidența zilelor lipsă, utilă înainte de închidere
  r.get('/api/zile-nenotate', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    const { nenotate } = d.zileLuniiPentruCalcul(db, luna, ctx.clock());
    res.json({ ok: true, luna, nenotate });
  });

  // folosit doar ca verificare rapidă a stării de închidere
  r.get('/api/luna-inchisa', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    res.json({ ok: true, luna, inchisa: lunaInchisa(db, luna + '-01') });
  });
};
