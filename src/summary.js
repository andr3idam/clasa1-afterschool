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

const THRESHOLD = 0.005;

function lei(n) {
  return Number(n || 0).toFixed(2).replace('.', ',') + ' lei';
}

function plural(n, one, many) {
  return n === 1 ? one : many;
}

/** Numele intră în text cu `*`/`_`: le scoatem ca să nu strice formatarea WhatsApp. */
function cleanName(name) {
  return String(name || '').replace(/[*_~`]/g, '').trim();
}

function teacherRow(r) {
  const pieces = [`${r.daysPresent} ${plural(r.daysPresent, 'zi', 'zile')}`];
  if (r.englishLessons) pieces.push(`${r.englishLessons} ${plural(r.englishLessons, 'lecție', 'lecții')}`);
  let detail = pieces.join(' + ');
  if (Number(r.teacherPaid) > THRESHOLD) detail += `, a dat deja ${lei(r.teacherPaid)}`;
  return `• ${cleanName(r.name)} — ${lei(r.teacherBalance)} (${detail})`;
}

function mealRow(r) {
  let detail = `${r.portions} ${plural(r.portions, 'porție', 'porții')}`;
  if (Number(r.mealPaid) > THRESHOLD) detail += `, a dat deja ${lei(r.mealPaid)}`;
  return `• ${cleanName(r.name)} — ${lei(r.mealBalance)} (${detail})`;
}

/**
 * @param {object} o
 * @param {Array} o.randuri   rândurile lunii (ca din `stareLuna`)
 * @param {string} o.titlu    ex. „After School 1C Albinuțe"
 * @param {string} o.numeLuna ex. „decembrie 2026"
 * @param {boolean} o.inchisa luna e închisă (altfel textul spune „provizoriu")
 */
function summaryText({ rows, title, monthName, closed }) {
  const list = Array.isArray(rows) ? rows : [];
  const lines = [];

  lines.push('*' + [title, '—', monthName].filter(Boolean).join(' ') + '*');
  if (!closed) lines.push('_sume provizorii, până la închiderea lunii_');
  lines.push('');

  const sections = [
    {
      title: 'De dat învățătoarei (cash)',
      balance: (r) => Number(r.teacherBalance) || 0,
      line: teacherRow,
    },
    {
      title: 'Masă (transfer la părintele colector)',
      balance: (r) => Number(r.mealBalance) || 0,
      line: mealRow,
    },
  ];

  let anyDebt = false;

  for (const s of sections) {
    const withBalance = list.filter((r) => s.balance(r) > THRESHOLD);
    if (!withBalance.length) continue;
    anyDebt = true;
    lines.push('*' + s.title + '*');
    for (const r of withBalance) lines.push(s.line(r));
    const total = withBalance.reduce((a, r) => a + s.balance(r), 0);
    lines.push(`Total: ${lei(Math.round(total * 100) / 100)}`);
    lines.push('');
  }

  if (!anyDebt) {
    lines.push(list.length ? 'Toți au achitat luna asta. ✓' : 'Nicio sumă de plată luna asta.');
  }

  return lines.join('\n').trim();
}

module.exports = { summaryText, lei, cleanName };
