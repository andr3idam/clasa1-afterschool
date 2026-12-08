/* Common utilities. No dependencies, no build. */
window.c1 = (function () {
  const body = document.body;
  const bp = body.dataset.bp || '';
  const csrf = body.dataset.csrf || '';

  async function post(filePath, payload) {
    const r = await fetch(bp + filePath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify(payload || {}),
    });
    const j = await r.json().catch(() => ({ ok: false, error: 'răspuns invalid' }));
    if (!r.ok || !j.ok) throw new Error(j.error || 'eroare ' + r.status);
    return j;
  }

  let timer = null;
  function banner(txt, type) {
    const el = document.getElementById('banner');
    if (!el) return;
    el.textContent = txt;
    el.className = 'banner ' + (type || '');
    el.scrollIntoView({ block: 'nearest' });
    clearTimeout(timer);
    timer = setTimeout(function () {
      el.classList.add('ascuns');
    }, 6000);
  }

  /** „1.234,5" / „1234,50" / „1234.5" → 1234.5 ; anything else → NaN */
  function amountFromText(txt) {
    const clean = String(txt || '')
      .replace(/\s|lei/gi, '')
      .replace(/\.(?=\d{3}\b)/g, '')
      .replace(',', '.');
    const n = Number(clean);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }

  function lei(n) {
    return (
      Number(n || 0)
        .toFixed(2)
        .replace('.', ',') + ' lei'
    );
  }

  /**
   * Amount dialog built by the app: own theme, numeric keyboard, inline validation.
   *
   * WARNING: the promise is resolved exclusively from our own handlers (buttons, Esc). We do NOT rely
   * on the `close` event of <dialog>: some builds (headless Chromium, WebView) do not
   * emit it at all for a `close()` called from code; the dialog closes and the amount is silently lost.
   */
  function amountDialog(options) {
    const o = options || {};
    const id = o.id || 'dlg-suma';
    const withReason = !!o.reason;
    const max = Number(o.max || 0);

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
          (withReason ? 'Cât se scoate (lei)' : 'Sumă (lei)') +
          '    <input class="suma-mare dlg-suma" type="text" inputmode="decimal" autocomplete="off" autocapitalize="none">' +
          '  </label>' +
          (withReason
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

      const amountField = dlg.querySelector('.dlg-suma');
      const reasonField = dlg.querySelector('.dlg-motiv');
      const error = dlg.querySelector('.dialog-eroare');
      let done = false;

      dlg.querySelector('.dlg-titlu').textContent = o.title || 'Sumă';
      dlg.querySelector('.dlg-detaliu').textContent = o.detail || (max ? 'Rest de plată: ' + lei(max) : '');
      dlg.querySelector('.dlg-ok').textContent = o.buttonLabel || (withReason ? 'Scoate suma' : 'Înregistrează');
      const initial = o.initialValue !== undefined ? o.initialValue : max;
      amountField.value = Number(initial || 0)
        .toFixed(2)
        .replace('.', ',');
      if (reasonField) reasonField.value = '';
      error.hidden = true;
      error.textContent = '';

      function finish(value) {
        if (done) return;
        done = true;
        try {
          dlg.close();
        } catch {
          /* the dialog may already be closed */
        }
        resolve(value);
      }

      function showError(txt, field) {
        error.textContent = txt;
        error.hidden = false;
        const c = field || amountField;
        c.focus();
        c.select();
      }

      function attempt() {
        const amount = amountFromText(amountField.value);
        if (!Number.isFinite(amount)) return showError('Scrie o sumă, de exemplu 250 sau 250,50.');
        if (amount <= 0) return showError('Suma trebuie să fie mai mare decât 0.');
        if (max > 0 && amount > max + 0.005) {
          return showError('Maxim ' + lei(max) + ' aici; o sumă mai mare nu se poate înregistra.');
        }
        let reason = '';
        if (withReason) {
          reason = (reasonField.value || '').trim();
          if (reason.length < 3) {
            return showError('Scrie motivul corecției, ca să se știe de ce.', reasonField);
          }
        }
        finish(withReason ? { amount: amount, reason: reason } : amount);
      }

      dlg.querySelector('.dlg-ok').onclick = attempt;
      dlg.querySelector('.dlg-anuleaza').onclick = function () {
        finish(null);
      };
      // Esc closes the dialog without going through the buttons: we handle that case too
      dlg.oncancel = function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        finish(null);
      };
      amountField.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          attempt();
        }
      });
      if (reasonField) {
        reasonField.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            attempt();
          }
        });
      }

      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      setTimeout(function () {
        amountField.focus();
        amountField.select();
      }, 30);
    });
  }

  /** Asks for an amount: returns the number, or null if cancelled. */
  function askAmount(opts) {
    return amountDialog(Object.assign({}, opts, { id: 'dlg-suma', reason: false }));
  }

  /** Payment correction: amount + mandatory reason. Returns { amount, reason }, or null. */
  function askCorrection(opts) {
    return amountDialog(Object.assign({}, opts, { id: 'dlg-corectie', reason: true }));
  }

  /**
   * Confirmation in the app's style (not the browser's plain `confirm()`).
   * Returns true/false.
   */
  function askConfirmation(opts) {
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
      let done = false;
      dlg.querySelector('.dlg-titlu').textContent = o.title || 'Sigur?';
      dlg.querySelector('.dlg-detaliu').textContent = o.detail || '';
      dlg.querySelector('.dlg-da').textContent = o.buttonLabel || 'Da';
      dlg.querySelector('.dlg-da').className = 'btn dlg-da' + (o.dangerous ? ' rosu' : '');
      // typed confirmation (for deletions): the button is enabled only when the text is exactly `o.write`
      const field = dlg.querySelector('.dlg-scrie');
      const label = dlg.querySelector('.dlg-scrie-l');
      const yes = dlg.querySelector('.dlg-da');
      label.hidden = !o.write;
      field.value = '';
      field.oninput = null;
      yes.disabled = false;
      // names are typed on a normal keyboard; YYYY-MM (the month) on a numeric keyboard
      field.setAttribute('inputmode', o.inputType === 'text' ? 'text' : 'numeric');
      field.setAttribute('autocapitalize', o.inputType === 'text' ? 'words' : 'none');
      if (o.write) {
        dlg.querySelector('.dlg-scrie-t').textContent = 'Scrie ' + o.write + ' ca să confirmi';
        yes.disabled = true;
        field.oninput = function () {
          yes.disabled = field.value.trim() !== o.write;
        };
      }
      function finish(v) {
        if (done) return;
        done = true;
        try {
          dlg.close();
        } catch {
          /* already closed */
        }
        resolve(v);
      }
      dlg.querySelector('.dlg-da').onclick = function () {
        if (o.write && field.value.trim() !== o.write) return;
        finish(o.write ? field.value.trim() : true);
      };
      dlg.querySelector('.dlg-nu').onclick = function () {
        finish(false);
      };
      dlg.oncancel = function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        finish(false);
      };
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
    });
  }

  /**
   * Shows something that must be written down (e.g. username + temporary password) in selectable fields:
   * an `alert()` cannot be copied on a phone.
   */
  function showResult(opts) {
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
      let done = false;
      dlg.querySelector('.dlg-titlu').textContent = o.title || 'De dat mai departe';
      dlg.querySelector('.dlg-detaliu').textContent = o.detail || '';
      const zone = dlg.querySelector('.dlg-campuri');
      zone.innerHTML = '';
      for (const line of o.lines || []) {
        const labelEl = document.createElement('label');
        labelEl.textContent = line.label;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.readOnly = true;
        inp.value = line.value;
        inp.addEventListener('focus', function () {
          inp.select();
        });
        labelEl.appendChild(inp);
        zone.appendChild(labelEl);
      }
      function finish() {
        if (done) return;
        done = true;
        try {
          dlg.close();
        } catch {
          /* already closed */
        }
        resolve(true);
      }
      dlg.querySelector('.dlg-ok').onclick = finish;
      dlg.oncancel = function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        finish();
      };
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      setTimeout(function () {
        const first = zone.querySelector('input');
        if (first) {
          first.focus();
          first.select();
        }
      }, 30);
    });
  }

  return { bp, csrf, post, banner, askAmount, askCorrection, askConfirmation, showResult, amountFromText, lei };
})();

/* The "De încasat / Toți" filter on Payments and the Class report. Without JS everyone is shown. */
(function () {
  const group = document.querySelector('.filtre');
  if (!group) return;
  const buttons = group.querySelectorAll('[data-filtru]');
  const key = 'c1-filtru-' + location.pathname;
  function apply(f) {
    buttons.forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.filtru === f));
    });
    document.querySelectorAll('.plata[data-de-incasat]').forEach(function (el) {
      el.classList.toggle('ascunsa', f === 'rest' && el.dataset.deIncasat !== '1');
    });
    try {
      sessionStorage.setItem(key, f);
    } catch {
      /* private mode */
    }
  }
  buttons.forEach(function (b) {
    b.addEventListener('click', function () {
      apply(b.dataset.filtru);
    });
  });
  let initial = 'rest';
  try {
    initial = sessionStorage.getItem(key) || 'rest';
  } catch {
    /* private mode */
  }
  if (!document.querySelector('.plata[data-de-incasat="1"]')) initial = 'toti';
  apply(initial);
})();

/* "Copiază pentru WhatsApp": fetches the month summary from the server and passes it on.
   On a phone the share sheet opens (WhatsApp is there); on desktop it is copied to the clipboard. */
(function () {
  const buttons = document.querySelectorAll('[data-rezumat]');
  if (!buttons.length) return;
  const bp = document.body.dataset.bp || '';

  function say(txt, type) {
    if (window.c1 && window.c1.banner) window.c1.banner(txt, type);
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // the clipboard needs HTTPS + permission; old fallback, but it works on http too
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-1000px';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
      } catch {
        /* nothing */
      }
      textarea.remove();
    }
    say('Rezumatul e copiat — lipește-l în WhatsApp.', 'verde');
  }

  buttons.forEach(function (b) {
    b.addEventListener('click', async function () {
      b.disabled = true;
      try {
        const month = b.dataset.luna ? '?luna=' + encodeURIComponent(b.dataset.luna) : '';
        const r = await fetch(bp + '/api/rezumat' + month);
        const j = await r.json().catch(function () {
          return { ok: false, error: 'răspuns invalid' };
        });
        if (!r.ok || !j.ok) throw new Error(j.error || 'eroare ' + r.status);

        if (navigator.share) {
          try {
            await navigator.share({ text: j.text });
            return; // sent (or WhatsApp chosen): nothing to copy
          } catch (e) {
            if (e && e.name === 'AbortError') return; // closed the share sheet
            // sharing is not available in this context: fall back to copying
          }
        }
        await copy(j.text);
      } catch (e) {
        say('Nu s-a putut pregăti rezumatul: ' + e.message, 'rosu');
      } finally {
        b.disabled = false;
      }
    });
  });
})();

/* The button with the user's name (top right): on tap a small menu opens under it,
   with "Ieși din cont". Without JS the button is a plain submit and logs out directly.
   The menu lives in <body> and is `position: fixed`, otherwise the navbar's `overflow-x: auto` would clip it. */
(function () {
  const form = document.querySelector('form[data-iesire]');
  if (!form) return;
  const button = form.querySelector('button.cine');
  if (!button) return;
  let menu = null;

  function close() {
    if (!menu) return;
    menu.remove();
    menu = null;
    document.removeEventListener('click', onOutsideClick, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', close, true);
  }

  function onOutsideClick(ev) {
    if (menu && !menu.contains(ev.target) && !button.contains(ev.target)) close();
  }

  function onKey(ev) {
    if (ev.key === 'Escape') close();
  }

  button.addEventListener('click', function (ev) {
    ev.preventDefault(); // do not submit the form yet: first choose from the menu
    if (menu) return close();

    const csrfField = form.querySelector('input[name="_csrf"]');
    menu = document.createElement('div');
    menu.className = 'meniu-user';
    menu.setAttribute('role', 'menu');

    const f = document.createElement('form');
    f.method = 'post';
    f.action = form.getAttribute('action') || '';
    const hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.name = '_csrf';
    hidden.value = csrfField ? csrfField.value : '';
    const b = document.createElement('button');
    b.type = 'submit';
    b.textContent = 'Ieși din cont';
    b.setAttribute('role', 'menuitem');
    f.appendChild(hidden);
    f.appendChild(b);

    // "Cum se folosește" sits above the logout
    const help = document.createElement('a');
    help.href = (document.body.dataset.bp || '') + '/ajutor';
    help.textContent = 'Cum se folosește';
    help.setAttribute('role', 'menuitem');

    menu.appendChild(help);
    menu.appendChild(f);
    document.body.appendChild(menu);

    // right under the button, aligned to its right
    const right = button.getBoundingClientRect();
    menu.style.top = Math.round(right.bottom + 6) + 'px';
    menu.style.right = Math.round(Math.max(8, window.innerWidth - right.right)) + 'px';

    document.addEventListener('click', onOutsideClick, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
  });
})();
