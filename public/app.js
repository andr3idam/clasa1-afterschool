/* Utilități comune. Fără dependințe, fără build. */
window.c1 = (function () {
  const body = document.body;
  const bp = body.dataset.bp || '';
  const csrf = body.dataset.csrf || '';

  async function post(cale, date) {
    const r = await fetch(bp + cale, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify(date || {}),
    });
    const j = await r.json().catch(() => ({ ok: false, eroare: 'răspuns invalid' }));
    if (!r.ok || !j.ok) throw new Error(j.eroare || 'eroare ' + r.status);
    return j;
  }

  let timer = null;
  function banner(txt, tip) {
    const el = document.getElementById('banner');
    if (!el) return;
    el.textContent = txt;
    el.className = 'banner ' + (tip || '');
    clearTimeout(timer);
    timer = setTimeout(function () { el.classList.add('ascuns'); }, 4500);
  }

  return { bp, csrf, post, banner };
})();
