'use strict';

/**
 * Rezumatul lunii ca text pentru grupul de WhatsApp.
 *
 * Pur: primește rândurile deja calculate de `stareLuna` și întoarce un string.
 * Fără DB, fără ceas. Formatarea e cea pe care o înțelege WhatsApp:
 * `*bold*`, `_italic_`, „•" la început de rând.
 *
 * Se trimit doar resturile (ce mai are fiecare de dat), nu totalurile lunii:
 * într-un grup de părinți întrebarea e mereu „cât mai am de plătit?".
 */

const LIMITA = 0.005;

function lei(n) {
  return Number(n || 0).toFixed(2).replace('.', ',') + ' lei';
}

function plural(n, unu, multe) {
  return n === 1 ? unu : multe;
}

/** Numele intră în text cu `*`/`_`: le scoatem ca să nu strice formatarea WhatsApp. */
function curataNume(nume) {
  return String(nume || '').replace(/[*_~`]/g, '').trim();
}

function randInvatatoare(r) {
  const bucati = [`${r.zilePrezente} ${plural(r.zilePrezente, 'zi', 'zile')}`];
  if (r.lectiiEngleza) bucati.push(`${r.lectiiEngleza} ${plural(r.lectiiEngleza, 'lecție', 'lecții')}`);
  let detaliu = bucati.join(' + ');
  if (Number(r.platitInvatatoare) > LIMITA) detaliu += `, a dat deja ${lei(r.platitInvatatoare)}`;
  return `• ${curataNume(r.nume)} — ${lei(r.restInvatatoare)} (${detaliu})`;
}

function randMasa(r) {
  let detaliu = `${r.portii} ${plural(r.portii, 'porție', 'porții')}`;
  if (Number(r.platitMasa) > LIMITA) detaliu += `, a dat deja ${lei(r.platitMasa)}`;
  return `• ${curataNume(r.nume)} — ${lei(r.restMasa)} (${detaliu})`;
}

/**
 * @param {object} o
 * @param {Array} o.randuri   rândurile lunii (ca din `stareLuna`)
 * @param {string} o.titlu    ex. „After School 1C Albinuțe"
 * @param {string} o.numeLuna ex. „decembrie 2026"
 * @param {boolean} o.inchisa luna e închisă (altfel textul spune „provizoriu")
 */
function textRezumat({ randuri, titlu, numeLuna, inchisa }) {
  const lista = Array.isArray(randuri) ? randuri : [];
  const linii = [];

  linii.push('*' + [titlu, '—', numeLuna].filter(Boolean).join(' ') + '*');
  if (!inchisa) linii.push('_sume provizorii, până la închiderea lunii_');
  linii.push('');

  const sectiuni = [
    {
      titlu: 'De dat învățătoarei (cash)',
      rest: (r) => Number(r.restInvatatoare) || 0,
      linie: randInvatatoare,
    },
    {
      titlu: 'Masă (transfer la părintele colector)',
      rest: (r) => Number(r.restMasa) || 0,
      linie: randMasa,
    },
  ];

  let vreoDatorie = false;

  for (const s of sectiuni) {
    const cuRest = lista.filter((r) => s.rest(r) > LIMITA);
    if (!cuRest.length) continue;
    vreoDatorie = true;
    linii.push('*' + s.titlu + '*');
    for (const r of cuRest) linii.push(s.linie(r));
    const total = cuRest.reduce((a, r) => a + s.rest(r), 0);
    linii.push(`Total: ${lei(Math.round(total * 100) / 100)}`);
    linii.push('');
  }

  if (!vreoDatorie) {
    linii.push(lista.length ? 'Toți au achitat luna asta. ✓' : 'Nicio sumă de plată luna asta.');
  }

  return linii.join('\n').trim();
}

module.exports = { textRezumat, lei, curataNume };
