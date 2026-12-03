'use strict';

const { calculeazaFactura, platitTotal, rest, rot, resturi } = require('./calc');
const h = require('./helpers');

function listaCopii(db, { doarActivi = true } = {}) {
  const sql = doarActivi
    ? 'SELECT * FROM copii WHERE activ = 1 ORDER BY nume COLLATE NOCASE'
    : 'SELECT * FROM copii ORDER BY activ DESC, nume COLLATE NOCASE';
  return db.prepare(sql).all();
}

/** Ziua: scoala implicit (luni-vineri), meniu, dacă a fost notată explicit. */
function ziInfo(db, data) {
  const z = db.prepare('SELECT * FROM zile WHERE data = ?').get(data);
  return {
    data,
    scoala: z ? z.scoala : h.scoalaImplicit(data),
    meniu: z ? z.meniu || '' : '',
    notata: !!z,
  };
}

function mapaPrezenta(db, data) {
  const rows = db.prepare('SELECT * FROM prezenta WHERE data = ?').all(data);
  const m = new Map();
  for (const r of rows) m.set(r.copil_id, { prezent: r.prezent, comanda: r.comanda });
  return m;
}

function citesteZi(db, copilId, data) {
  const p = db.prepare('SELECT * FROM prezenta WHERE copil_id = ? AND data = ?').get(copilId, data);
  return p ? { prezent: p.prezent, comanda: p.comanda } : { prezent: 1, comanda: 0 };
}

function scrieZi(db, copilId, data, { prezent, comanda }) {
  db.prepare(
    `INSERT INTO prezenta(copil_id, data, prezent, comanda) VALUES(?,?,?,?)
     ON CONFLICT(copil_id, data) DO UPDATE SET prezent = excluded.prezent, comanda = excluded.comanda`
  ).run(copilId, data, prezent ? 1 : 0, comanda ? 1 : 0);
}

function seteazaZi(db, data, camp, valoare, userId) {
  const info = ziInfo(db, data);
  const nou = { scoala: info.scoala, meniu: info.meniu };
  if (camp === 'scoala') nou.scoala = valoare ? 1 : 0;
  db.prepare(
    `INSERT INTO zile(data, scoala, meniu, notat_de, notat_la) VALUES(?,?,?,?,?)
     ON CONFLICT(data) DO UPDATE SET scoala = excluded.scoala, meniu = excluded.meniu,
       notat_de = excluded.notat_de, notat_la = excluded.notat_la`
  ).run(data, nou.scoala ? 1 : 0, nou.meniu || null, userId || null, new Date().toISOString());
}

function seteazaMeniu(db, data, meniu, userId) {
  const info = ziInfo(db, data);
  db.prepare(
    `INSERT INTO zile(data, scoala, meniu, notat_de, notat_la) VALUES(?,?,?,?,?)
     ON CONFLICT(data) DO UPDATE SET meniu = excluded.meniu, notat_de = excluded.notat_de, notat_la = excluded.notat_la`
  ).run(data, info.scoala ? 1 : 0, meniu || null, userId || null, new Date().toISOString());
}

/** Zilele lunii care intră în calcul + cele cu program dar fără nicio notare. */
function zileLuniiPentruCalcul(db, luna, acum = new Date()) {
  const azi = h.aziISO(acum);
  const esteCurenta = luna === azi.slice(0, 7);
  const notate = new Map(db.prepare('SELECT * FROM zile').all().map((z) => [z.data, z]));
  const incluse = [];
  const nenotate = [];
  for (const d of h.zileleLunii(luna)) {
    if (esteCurenta && d > azi) break;
    const z = notate.get(d);
    const scoala = z ? z.scoala : h.scoalaImplicit(d);
    if (!scoala) continue;
    incluse.push(d);
    if (!z) nenotate.push(d);
  }
  return { incluse, nenotate };
}

function platiFactura(db, facturaId) {
  return db
    .prepare(
      `SELECT p.*, u.nume AS autor FROM plati p
       LEFT JOIN utilizatori u ON u.id = p.marcat_de
       WHERE p.factura_id = ? ORDER BY p.marcata_la`
    )
    .all(facturaId);
}

/**
 * Starea unei luni: dacă e închisă, citește facturile înghețate;
 * altfel calculează în timp real din prezență.
 */
function stareLuna(db, cfg, luna, acum = new Date()) {
  const l = db.prepare('SELECT * FROM luni WHERE luna = ?').get(luna);
  const inchisa = !!(l && l.inchisa);

  const cuPlati = (f) => {
    const plati = platiFactura(db, f.id);
    const platit = platitTotal(plati);
    return {
      ...f,
      plati,
      platit,
      rest: rest(f.total, plati),
      ...resturi(f.totalAfterschool, f.totalMancare, plati),
    };
  };

  if (inchisa) {
    const randuri = db
      .prepare(
        `SELECT f.*, c.nume, c.activ FROM facturi f JOIN copii c ON c.id = f.copil_id
         WHERE f.luna = ? ORDER BY c.nume COLLATE NOCASE`
      )
      .all(luna)
      .map((f) =>
        cuPlati({
          id: f.id,
          luna: f.luna,
          copil_id: f.copil_id,
          nume: f.nume,
          activ: f.activ,
          zilePrezente: f.zile_prezente,
          portii: f.portii,
          absenteCuComanda: 0,
          totalAfterschool: f.total_afterschool,
          totalMancare: f.total_mancare,
          total: f.total,
          generata_la: f.generata_la,
        })
      );
    return {
      luna,
      inchisa: true,
      inchisa_la: l.inchisa_la,
      randuri,
      zileIncluse: [],
      zileNenotate: [],
      totaluri: totaluri(randuri),
    };
  }

  const { incluse, nenotate } = zileLuniiPentruCalcul(db, luna, acum);
  const copii = listaCopii(db);
  const prez = db.prepare('SELECT * FROM prezenta WHERE data LIKE ?').all(luna + '-%');
  const pm = new Map(prez.map((p) => [p.copil_id + '|' + p.data, p]));

  const randuri = copii.map((c) => {
    const zile = incluse.map((d) => {
      const p = pm.get(c.id + '|' + d);
      return { data: d, scoala: 1, prezent: p ? p.prezent : 1, comanda: p ? p.comanda : 0 };
    });
    const calc = calculeazaFactura(zile, cfg.tarifAfterschoolZi, cfg.pretMasaZi);
    const id = db.prepare('SELECT id FROM facturi WHERE luna = ? AND copil_id = ?').get(luna, c.id);
    const plati = id ? platiFactura(db, id.id) : [];
    const platit = platitTotal(plati);
    return {
      id: id ? id.id : null,
      luna,
      copil_id: c.id,
      nume: c.nume,
      activ: c.activ,
      ...calc,
      plati,
      platit,
      rest: rest(calc.total, plati),
      ...resturi(calc.totalAfterschool, calc.totalMancare, plati),
    };
  });

  return { luna, inchisa: false, randuri, zileIncluse: incluse, zileNenotate: nenotate, totaluri: totaluri(randuri) };
}

function totaluri(randuri) {
  const t = {
    total: 0, platit: 0, rest: 0, zilePrezente: 0, portii: 0, copii: randuri.length,
    totalInvatatoare: 0, totalMasa: 0,
    platitInvatatoare: 0, platitMasa: 0,
    restInvatatoare: 0, restMasa: 0,
  };
  for (const r of randuri) {
    t.total = rot(t.total + r.total);
    t.platit = rot(t.platit + (r.platit || 0));
    t.rest = rot(t.rest + (r.rest || 0));
    t.zilePrezente += r.zilePrezente;
    t.portii += r.portii;
    t.totalInvatatoare = rot(t.totalInvatatoare + (r.totalAfterschool || 0));
    t.totalMasa = rot(t.totalMasa + (r.totalMancare || 0));
    t.platitInvatatoare = rot(t.platitInvatatoare + (r.platitInvatatoare || 0));
    t.platitMasa = rot(t.platitMasa + (r.platitMasa || 0));
    t.restInvatatoare = rot(t.restInvatatoare + (r.restInvatatoare || 0));
    t.restMasa = rot(t.restMasa + (r.restMasa || 0));
  }
  return t;
}

/** Închide luna: generează/actualizează facturile și îngheață. */
function inchideLuna(db, cfg, luna, userId, acum = new Date()) {
  const stare = stareLuna(db, cfg, luna, acum);
  if (stare.inchisa) return { deja: true, stare };
  const tx = db.transaction(() => {
    for (const r of stare.randuri) {
      db.prepare(
        `INSERT INTO facturi(luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total, generata_la)
         VALUES(?,?,?,?,?,?,?,?)
         ON CONFLICT(luna, copil_id) DO UPDATE SET
           zile_prezente = excluded.zile_prezente, portii = excluded.portii,
           total_afterschool = excluded.total_afterschool, total_mancare = excluded.total_mancare,
           total = excluded.total, generata_la = excluded.generata_la`
      ).run(
        luna,
        r.copil_id,
        r.zilePrezente,
        r.portii,
        r.totalAfterschool,
        r.totalMancare,
        r.total,
        new Date().toISOString()
      );
    }
    db.prepare(
      `INSERT INTO luni(luna, inchisa, inchisa_la, inchisa_de) VALUES(?,1,?,?)
       ON CONFLICT(luna) DO UPDATE SET inchisa = 1, inchisa_la = excluded.inchisa_la, inchisa_de = excluded.inchisa_de`
    ).run(luna, new Date().toISOString(), userId || null);
  });
  tx();
  return { deja: false, stare: stareLuna(db, cfg, luna, acum) };
}

/** Redeschide luna doar dacă nu s-a înregistrat nicio plată. */
function redeschideLuna(db, luna) {
  const cuPlati = db
    .prepare(
      `SELECT COUNT(*) AS n FROM plati p JOIN facturi f ON f.id = p.factura_id WHERE f.luna = ?`
    )
    .get(luna).n;
  if (cuPlati > 0) return { ok: false, motiv: 'există plăți înregistrate' };
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM facturi WHERE luna = ?').run(luna);
    db.prepare('UPDATE luni SET inchisa = 0, inchisa_la = NULL, inchisa_de = NULL WHERE luna = ?').run(luna);
  });
  tx();
  return { ok: true };
}

module.exports = {
  listaCopii, ziInfo, mapaPrezenta, citesteZi, scrieZi, seteazaZi, seteazaMeniu,
  zileLuniiPentruCalcul, stareLuna, inchideLuna, redeschideLuna, platiFactura, totaluri,
};
