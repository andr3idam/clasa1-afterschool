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

  /**
   * Confirmare în stilul aplicației (nu `confirm()` alb al browserului).
   * Întoarce true/false.
   */
  function cereConfirmare(opts) {
    const o = opts || {};
    return new Promise(function (resolve) {
      let dlg = document.getElementById('dlg-confirm');
      if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'dlg-confirm';
        dlg.className = 'dialog-suma';
        dlg.innerHTML =
          '<form method="dialog">' +
          '  <h2 class="dlg-titlu"></h2>' +
          '  <p class="mic dlg-detaliu"></p>' +
          '  <label class="dlg-scrie-l" hidden><span class="dlg-scrie-t"></span>' +
          '    <input type="text" class="dlg-scrie" autocomplete="off" autocapitalize="none" inputmode="numeric"></label>' +
          '  <div class="dialog-butoane">' +
          '    <button type="button" class="btn ghost dlg-nu">Renunță</button>' +
          '    <button type="button" class="btn dlg-da"></button>' +
          '  </div>' +
          '</form>';
        document.body.appendChild(dlg);
      }
      let gata = false;
      dlg.querySelector('.dlg-titlu').textContent = o.titlu || 'Sigur?';
      dlg.querySelector('.dlg-detaliu').textContent = o.detaliu || '';
      dlg.querySelector('.dlg-da').textContent = o.etichetaButon || 'Da';
      dlg.querySelector('.dlg-da').className = 'btn dlg-da' + (o.periculos ? ' rosu' : '');
      // confirmare scrisă (pentru ștergeri): butonul se activează doar când textul e exact `o.scrie`
      const camp = dlg.querySelector('.dlg-scrie');
      const eticheta = dlg.querySelector('.dlg-scrie-l');
      const da = dlg.querySelector('.dlg-da');
      eticheta.hidden = !o.scrie;
      camp.value = '';
      camp.oninput = null;
      da.disabled = false;
      // numele se scrie cu tastatură normală; AAAA-LL (luna) cu tastatură numerică
      camp.setAttribute('inputmode', o.tipScrie === 'text' ? 'text' : 'numeric');
      camp.setAttribute('autocapitalize', o.tipScrie === 'text' ? 'words' : 'none');
      if (o.scrie) {
        dlg.querySelector('.dlg-scrie-t').textContent = 'Scrie ' + o.scrie + ' ca să confirmi';
        da.disabled = true;
        camp.oninput = function () { da.disabled = camp.value.trim() !== o.scrie; };
      }
      function termina(v) {
        if (gata) return;
        gata = true;
        try { dlg.close(); } catch (e) { /* deja închis */ }
        resolve(v);
      }
      dlg.querySelector('.dlg-da').onclick = function () {
        if (o.scrie && camp.value.trim() !== o.scrie) return;
        termina(o.scrie ? camp.value.trim() : true);
      };
      dlg.querySelector('.dlg-nu').onclick = function () { termina(false); };
      dlg.oncancel = function (ev) { if (ev && ev.preventDefault) ev.preventDefault(); termina(false); };
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
    });
  }

  /**
   * Arată ceva ce trebuie notat (ex. utilizator + parolă temporară) în câmpuri selectabile —
   * un `alert()` nu se poate copia pe telefon.
   */
  function arataRezultat(opts) {
    const o = opts || {};
    return new Promise(function (resolve) {
      let dlg = document.getElementById('dlg-rezultat');
      if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'dlg-rezultat';
        dlg.className = 'dialog-suma';
        dlg.innerHTML =
          '<form method="dialog">' +
          '  <h2 class="dlg-titlu"></h2>' +
          '  <p class="mic dlg-detaliu"></p>' +
          '  <div class="dlg-campuri"></div>' +
          '  <div class="dialog-butoane"><button type="button" class="btn dlg-ok">Am notat</button></div>' +
          '</form>';
        document.body.appendChild(dlg);
      }
      let gata = false;
      dlg.querySelector('.dlg-titlu').textContent = o.titlu || 'De dat mai departe';
      dlg.querySelector('.dlg-detaliu').textContent = o.detaliu || '';
      const zona = dlg.querySelector('.dlg-campuri');
      zona.innerHTML = '';
      for (const linie of o.linii || []) {
        const et = document.createElement('label');
        et.textContent = linie.eticheta;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.readOnly = true;
        inp.value = linie.valoare;
        inp.addEventListener('focus', function () { inp.select(); });
        et.appendChild(inp);
        zona.appendChild(et);
      }
      function termina() {
        if (gata) return;
        gata = true;
        try { dlg.close(); } catch (e) { /* deja închis */ }
        resolve(true);
      }
      dlg.querySelector('.dlg-ok').onclick = termina;
      dlg.oncancel = function (ev) { if (ev && ev.preventDefault) ev.preventDefault(); termina(); };
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      setTimeout(function () {
        const primul = zona.querySelector('input');
        if (primul) { primul.focus(); primul.select(); }
      }, 30);
    });
  }

  return { bp, csrf, post, banner, cereSuma, cereCorectie, cereConfirmare, arataRezultat, sumaDinText, lei };
})();

/* Filtrul „De încasat / Toți" de pe Plăți și Raportul clasei. Fără JS se văd toți. */
(function () {
  const grup = document.querySelector('.filtre');
  if (!grup) return;
  const butoane = grup.querySelectorAll('[data-filtru]');
  const cheie = 'c1-filtru-' + location.pathname;
  function aplica(f) {
    butoane.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.filtru === f)); });
    document.querySelectorAll('.plata[data-de-incasat]').forEach(function (el) {
      el.classList.toggle('ascunsa', f === 'rest' && el.dataset.deIncasat !== '1');
    });
    try { sessionStorage.setItem(cheie, f); } catch (e) { /* mod privat */ }
  }
  butoane.forEach(function (b) { b.addEventListener('click', function () { aplica(b.dataset.filtru); }); });
  let initial = 'rest';
  try { initial = sessionStorage.getItem(cheie) || 'rest'; } catch (e) { /* mod privat */ }
  if (!document.querySelector('.plata[data-de-incasat="1"]')) initial = 'toti';
  aplica(initial);
})();

/* „Copiază pentru WhatsApp": ia rezumatul lunii de la server și îl dă mai departe.
   Pe telefon se deschide foaia de partajare (WhatsApp e acolo); pe desktop se copiază în clipboard. */
(function () {
  const butoane = document.querySelectorAll('[data-rezumat]');
  if (!butoane.length) return;
  const bp = document.body.dataset.bp || '';

  function spune(txt, tip) {
    if (window.c1 && window.c1.banner) window.c1.banner(txt, tip);
  }

  async function copiaza(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      // clipboard-ul cere HTTPS + permisiune; fallback vechi, dar merge și pe http
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e2) { /* nimic */ }
      ta.remove();
    }
    spune('Rezumatul e copiat — lipește-l în WhatsApp.', 'verde');
  }

  butoane.forEach(function (b) {
    b.addEventListener('click', async function () {
      b.disabled = true;
      try {
        const luna = b.dataset.luna ? '?luna=' + encodeURIComponent(b.dataset.luna) : '';
        const r = await fetch(bp + '/api/rezumat' + luna);
        const j = await r.json().catch(function () { return { ok: false, eroare: 'răspuns invalid' }; });
        if (!r.ok || !j.ok) throw new Error(j.eroare || 'eroare ' + r.status);

        if (navigator.share) {
          try {
            await navigator.share({ text: j.text });
            return; // trimis (sau ales WhatsApp) — nimic de copiat
          } catch (e) {
            if (e && e.name === 'AbortError') return; // a închis foaia de partajare
            // partajarea nu e disponibilă în acest context: rămâne copierea
          }
        }
        await copiaza(j.text);
      } catch (e) {
        spune('Nu s-a putut pregăti rezumatul: ' + e.message, 'rosu');
      } finally {
        b.disabled = false;
      }
    });
  });
})();

/* Butonul cu numele utilizatorului (dreapta sus): la atingere se deschide un mic meniu sub el,
   cu „Ieși din cont". Fără JS butonul e un simplu submit și scoate direct din cont.
   Meniul stă în <body> și e `position: fixed`, altfel `overflow-x: auto` al navbar-ului l-ar tăia. */
(function () {
  const form = document.querySelector('form[data-iesire]');
  if (!form) return;
  const buton = form.querySelector('button.cine');
  if (!buton) return;
  let meniu = null;

  function inchide() {
    if (!meniu) return;
    meniu.remove();
    meniu = null;
    document.removeEventListener('click', peAfara, true);
    document.removeEventListener('keydown', peTasta, true);
    window.removeEventListener('resize', inchide);
    window.removeEventListener('scroll', inchide, true);
  }

  function peAfara(ev) {
    if (meniu && !meniu.contains(ev.target) && !buton.contains(ev.target)) inchide();
  }

  function peTasta(ev) {
    if (ev.key === 'Escape') inchide();
  }

  buton.addEventListener('click', function (ev) {
    ev.preventDefault(); // nu trimitem formularul încă: întâi alegi din meniu
    if (meniu) return inchide();

    const campCsrf = form.querySelector('input[name="_csrf"]');
    meniu = document.createElement('div');
    meniu.className = 'meniu-user';
    meniu.setAttribute('role', 'menu');

    const f = document.createElement('form');
    f.method = 'post';
    f.action = form.getAttribute('action') || '';
    const ascuns = document.createElement('input');
    ascuns.type = 'hidden';
    ascuns.name = '_csrf';
    ascuns.value = campCsrf ? campCsrf.value : '';
    const b = document.createElement('button');
    b.type = 'submit';
    b.textContent = 'Ieși din cont';
    b.setAttribute('role', 'menuitem');
    f.appendChild(ascuns);
    f.appendChild(b);

    // „Cum se folosește" stă deasupra ieșirii din cont
    const ajutor = document.createElement('a');
    ajutor.href = (document.body.dataset.bp || '') + '/ajutor';
    ajutor.textContent = 'Cum se folosește';
    ajutor.setAttribute('role', 'menuitem');

    meniu.appendChild(ajutor);
    meniu.appendChild(f);
    document.body.appendChild(meniu);

    // chiar sub buton, aliniat la dreapta lui
    const drept = buton.getBoundingClientRect();
    meniu.style.top = Math.round(drept.bottom + 6) + 'px';
    meniu.style.right = Math.round(Math.max(8, window.innerWidth - drept.right)) + 'px';

    document.addEventListener('click', peAfara, true);
    document.addEventListener('keydown', peTasta, true);
    window.addEventListener('resize', inchide);
    window.addEventListener('scroll', inchide, true);
  });
})();
