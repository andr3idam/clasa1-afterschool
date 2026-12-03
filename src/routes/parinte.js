'use strict';

const d = require('../data');
const { rot } = require('../calc');

function detaliiZile(db, config, copilId, luna, acum = new Date()) {
  const azi = require('../helpers').aziISO(acum);
  const h = require('../helpers');
  const d = require('../data');
  const esteCurenta = luna === azi.slice(0, 7);
  const pm = new Map(
    db.prepare('SELECT * FROM prezenta WHERE copil_id = ? AND data LIKE ?').all(copilId, luna + '-%').map((r) => [r.data, r])
  );
  const out = [];
  for (const data of h.zileleLunii(luna)) {
    if (esteCurenta && data > azi) break;
    const scoala = d.scoalaImplicita(db, data);
    const p = pm.get(data) || { prezent: 1, comanda: 0 };
    if (!scoala) {
      out.push({ data, libera: true, cost: 0, costAfterschool: 0, costMasa: 0 });
      continue;
    }
    const engleza = p.prezent && h.ziSaptamana(data) === Number(config.ziEngleza) ? Number(config.pretEnglezaLectie) || 0 : 0;
    const costAfterschool = p.prezent ? rot(Number(config.tarifAfterschoolZi) + engleza) : 0;
    const costMasa = p.prezent && p.comanda ? rot(Number(config.pretMasaZi)) : 0;
    out.push({
      data,
      libera: false,
      prezent: p.prezent,
      comanda: p.comanda,
      costAfterschool,
      costMasa,
      engleza: engleza > 0,
      cost: rot(costAfterschool + costMasa),
    });
  }
  return out;
}

module.exports = function (r, ctx) {
  const { db, config, bp, h } = ctx;

  r.get('/parinte', ctx.cereParinte, (req, res) => {
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    const copil = db.prepare('SELECT * FROM copii WHERE id = ?').get(req.user.copil_id);
    if (!copil) {
      return res.render('parinte', {
        titlu: 'Copilul meu',
        copil: null,
        luna,
        numeLuna: h.numeLuna(luna),
        rand: null,
        zile: [],
        totalCurent: 0,
        vecina: { trecut: h.vecinaLuna(luna, -1), viitor: h.vecinaLuna(luna, 1) },
      });
    }
    const stare = d.stareLuna(db, config, luna, ctx.clock());
    const rand = stare.randuri.find((x) => x.copil_id === copil.id) || null;
    const zile = detaliiZile(db, config, copil.id, luna, ctx.clock());
    const totalCurent = rot(zile.reduce((a, z) => a + (z.cost || 0), 0));
    const totalAfterschoolCurent = rot(zile.reduce((a, z) => a + (z.costAfterschool || 0), 0));
    const totalMancareCurent = rot(zile.reduce((a, z) => a + (z.costMasa || 0), 0));
    res.render('parinte', {
      titlu: 'Copilul meu',
      copil,
      luna,
      numeLuna: h.numeLuna(luna),
      rand,
      stare,
      zile,
      totalCurent,
      totalAfterschoolCurent,
      totalMancareCurent,
      vecina: { trecut: h.vecinaLuna(luna, -1), viitor: h.vecinaLuna(luna, 1) },
      esteLunaCurenta: luna === h.lunaCurenta(ctx.clock()),
    });
  });

  r.get('/clasa', ctx.cereParinte, (req, res) => {
    if (!req.user.colector) return res.status(403).send('Doar părintele colector vede raportul clasei.');
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    if (ctx.lunaFacturabila(luna)) d.asiguraFacturiProvizorii(db, config, luna, ctx.clock());
    const stare = d.stareLuna(db, config, luna, ctx.clock());
    res.render('clasa', {
      titlu: 'Raportul clasei',
      stare,
      numeLuna: h.numeLuna(luna),
      vecina: { trecut: h.vecinaLuna(luna, -1), viitor: h.vecinaLuna(luna, 1) },
    });
  });

  r.get('/clasa/print', ctx.cereParinte, (req, res) => {
    if (!req.user.colector) return res.status(403).send('Doar părintele colector vede raportul clasei.');
    const luna = h.eLuna(req.query.luna) ? req.query.luna : h.lunaCurenta(ctx.clock());
    if (ctx.lunaFacturabila(luna)) d.asiguraFacturiProvizorii(db, config, luna, ctx.clock());
    const stare = d.stareLuna(db, config, luna, ctx.clock());
    res.render('print', { titlu: 'Raport', stare, numeLuna: h.numeLuna(luna), config });
  });
};

module.exports.detaliiZile = detaliiZile;
