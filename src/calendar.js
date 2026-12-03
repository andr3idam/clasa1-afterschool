'use strict';

/**
 * Calendarul școlar — zile fără cursuri, pe an școlar.
 *
 * Sursa: structura anului școlar 2026-2027 (Ordinul M.E. nr. 3.194/2026) + pagina
 * județului Cluj (https://calendarscolar.ro/judet/cluj, Grupa A la vacanța intersemestrială).
 * Când se schimbă ceva în calendar, se corectează aici și aplicația reîmprospătează zilele
 * pe care nu le-a notat învățătoarea (vezi `aplicaCalendar` în src/data.js).
 */

const ANI_SCOLARI = {
  '2026-2027': {
    judet: 'Cluj',
    sursa: 'Ordinul M.E. nr. 3.194/2026; calendarscolar.ro/judet/cluj (Grupa A)',
    inceput: '2026-09-07',
    sfarsit: '2027-06-18',
    intervale: [
      { nume: 'Vacanța de toamnă', de: '2026-10-24', pana: '2026-11-01', tip: 'vacanta' },
      { nume: 'Vacanța de iarnă', de: '2026-12-23', pana: '2027-01-10', tip: 'vacanta' },
      { nume: 'Vacanța intersemestrială (schi)', de: '2027-02-15', pana: '2027-02-21', tip: 'vacanta' },
      { nume: 'Vacanța de primăvară', de: '2027-04-24', pana: '2027-05-04', tip: 'vacanta' },
      { nume: 'Vacanța de vară', de: '2027-06-19', pana: '2027-09-05', tip: 'vacanta' },
    ],
    zile: [
      { data: '2026-10-05', nume: 'Ziua internațională a educației', tip: 'libera' },
      { data: '2026-11-30', nume: 'Sfântul Andrei', tip: 'libera' },
      { data: '2026-12-01', nume: 'Ziua Națională a României', tip: 'libera' },
      { data: '2027-01-24', nume: 'Unirea Principatelor Române', tip: 'libera' },
      { data: '2027-04-30', nume: 'Zi liberă (1 Mai, sâmbătă)', tip: 'libera' },
      { data: '2027-05-31', nume: 'Zi liberă (1 Iunie, marți)', tip: 'libera' },
      { data: '2027-06-01', nume: 'Ziua Copilului', tip: 'libera' },
    ],
  },
};

function adaugaZile(out, de, pana, nume, tip) {
  const d = new Date(de + 'T12:00:00Z');
  const sfarsit = new Date(pana + 'T12:00:00Z');
  while (d <= sfarsit) {
    out.set(d.toISOString().slice(0, 10), { nume, tip });
    d.setUTCDate(d.getUTCDate() + 1);
  }
}

/** Map: 'YYYY-MM-DD' → { nume, tip } pentru toate zilele fără cursuri. */
function zileNelucratoare(anScolar = '2026-2027') {
  const an = ANI_SCOLARI[anScolar];
  const out = new Map();
  if (!an) return out;
  for (const i of an.intervale) adaugaZile(out, i.de, i.pana, i.nume, i.tip);
  for (const z of an.zile) out.set(z.data, { nume: z.nume, tip: z.tip });
  return out;
}

/** Listă ordonată, pentru afișare: [{ de, pana, nume, tip, zile }]. */
function listaCalendar(anScolar = '2026-2027') {
  const an = ANI_SCOLARI[anScolar];
  if (!an) return { anScolar, judet: '', sursa: '', elemente: [] };
  const elemente = an.intervale.map((i) => ({
    de: i.de,
    pana: i.pana,
    nume: i.nume,
    tip: i.tip,
    zile: numarZile(i.de, i.pana),
  }));
  for (const z of an.zile) elemente.push({ de: z.data, pana: z.data, nume: z.nume, tip: z.tip, zile: 1 });
  elemente.sort((a, b) => (a.de < b.de ? -1 : a.de > b.de ? 1 : 0));
  return { anScolar, judet: an.judet, sursa: an.sursa, inceput: an.inceput, sfarsit: an.sfarsit, elemente };
}

function numarZile(de, pana) {
  const a = new Date(de + 'T12:00:00Z');
  const b = new Date(pana + 'T12:00:00Z');
  return Math.round((b - a) / 86400000) + 1;
}

/** Anul școlar căruia îi aparține o dată (1 septembrie → 31 august). */
function anScolarPentru(data) {
  const [an, luna] = data.split('-').map(Number);
  const start = luna >= 9 ? an : an - 1;
  const cheie = `${start}-${start + 1}`;
  return ANI_SCOLARI[cheie] ? cheie : null;
}

module.exports = { ANI_SCOLARI, zileNelucratoare, listaCalendar, anScolarPentru, numarZile };
