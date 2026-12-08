'use strict';

/**
 * The month summary as text for the WhatsApp group.
 *
 * Pure: takes the rows already computed by `monthState` and returns a string.
 * No DB, no clock. The formatting is what WhatsApp understands:
 * `*bold*`, `_italic_`, "•" at the start of a line.
 *
 * Only the balances are sent (what each one still owes), not the month totals:
 * in a parents' group the question is always "how much do I still have to pay?".
 */

const THRESHOLD = 0.005;

function lei(n) {
  return (
    Number(n || 0)
      .toFixed(2)
      .replace('.', ',') + ' lei'
  );
}

function plural(n, one, many) {
  return n === 1 ? one : many;
}

/** Names go into the text with `*`/`_`: we strip them so they do not break the WhatsApp formatting. */
function cleanName(name) {
  return String(name || '')
    .replace(/[*_~`]/g, '')
    .trim();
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
 * @param {Array} o.rows       the month rows (as from `monthState`)
 * @param {string} o.title      e.g. "After School 1C Albinuțe"
 * @param {string} o.monthName e.g. "decembrie 2026"
 * @param {boolean} o.closed    the month is closed (otherwise the text says "provizoriu")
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
