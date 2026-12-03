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
    el.scrollIntoView({ block: 'nearest' });
    clearTimeout(timer);
    timer = setTimeout(function () { el.classList.add('ascuns'); }, 6000);
  }

  /** „1.234,5" / „1234,50" / „1234.5" → 1234.5 ; orice altceva → NaN */
  function sumaDinText(txt) {
    const curat = String(txt || '')
      .replace(/\s|lei/gi, '')
      .replace(/\.(?=\d{3}\b)/g, '')
      .replace(',', '.');
    const n = Number(curat);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }

  function lei(n) {
    return Number(n || 0).toFixed(2).replace('.', ',') + ' lei';
  }

  /**
   * Cere o sumă într-un dialog propriu (temă, tastatură numerică, validare inline).
   * Rezolvă cu suma sau cu null dacă s-a anulat.
   */
  function cereSuma(opts) {
    const o = opts || {};
    const maxim = Number(o.maxim || 0);
    return new Promise(function (resolve) {
      let dlg = document.getElementById('dlg-suma');
      if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'dlg-suma';
        dlg.className = 'dialog-suma';
        dlg.innerHTML =
          '<form method="dialog">' +
          '  <h2 id="dlg-titlu"></h2>' +
          '  <p class="mic" id="dlg-detaliu"></p>' +
          '  <label>Sumă (lei)' +
          '    <input id="dlg-suma-input" type="text" inputmode="decimal" autocomplete="off" autocapitalize="none">' +
          '  </label>' +
          '  <p class="dialog-eroare" id="dlg-eroare" hidden></p>' +
          '  <div class="dialog-butoane">' +
          '    <button type="button" class="btn ghost" id="dlg-anuleaza">Anulează</button>' +
          '    <button type="button" class="btn" id="dlg-ok">' + (o.etichetaButon || 'Înregistrează') + '</button>' +
          '  </div>' +
          '</form>';
        document.body.appendChild(dlg);
      }

      const input = dlg.querySelector('#dlg-suma-input');
      const eroare = dlg.querySelector('#dlg-eroare');
      const titlu = dlg.querySelector('#dlg-titlu');
      const detaliu = dlg.querySelector('#dlg-detaliu');

      titlu.textContent = o.titlu || 'Sumă';
      detaliu.textContent = o.detaliu || (maxim ? 'Rest de plată: ' + lei(maxim) : '');
      const initial = o.valoareInitiala !== undefined ? o.valoareInitiala : maxim;
      input.value = Number(initial || 0).toFixed(2).replace('.', ',');
      eroare.hidden = true;

      function arataEroare(txt) {
        eroare.textContent = txt;
        eroare.hidden = false;
        input.focus();
        input.select();
      }

      function incearca() {
        const suma = sumaDinText(input.value);
        if (!Number.isFinite(suma)) return arataEroare('Scrie o sumă, de exemplu 250 sau 250,50.');
        if (suma <= 0) return arataEroare('Suma trebuie să fie mai mare decât 0.');
        if (maxim > 0 && suma > maxim + 0.005) {
          return arataEroare('Maxim ' + lei(maxim) + ' pe acest buzunar; o sumă mai mare nu se poate înregistra aici.');
        }
        // ATENȚIE: close() fără argument resetează returnValue la '' — valoarea se dă ca argument
        dlg.close(String(suma));
      }

      dlg.querySelector('#dlg-ok').onclick = incearca;
      dlg.querySelector('#dlg-anuleaza').onclick = function () {
        dlg.close('');
      };
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          incearca();
        }
      });

      dlg.addEventListener(
        'close',
        function () {
          const v = dlg.returnValue;
          resolve(v ? Number(v) : null);
        },
        { once: true }
      );

      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      setTimeout(function () {
        input.focus();
        input.select();
      }, 30);
    });
  }

  return { bp, csrf, post, banner, cereSuma, sumaDinText, lei };
})();
