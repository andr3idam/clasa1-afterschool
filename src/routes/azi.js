'use strict';

const d = require('../data');

function lunaInchisa(db, data) {
  const l = db.prepare('SELECT inchisa FROM luni WHERE luna = ?').get(String(data).slice(0, 7));
  return !!(l && l.inchisa);
}

/** Zi liberă din calendarul școlar, pe care învățătoarea nu a deblocat-o: nu se notează. */
function ziBlocata(db, data) {
  const info = d.ziInfo(db, data);
  return info.blocata && info.scoala === 0;
}

function vecine(data) {
  const a = new Date(data + 'T12:00:00Z');
  const b = new Date(data + 'T12:00:00Z');
  a.setUTCDate(a.getUTCDate() - 1);
  b.setUTCDate(b.getUTCDate() + 1);
  return { anterior: a.toISOString().slice(0, 10), urmator: b.toISOString().slice(0, 10) };
}

function contor(db, data) {
  const copii = d.listaCopii(db);
  const pm = d.mapaPrezenta(db, data);
  let prezenti = 0;
  let portii = 0;
  for (const c of copii) {
    const p = pm.get(c.id) || { prezent: 1, comanda: 0 };
    if (p.prezent) {
      prezenti++;
      if (p.comanda) portii++;
    }
  }
  return { prezenti, portii, copii: copii.length };
}

module.exports = function (r, ctx) {
  const { db, bp, h } = ctx;

  r.get('/azi', ctx.cereInvatatoare, (req, res) => {
    const azi = h.aziISO(ctx.clock());
    const data = h.eData(req.query.data) ? req.query.data : azi;
    const zi = d.ziInfo(db, data);
    const pm = d.mapaPrezenta(db, data);
    const randuri = d.listaCopii(db).map((c) => {
      const p = pm.get(c.id) || { prezent: 1, comanda: 0 };
      return { copil: c, prezent: p.prezent, comanda: p.comanda };
    });
    const c = contor(db, data);
    const luna = data.slice(0, 7);
    const v = vecine(data);
    res.render('azi', {
      titlu: 'Azi',
      data,
      zi,
      randuri,
      contorZi: c,
      esteAzi: data === azi,
      lunaInchisa: lunaInchisa(db, data),
      dataAzi: azi,
      afiseazaData: h.formateazaData(data),
      numeZi: h.numeZi(data),
      anterior: v.anterior,
      urmator: v.urmator,
    });
  });

  r.post('/api/azi', ctx.cereInvatatoare, (req, res) => {
    const { data, copilId, camp, valoare } = req.body || {};
    if (!h.eData(data)) return res.status(400).json({ ok: false, eroare: 'dată invalidă' });
    if (!['prezent', 'comanda'].includes(camp)) return res.status(400).json({ ok: false, eroare: 'câmp invalid' });
    if (lunaInchisa(db, data)) return res.status(409).json({ ok: false, eroare: 'luna e închisă' });
    if (ziBlocata(db, data)) {
      return res.status(409).json({ ok: false, eroare: 'zi liberă în calendarul școlar — deblocheaz-o mai întâi' });
    }
    const copil = db.prepare('SELECT * FROM copii WHERE id = ? AND activ = 1').get(Number(copilId));
    if (!copil) return res.status(404).json({ ok: false, eroare: 'copil inexistent' });

    const cur = d.citesteZi(db, copil.id, data);
    cur[camp] = h.adevar(valoare) ? 1 : 0;
    d.scrieZi(db, copil.id, data, cur);

    let avertisment = null;
    if (cur.comanda && !cur.prezent) avertisment = 'comandă pe zi absentă — nu se taxează';

    res.json({ ok: true, ...cur, avertisment, contor: contor(db, data) });
  });

  r.post('/api/azi/bulk', ctx.cereInvatatoare, (req, res) => {
    const { data, prezent } = req.body || {};
    if (!h.eData(data)) return res.status(400).json({ ok: false, eroare: 'dată invalidă' });
    if (lunaInchisa(db, data)) return res.status(409).json({ ok: false, eroare: 'luna e închisă' });
    if (ziBlocata(db, data)) {
      return res.status(409).json({ ok: false, eroare: 'zi liberă în calendarul școlar — deblocheaz-o mai întâi' });
    }
    const tx = db.transaction(() => {
      for (const c of d.listaCopii(db)) {
        const cur = d.citesteZi(db, c.id, data);
        cur.prezent = prezent ? 1 : 0;
        d.scrieZi(db, c.id, data, cur);
      }
    });
    tx();
    res.json({ ok: true, contor: contor(db, data) });
  });

  r.post('/api/meniu', ctx.cereInvatatoare, (req, res) => {
    const { data, meniu } = req.body || {};
    if (!h.eData(data)) return res.status(400).json({ ok: false, eroare: 'dată invalidă' });
    if (lunaInchisa(db, data)) return res.status(409).json({ ok: false, eroare: 'luna e închisă' });
    d.seteazaMeniu(db, data, String(meniu || '').slice(0, 300), req.user.id);
    res.json({ ok: true });
  });

  r.post('/api/zi', ctx.cereInvatatoare, (req, res) => {
    const { data, scoala } = req.body || {};
    if (!h.eData(data)) return res.status(400).json({ ok: false, eroare: 'dată invalidă' });
    if (lunaInchisa(db, data)) return res.status(409).json({ ok: false, eroare: 'luna e închisă' });
    const valoareScoala = h.adevar(scoala) ? 1 : 0;
    d.seteazaZi(db, data, { scoala: valoareScoala }, req.user.id);
    res.json({ ok: true, scoala: valoareScoala, contor: contor(db, data) });
  });

  r.get('/luna', ctx.cereInvatatoare, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    const azi = h.aziISO(ctx.clock());
    const notate = new Map(db.prepare('SELECT * FROM zile WHERE data LIKE ?').all(luna + '-%').map((z) => [z.data, z]));
    const cnt = new Map();
    for (const row of db.prepare('SELECT data, SUM(comanda) AS p FROM prezenta WHERE data LIKE ? GROUP BY data').all(luna + '-%')) {
      cnt.set(row.data, row.p);
    }
    const zile = h.zileleLunii(luna).map((data) => {
      const z = notate.get(data);
      const info = d.ziInfo(db, data);
      return {
        data,
        zi: h.ziSaptamana(data),
        numar: Number(data.slice(8, 10)),
        scoala: info.scoala,
        notata: !!z,
        portii: cnt.get(data) || 0,
        viitoare: data > azi,
        azi: data === azi,
        descriere: info.descriere,
        dinCalendar: info.blocata,
        weekend: info.weekend,
      };
    });
    const l = db.prepare('SELECT * FROM luni WHERE luna = ?').get(luna);
    res.render('luna', {
      titlu: 'Luna',
      luna,
      numeLuna: h.numeLuna(luna),
      zile,
      inchisa: !!(l && l.inchisa),
      vecina: { trecut: h.vecinaLuna(luna, -1), viitor: h.vecinaLuna(luna, 1) },
      lunaCurenta: h.lunaCurenta(ctx.clock()),
    });
  });

  // ---- variante de formular (funcționează și fără JS) ----
  r.post('/azi/toggle', ctx.cereInvatatoare, (req, res) => {
    const { data, copilId, a } = req.body || {};
    if (!h.eData(data)) return res.status(400).send('dată invalidă');
    if (lunaInchisa(db, data)) return res.status(409).send('Luna e închisă. Redeschide luna din Facturi.');
    if (ziBlocata(db, data)) return res.status(409).send('Zi liberă în calendarul școlar. Deblocheaz-o din ecranul „Azi" dacă totuși ați ținut program.');
    const copil = db.prepare('SELECT * FROM copii WHERE id = ? AND activ = 1').get(Number(copilId));
    if (!copil) return res.status(404).send('copil inexistent');
    const cur = d.citesteZi(db, copil.id, data);
    if (a === 'comanda') cur.comanda = cur.comanda ? 0 : 1;
    else cur.prezent = cur.prezent ? 0 : 1;
    d.scrieZi(db, copil.id, data, cur);
    res.redirect(bp + '/azi?data=' + encodeURIComponent(data));
  });

  r.post('/azi/bulk', ctx.cereInvatatoare, (req, res) => {
    const { data, prezent } = req.body || {};
    if (!h.eData(data)) return res.status(400).send('dată invalidă');
    if (lunaInchisa(db, data)) return res.status(409).send('Luna e închisă.');
    if (ziBlocata(db, data)) return res.status(409).send('Zi liberă în calendarul școlar.');
    const tx = db.transaction(() => {
      for (const c of d.listaCopii(db)) {
        const cur = d.citesteZi(db, c.id, data);
        cur.prezent = h.adevar(prezent) ? 1 : 0;
        d.scrieZi(db, c.id, data, cur);
      }
    });
    tx();
    res.redirect(bp + '/azi?data=' + encodeURIComponent(data));
  });

  r.post('/azi/meniu', ctx.cereInvatatoare, (req, res) => {
    const { data, meniu } = req.body || {};
    if (!h.eData(data)) return res.status(400).send('dată invalidă');
    if (lunaInchisa(db, data)) return res.status(409).send('Luna e închisă.');
    d.seteazaMeniu(db, data, String(meniu || '').slice(0, 300), req.user.id);
    res.redirect(bp + '/azi?data=' + encodeURIComponent(data));
  });

  r.post('/azi/zi', ctx.cereInvatatoare, (req, res) => {
    const { data, scoala } = req.body || {};
    if (!h.eData(data)) return res.status(400).send('dată invalidă');
    if (lunaInchisa(db, data)) return res.status(409).send('Luna e închisă.');
    d.seteazaZi(db, data, { scoala: h.adevar(scoala) }, req.user.id);
    res.redirect(bp + '/azi?data=' + encodeURIComponent(data));
  });
};

module.exports.lunaInchisa = lunaInchisa;
