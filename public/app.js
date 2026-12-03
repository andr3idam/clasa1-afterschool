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
   * Dialog de sumă construit de aplicație: temă proprie, tastatură numerică, validare inline.
   *
   * ATENȚIE: promisiunea se rezolvă exclusiv din propriii handleri (butoane, Esc). NU ne bazăm
   * pe evenimentul `close` al <dialog>: unele build-uri (Chromium fără interfață, WebView) nu îl
   * emit deloc la `close()` chemat din cod — dialogul se închide și suma se pierde în tăcere.
   */
  function dialogSuma(optiuni) {
    const o = optiuni || {};
    const id = o.id || 'dlg-suma';
    const cuMotiv = !!o.motiv;
    const maxim = Number(o.maxim || 0);

    return new Promise(function (resolve) {
      let dlg = document.getElementById(id);
      if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = id;
        dlg.className = 'dialog-suma';
        dlg.innerHTML =
          '<form method="dialog">' +
          '  <h2 class="dlg-titlu"></h2>' +
          '  <p class="mic dlg-detaliu"></p>' +
          '  <label>' +
          (cuMotiv ? 'Cât se scoate (lei)' : 'Sumă (lei)') +
          '    <input class="suma-mare dlg-suma" type="text" inputmode="decimal" autocomplete="off" autocapitalize="none">' +
          '  </label>' +
          (cuMotiv
            ? '  <label>De ce (obligatoriu)' +
              '    <input class="dlg-motiv" type="text" autocomplete="off" placeholder="ex. am scris 250 în loc de 150">' +
              '  </label>'
            : '') +
          '  <p class="dialog-eroare" hidden></p>' +
          '  <div class="dialog-butoane">' +
          '    <button type="button" class="btn ghost dlg-anuleaza">Anulează</button>' +
          '    <button type="button" class="btn dlg-ok"></button>' +
          '  </div>' +
          '</form>';
        document.body.appendChild(dlg);
      }

      const campSuma = dlg.querySelector('.dlg-suma');
      const campMotiv = dlg.querySelector('.dlg-motiv');
      const eroare = dlg.querySelector('.dialog-eroare');
      let gata = false;

      dlg.querySelector('.dlg-titlu').textContent = o.titlu || 'Sumă';
      dlg.querySelector('.dlg-detaliu').textContent =
        o.detaliu || (maxim ? 'Rest de plată: ' + lei(maxim) : '');
      dlg.querySelector('.dlg-ok').textContent =
        o.etichetaButon || (cuMotiv ? 'Scoate suma' : 'Înregistrează');
      const initial = o.valoareInitiala !== undefined ? o.valoareInitiala : maxim;
      campSuma.value = Number(initial || 0).toFixed(2).replace('.', ',');
      if (campMotiv) campMotiv.value = '';
      eroare.hidden = true;
      eroare.textContent = '';

      function termina(valoare) {
        if (gata) return;
        gata = true;
        try {
          dlg.close();
        } catch (e) {
          /* dialogul poate fi deja închis */
        }
        resolve(valoare);
      }

      function arataEroare(txt, camp) {
        eroare.textContent = txt;
        eroare.hidden = false;
        const c = camp || campSuma;
        c.focus();
        c.select();
      }

      function incearca() {
        const suma = sumaDinText(campSuma.value);
        if (!Number.isFinite(suma)) return arataEroare('Scrie o sumă, de exemplu 250 sau 250,50.');
        if (suma <= 0) return arataEroare('Suma trebuie să fie mai mare decât 0.');
        if (maxim > 0 && suma > maxim + 0.005) {
          return arataEroare('Maxim ' + lei(maxim) + ' aici; o sumă mai mare nu se poate înregistra.');
        }
        let motiv = '';
        if (cuMotiv) {
          motiv = (campMotiv.value || '').trim();
          if (motiv.length < 3) {
            return arataEroare('Scrie motivul corecției, ca să se știe de ce.', campMotiv);
          }
        }
        termina(cuMotiv ? { suma: suma, motiv: motiv } : suma);
      }

      dlg.querySelector('.dlg-ok').onclick = incearca;
      dlg.querySelector('.dlg-anuleaza').onclick = function () {
        termina(null);
      };
      // Esc închide dialogul fără să treacă prin butoane: prindem și cazul acesta
      dlg.oncancel = function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        termina(null);
      };
      campSuma.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          incearca();
        }
      });
      if (campMotiv) {
        campMotiv.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            incearca();
          }
        });
      }

      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      setTimeout(function () {
        campSuma.focus();
        campSuma.select();
      }, 30);
    });
  }

  /** Cere o sumă: întoarce numărul, sau null dacă s-a anulat. */
  function cereSuma(opts) {
    return dialogSuma(Object.assign({}, opts, { id: 'dlg-suma', motiv: false }));
  }

  /** Corecție de plată: sumă + motiv obligatoriu. Întoarce { suma, motiv }, sau null. */
  function cereCorectie(opts) {
    return dialogSuma(Object.assign({}, opts, { id: 'dlg-corectie', motiv: true }));
  }

  return { bp, csrf, post, banner, cereSuma, cereCorectie, sumaDinText, lei };
})();
