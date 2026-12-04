'use strict';

const { calculeazaFactura, platitTotal, rest, rot, resturi } = require('./calc');
const h = require('./helpers');
const cal = require('./calendar');

function listaCopii(db, { doarActivi = true } = {}) {
  const sql = doarActivi
    ? 'SELECT * FROM copii WHERE activ = 1 ORDER BY nume COLLATE NOCASE'
    : 'SELECT * FROM copii ORDER BY activ DESC, nume COLLATE NOCASE';
  return db.prepare(sql).all();
}

/** Ziua: scoala (ține program?) + meniu + descrierea din calendar, dacă există. */
function ziInfo(db, data) {
  const z = db.prepare('SELECT * FROM zile WHERE data = ?').get(data);
  const dinCalendar = cal.zileNelucratoare(cal.anScolarPentru(data) || '') ;
  const c = dinCalendar.get(data) || null;
  return {
    data,
    scoala: z ? z.scoala : scoalaImplicita(db, data),
    meniu: z ? z.meniu || '' : '',
    notata: !!z,
    descriere: z && z.descriere ? z.descriere : c ? c.nume : null,
    sursa: z ? z.sursa || null : c ? 'calendar' : null,
    blocata: !!(z ? z.sursa === 'calendar' : c),
    weekend: h.ziSaptamana(data) === 0 || h.ziSaptamana(data) === 6,
  };
}

/**
 * Ține clasa program în ziua respectivă?
 * Ordinea: notarea învățătoarei → calendarul școlar → weekend → luni–vineri.
 */
function scoalaImplicita(db, data) {
  const z = db.prepare('SELECT scoala FROM zile WHERE data = ?').get(data);
  if (z) return z.scoala;
  const an = cal.anScolarPentru(data);
  if (an && cal.zileNelucratoare(an).has(data)) return 0;
  return h.scoalaImplicit(data);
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

/**
 * Scrie ziua. `sursa` = 'manual' implicit (decizia învățătoarei); 'calendar' doar la import.
 */
function seteazaZi(db, data, { scoala, sursa, descriere, meniu } = {}, userId) {
  const info = ziInfo(db, data);
  const nou = {
    scoala: scoala === undefined ? info.scoala : scoala ? 1 : 0,
    meniu: meniu === undefined ? info.meniu : meniu || null,
    descriere: descriere === undefined ? info.descriere : descriere || null,
    sursa: sursa === undefined ? 'manual' : sursa,
  };
  db.prepare(
    `INSERT INTO zile(data, scoala, meniu, descriere, sursa, notat_de, notat_la) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(data) DO UPDATE SET scoala = excluded.scoala, meniu = excluded.meniu,
       descriere = excluded.descriere, sursa = excluded.sursa,
       notat_de = excluded.notat_de, notat_la = excluded.notat_la`
  ).run(data, nou.scoala, nou.meniu, nou.descriere, nou.sursa, userId || null, new Date().toISOString());
}

function seteazaMeniu(db, data, meniu, userId) {
  const info = ziInfo(db, data);
  db.prepare(
    `INSERT INTO zile(data, scoala, meniu, descriere, sursa, notat_de, notat_la) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(data) DO UPDATE SET meniu = excluded.meniu, notat_de = excluded.notat_de, notat_la = excluded.notat_la`
  ).run(
    data,
    info.scoala ? 1 : 0,
    meniu || null,
    info.descriere || null,
    info.sursa || null,
    userId || null,
    new Date().toISOString()
  );
}

/**
 * Importă calendarul școlar: adaugă zilele fără cursuri care nu au nicio notare și
 * reîmprospătează descrierile pentru cele venite din calendar. Nu atinge niciodată
 * o zi pe care învățătoarea a notat-o manual — acelea se raportează ca „sărite".
 */
function aplicaCalendar(db, acum = new Date()) {
  const an = cal.anScolarPentru(h.aziISO(acum)) || '2026-2027';
  const zile = cal.zileNelucratoare(an);
  const citeste = db.prepare('SELECT * FROM zile WHERE data = ?');
  const insereaza = db.prepare(
    `INSERT INTO zile(data, scoala, meniu, descriere, sursa, notat_de, notat_la) VALUES(?,0,NULL,?,'calendar',NULL,?)`
  );
  const actualizeaza = db.prepare("UPDATE zile SET descriere = ? WHERE data = ? AND sursa = 'calendar'");
  const raport = { an, adaugate: [], actualizate: [], sarite: [] };
  const acumIso = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const [data, info] of zile) {
      const z = citeste.get(data);
      if (!z) {
        insereaza.run(data, info.nume, acumIso);
        raport.adaugate.push(data);
      } else if (z.sursa === 'calendar') {
        actualizeaza.run(info.nume, data);
        raport.actualizate.push(data);
      } else {
        raport.sarite.push({ data, nume: info.nume, scoala: z.scoala });
      }
    }
  });
  tx();
  return raport;
}

/** Calendarul anului școlar + starea fiecărei zile în aplicație (pentru ecranul Setări). */
function calendarCuStare(db, anScolar) {
  const lista = cal.listaCalendar(anScolar);
  const citeste = db.prepare('SELECT * FROM zile WHERE data = ?');
  return {
    ...lista,
    elemente: lista.elemente.map((e) => {
      const propria = e.de === e.pana ? citeste.get(e.de) : null;
      return {
        ...e,
        stare: !propria ? 'calendar' : propria.sursa === 'calendar' ? 'calendar' : 'manual',
        tineProgram: propria ? propria.scoala === 1 : false,
      };
    }),
  };
}

/** Zilele lunii care intră în calcul + cele cu program dar fără nicio notare. */
function zileLuniiPentruCalcul(db, luna, acum = new Date()) {
  const azi = h.aziISO(acum);
  const esteCurenta = luna === azi.slice(0, 7);
  const notate = new Map(db.prepare('SELECT * FROM zile').all().map((z) => [z.data, z]));
  // O zi e „notată" dacă i s-a scris ceva despre zi (școală/meniu, rând în `zile`) SAU dacă s-a
  // marcat măcar un copil în ea (`prezenta`). Altfel avertismentul de dinaintea închiderii minte:
  // învățătoarea marchează prezența din Azi/Oameni fără să atingă niciodată rândul `zile`.
  const cuPrezenta = new Set(db.prepare('SELECT DISTINCT data FROM prezenta').all().map((r) => r.data));
  const incluse = [];
  const nenotate = [];
  const libere = [];
  for (const d of h.zileleLunii(luna)) {
    if (esteCurenta && d > azi) break;
    const z = notate.get(d);
    const scoala = scoalaImplicita(db, d);
    if (!scoala) {
      const info = ziInfo(db, d);
      libere.push({ data: d, descriere: info.descriere, weekend: info.weekend });
      continue;
    }
    incluse.push(d);
    if (!z && !cuPrezenta.has(d)) nenotate.push(d);
  }
  return { incluse, nenotate, libere };
}

/** Zilele de program din luna curentă care urmează după azi (pentru confirmarea închiderii). */
function zileRamase(db, luna, acum = new Date()) {
  const azi = h.aziISO(acum);
  if (luna !== azi.slice(0, 7)) return [];
  return h.zileleLunii(luna).filter((z) => z > azi && scoalaImplicita(db, z) === 1);
}

function platiFactura(db, facturaId) {
  return db
    .prepare(
      `SELECT p.*, COALESCE(p.marcat_de_nume, u.nume) AS autor FROM plati p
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
          lectiiEngleza: f.lectii_engleza || 0,
          totalEngleza: f.total_engleza || 0,
          totalAfterschool: f.total_afterschool,
          totalMancare: f.total_mancare,
          total: f.total,
          generata_la: f.generata_la,
          provizoriu: f.provizoriu || 0,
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
  const randuri = randuriLuniiDeschise(db, cfg, luna, acum, incluse);

  return { luna, inchisa: false, randuri, zileIncluse: incluse, zileNenotate: nenotate, totaluri: totaluri(randuri) };
}

/**
 * Rândurile unei luni deschise: totalul se calculează în timp real din prezență, iar plățile
 * se citesc de pe factura provizorie a copilului (dacă există deja una).
 */
function randuriLuniiDeschise(db, cfg, luna, acum, incluse) {
  if (!incluse) incluse = zileLuniiPentruCalcul(db, luna, acum).incluse;
  const copii = listaCopii(db);
  const prez = db.prepare('SELECT * FROM prezenta WHERE data LIKE ?').all(luna + '-%');
  const pm = new Map(prez.map((p) => [p.copil_id + '|' + p.data, p]));
  const gasesteFactura = db.prepare('SELECT id, provizoriu FROM facturi WHERE luna = ? AND copil_id = ?');

  const randuri = copii.map((c) => {
    const zile = incluse.map((d) => {
      const p = pm.get(c.id + '|' + d);
      return { data: d, scoala: 1, prezent: p ? p.prezent : 1, comanda: p ? p.comanda : 0 };
    });
    const calc = calculeazaFactura(zile, cfg.tarifAfterschoolZi, cfg.pretMasaZi, {
      pret: cfg.pretEnglezaLectie,
      ziSaptamana: cfg.ziEngleza,
    });
    const f = gasesteFactura.get(luna, c.id);
    const plati = f ? platiFactura(db, f.id) : [];
    const platit = platitTotal(plati);
    return {
      id: f ? f.id : null,
      provizoriu: f ? f.provizoriu : 0,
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

  // un copil dezactivat după ce i s-a făcut factura nu dispare din listă
  const activi = new Set(copii.map((c) => c.id));
  const restul = db
    .prepare('SELECT f.*, c.nume, c.activ FROM facturi f JOIN copii c ON c.id = f.copil_id WHERE f.luna = ?')
    .all(luna);
  for (const f of restul) {
    if (activi.has(f.copil_id)) continue;
    const plati = platiFactura(db, f.id);
    randuri.push({
      id: f.id,
      provizoriu: f.provizoriu || 0,
      luna,
      copil_id: f.copil_id,
      nume: f.nume,
      activ: f.activ,
      zilePrezente: f.zile_prezente,
      portii: f.portii,
      absenteCuComanda: 0,
      lectiiEngleza: f.lectii_engleza || 0,
      totalEngleza: f.total_engleza || 0,
      totalAfterschool: f.total_afterschool,
      totalMancare: f.total_mancare,
      total: f.total,
      generata_la: f.generata_la,
      plati,
      platit: platitTotal(plati),
      rest: rest(f.total, plati),
      ...resturi(f.total_afterschool, f.total_mancare, plati),
    });
  }
  return randuri;
}

/**
 * Facturi provizorii pentru o lună deschisă: se creează/actualizează din prezența de până acum,
 * ca părintele colector să poată marca banii primiți în timpul lunii, nu doar după închidere.
 * Nu se atinge nimic dacă luna e închisă și nu se șterge niciodată o plată.
 */
function asiguraFacturiProvizorii(db, cfg, luna, acum = new Date()) {
  const l = db.prepare('SELECT inchisa FROM luni WHERE luna = ?').get(luna);
  if (l && l.inchisa) return { ok: false, motiv: 'luna e închisă' };
  const randuri = randuriLuniiDeschise(db, cfg, luna, acum);
  const scrie = db.prepare(
    `INSERT INTO facturi(luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total, generata_la, provizoriu,
       lectii_engleza, total_engleza)
     VALUES(?,?,?,?,?,?,?,?,1,?,?)
     ON CONFLICT(luna, copil_id) DO UPDATE SET
       zile_prezente = excluded.zile_prezente, portii = excluded.portii,
       lectii_engleza = excluded.lectii_engleza, total_engleza = excluded.total_engleza,
       total_afterschool = excluded.total_afterschool, total_mancare = excluded.total_mancare,
       total = excluded.total, generata_la = excluded.generata_la, provizoriu = 1`
  );
  const tx = db.transaction(() => {
    for (const r of randuri) {
      scrie.run(luna, r.copil_id, r.zilePrezente, r.portii, r.totalAfterschool, r.totalMancare, r.total, new Date().toISOString(),
        r.lectiiEngleza || 0, r.totalEngleza || 0);
    }
  });
  tx();
  return { ok: true, copii: randuri.length };
}

function totaluri(randuri) {
  const t = {
    total: 0, platit: 0, rest: 0, zilePrezente: 0, portii: 0, copii: randuri.length,
    lectiiEngleza: 0, totalEngleza: 0,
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
    t.lectiiEngleza += r.lectiiEngleza || 0;
    t.totalEngleza = rot(t.totalEngleza + (r.totalEngleza || 0));
    t.totalInvatatoare = rot(t.totalInvatatoare + (r.totalAfterschool || 0));
    t.totalMasa = rot(t.totalMasa + (r.totalMancare || 0));
    t.platitInvatatoare = rot(t.platitInvatatoare + (r.platitInvatatoare || 0));
    t.platitMasa = rot(t.platitMasa + (r.platitMasa || 0));
    t.restInvatatoare = rot(t.restInvatatoare + (r.restInvatatoare || 0));
    t.restMasa = rot(t.restMasa + (r.restMasa || 0));
  }
  t.totalDoarAfterschool = rot(t.totalInvatatoare - t.totalEngleza); // fără engleză, pentru coloana separată
  return t;
}

/** Închide luna: generează/actualizează facturile și îngheață. */
function inchideLuna(db, cfg, luna, userId, acum = new Date()) {
  const stare = stareLuna(db, cfg, luna, acum);
  if (stare.inchisa) return { deja: true, stare };
  const tx = db.transaction(() => {
    for (const r of stare.randuri) {
      db.prepare(
        `INSERT INTO facturi(luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total, generata_la, provizoriu,
           lectii_engleza, total_engleza)
         VALUES(?,?,?,?,?,?,?,?,0,?,?)
         ON CONFLICT(luna, copil_id) DO UPDATE SET
           zile_prezente = excluded.zile_prezente, portii = excluded.portii,
           lectii_engleza = excluded.lectii_engleza, total_engleza = excluded.total_engleza,
           total_afterschool = excluded.total_afterschool, total_mancare = excluded.total_mancare,
           total = excluded.total, generata_la = excluded.generata_la, provizoriu = 0`
      ).run(
        luna,
        r.copil_id,
        r.zilePrezente,
        r.portii,
        r.totalAfterschool,
        r.totalMancare,
        r.total,
        new Date().toISOString(),
        r.lectiiEngleza || 0,
        r.totalEngleza || 0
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

/**
 * Redeschide luna, și cu plăți: facturile NU se șterg (plățile sunt legate de ele), ci redevin
 * provizorii și se recalculează din prezență; „Închide luna" le îngheață din nou cu aceleași id-uri.
 */
function redeschideLuna(db, luna) {
  const l = db.prepare('SELECT inchisa FROM luni WHERE luna = ?').get(luna);
  if (!l || !l.inchisa) return { ok: false, motiv: 'luna nu e închisă' };
  const plati = db
    .prepare(
      `SELECT COUNT(*) AS n FROM plati p JOIN facturi f ON f.id = p.factura_id WHERE f.luna = ?`
    )
    .get(luna).n;
  const tx = db.transaction(() => {
    db.prepare('UPDATE facturi SET provizoriu = 1 WHERE luna = ?').run(luna);
    db.prepare('UPDATE luni SET inchisa = 0, inchisa_la = NULL, inchisa_de = NULL WHERE luna = ?').run(luna);
  });
  tx();
  return { ok: true, plati };
}

/**
 * Șterge tot ce ține de o lună: plăți, facturi, starea de închidere, prezența și notițele zilelor
 * (meniu, „zi liberă", deblocări). Rămân: zilele din calendarul școlar, copiii, conturile, alte luni.
 * Înainte de ștergere scrie o copie JSON în `<dir bază>/backups/` (nu și pentru baza în memorie).
 */
function reseteazaLuna(db, luna, userId) {
  const tipar = luna + '-%';
  const dinLuna = {
    plati: db
      .prepare('SELECT p.* FROM plati p JOIN facturi f ON f.id = p.factura_id WHERE f.luna = ?')
      .all(luna),
    facturi: db.prepare('SELECT * FROM facturi WHERE luna = ?').all(luna),
    luni: db.prepare('SELECT * FROM luni WHERE luna = ?').all(luna),
    prezenta: db.prepare('SELECT * FROM prezenta WHERE data LIKE ?').all(tipar),
    zile: db.prepare("SELECT * FROM zile WHERE data LIKE ? AND COALESCE(sursa, '') <> 'calendar'").all(tipar),
  };

  let copie = null;
  const fisierDb = db.name && db.name !== ':memory:' ? db.name : null;
  if (fisierDb) {
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(path.dirname(fisierDb), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    copie = `reset-${luna}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    fs.writeFileSync(
      path.join(dir, copie),
      JSON.stringify({ luna, resetata_la: new Date().toISOString(), resetata_de: userId || null, ...dinLuna }, null, 1)
    );
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM plati WHERE factura_id IN (SELECT id FROM facturi WHERE luna = ?)').run(luna);
    db.prepare('DELETE FROM facturi WHERE luna = ?').run(luna);
    db.prepare('DELETE FROM luni WHERE luna = ?').run(luna);
    db.prepare('DELETE FROM prezenta WHERE data LIKE ?').run(tipar);
    db.prepare("DELETE FROM zile WHERE data LIKE ? AND COALESCE(sursa, '') <> 'calendar'").run(tipar);
  });
  tx();

  const sterse = {};
  for (const [k, v] of Object.entries(dinLuna)) sterse[k] = v.length;
  return { sterse, copie };
}

module.exports = {
  reseteazaLuna,
  listaCopii, ziInfo, scoalaImplicita, mapaPrezenta, citesteZi, scrieZi, seteazaZi, seteazaMeniu,
  aplicaCalendar, calendarCuStare,
  zileLuniiPentruCalcul, stareLuna, randuriLuniiDeschise, asiguraFacturiProvizorii,
  inchideLuna, redeschideLuna, platiFactura, totaluri, zileRamase,
};
