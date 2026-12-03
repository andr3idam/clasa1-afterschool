'use strict';

/**
 * Funcții pure de bani. Nicio dependință, niciun side effect.
 * Toate sumele sunt în RON, rotunjite la 2 zecimale.
 */

function rot(x) {
  const v = Math.round((Number(x) + Number.EPSILON) * 100) / 100;
  return v === 0 ? 0 : v;
}

/**
 * @param {Array<{scoala:0|1|boolean, prezent:0|1|boolean, comanda:0|1|boolean}>} zile
 * @param {number} tarifZi   tarif afterschool / zi prezentă
 * @param {number} pretMasa  preț / porție
 * @param {{pret:number, ziSaptamana:number}} [engleza]  lecția de engleză: în ziua `ziSaptamana`
 *        (0 = duminică … 3 = miercuri), pentru fiecare copil prezent într-o zi cu program; intră la afterschool.
 */
function calculeazaFactura(zile, tarifZi, pretMasa, engleza) {
  const tz = Number(tarifZi) || 0;
  const pm = Number(pretMasa) || 0;
  const pe = engleza ? Number(engleza.pret) || 0 : 0;
  const ziEng = engleza ? Number(engleza.ziSaptamana) : -1;
  let zilePrezente = 0;
  let portii = 0;
  let absenteCuComanda = 0;
  let lectiiEngleza = 0;

  for (const z of zile || []) {
    if (!z) continue;
    const scoala = z.scoala === 1 || z.scoala === true;
    if (!scoala) continue;
    const prezent = !(z.prezent === 0 || z.prezent === false);
    const comanda = z.comanda === 1 || z.comanda === true;
    if (!prezent) {
      if (comanda) absenteCuComanda++;
      continue;
    }
    zilePrezente++;
    if (comanda) portii++;
    if (pe && z.data && new Date(z.data + 'T12:00:00Z').getUTCDay() === ziEng) lectiiEngleza++;
  }

  const totalEngleza = rot(lectiiEngleza * pe);
  const totalAfterschool = rot(zilePrezente * tz + totalEngleza);
  const totalMancare = rot(portii * pm);
  return {
    zilePrezente,
    portii,
    absenteCuComanda,
    lectiiEngleza,
    totalEngleza,
    totalAfterschool,
    totalMancare,
    total: rot(totalAfterschool + totalMancare),
  };
}

/** @param {number} total @param {Array<{suma:number}|number>} plati */
function rest(total, plati) {
  const suma = (plati || []).reduce((acc, p) => acc + Number((p && p.suma !== undefined ? p.suma : p) || 0), 0);
  return rot(Number(total || 0) - suma);
}

function platitTotal(plati) {
  return rot((plati || []).reduce((acc, p) => acc + Number((p && p.suma !== undefined ? p.suma : p) || 0), 0));
}

/** Categoria unei plăți: 'invatatoare' (afterschool) sau 'masa' (catering). */
function categorie(plata) {
  return plata && plata.categorie === 'masa' ? 'masa' : 'invatatoare';
}

/** Suma încasată pe fiecare categorie. */
function sumePeCategorii(plati) {
  const out = { invatatoare: 0, masa: 0 };
  for (const p of plati || []) {
    out[categorie(p)] = rot(out[categorie(p)] + Number((p && p.suma !== undefined ? p.suma : p) || 0));
  }
  return out;
}

/**
 * Restul pe fiecare categorie — cele două „buzunare" se urmăresc separat:
 * afterschool-ul se dă învățătoarei, masa se plătește cateringului (prin colector).
 */
function resturi(totalAfterschool, totalMancare, plati) {
  const s = sumePeCategorii(plati);
  return {
    platitInvatatoare: s.invatatoare,
    platitMasa: s.masa,
    restInvatatoare: rot(Number(totalAfterschool || 0) - s.invatatoare),
    restMasa: rot(Number(totalMancare || 0) - s.masa),
  };
}

module.exports = { calculeazaFactura, rest, platitTotal, rot, categorie, sumePeCategorii, resturi };
