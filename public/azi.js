/* "Azi" (Today) screen: instant toggling, saving through a queue (survives a weak network), no reload.
   Without JS, the buttons do a normal POST. */
(function () {
  const { bp, csrf, banner } = window.c1;
  const state = document.getElementById('stare-salvare');

  // send a change; network errors (and 5xx) are marked as retryable
  async function send(m) {
    let r;
    try {
      r = await fetch(bp + '/api/azi', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ date: m.date, childId: m.childId, field: m.field, value: m.value }),
      });
    } catch {
      throw Object.assign(new Error('fără conexiune'), { network: true });
    }
    const j = await r.json().catch(() => ({ ok: false, error: 'răspuns invalid' }));
    if (r.status >= 500) throw Object.assign(new Error(j.error || 'server'), { network: true });
    if (!r.ok || !j.ok) {
      const msg = j.error === 'csrf' ? 'sesiunea a expirat — reîncarcă pagina' : j.error || 'eroare ' + r.status;
      throw Object.assign(new Error(msg), { status: r.status });
    }
    return j;
  }

  const queue = window.c1Queue.createQueue({ storage: window.localStorage, send });

  function showState(s) {
    if (!state) return;
    state.dataset.stare = s.state;
    state.textContent =
      s.state === 'salvat' ? 'Salvat ✓' : s.state === 'se-salveaza' ? 'Se salvează…' : 'Nesalvat (' + s.unsaved + ') — reîncerc automat';
  }
  queue.listen(showState);

  function counter(c) {
    if (!c) return;
    const a = document.getElementById('c-prezenti');
    const b = document.getElementById('c-portii');
    if (a) a.textContent = c.presentCount;
    if (b) b.textContent = c.portions;
  }

  function paint(form, present, meal_order) {
    const bPresent = form.querySelector('[data-camp=present]');
    const bMeal = form.querySelector('[data-camp=meal_order]');
    bPresent.dataset.activ = present ? '1' : '0';
    bPresent.className = 'tick ' + (present ? 'tick-on' : 'tick-off');
    bPresent.setAttribute('aria-pressed', String(!!present));
    bPresent.textContent = present ? 'Prezent' : 'Absent';
    bMeal.dataset.activ = meal_order ? '1' : '0';
    bMeal.className = 'mealChip ' + (meal_order && present ? 'chip-on' : 'chip-off');
    bMeal.setAttribute('aria-pressed', String(!!(meal_order && present)));
    bMeal.textContent = meal_order && present ? '🍽 Masă' : 'Fără masă';
    bMeal.disabled = !present;
  }

  // changes left unsaved last time (another tab / the phone was closed): show them on screen
  function applyFromQueue() {
    for (const m of queue.all()) {
      const form = document.querySelector('.rind[data-copil="' + m.childId + '"]');
      if (!form || form.querySelector('[name=date]').value !== m.date) continue;
      const bPresent = form.querySelector('[data-camp=present]');
      const bMeal = form.querySelector('[data-camp=meal_order]');
      const p = m.field === 'present' ? !!m.value : bPresent.dataset.activ === '1';
      const c = m.field === 'meal_order' ? !!m.value : bMeal.dataset.activ === '1';
      paint(form, p, c);
    }
  }

  document.querySelectorAll('.rind').forEach(function (form) {
    form.addEventListener('submit', function (ev) {
      const button = ev.submitter;
      if (!button || !button.dataset.camp) return;
      ev.preventDefault();

      const date = form.querySelector('[name=date]').value;
      const childId = Number(form.dataset.copil);
      const field = button.dataset.camp;
      const fresh = button.dataset.activ !== '1' ? 1 : 0;
      const bPresent = form.querySelector('[data-camp=present]');
      const bMeal = form.querySelector('[data-camp=meal_order]');
      const before = { present: bPresent.dataset.activ === '1', meal_order: bMeal.dataset.activ === '1' };
      const after = { ...before, [field]: !!fresh };
      paint(form, after.present, after.meal_order); // optimistic

      queue.add({ date: date, childId: childId, field: field, value: fresh }).then(function (result) {
        if (result.state === 'salvat') {
          paint(form, result.response.present, result.response.meal_order);
          counter(result.response.counter);
          if (result.response.warning) banner(result.response.warning, 'galben');
        } else if (result.state === 'refuzat') {
          paint(form, before.present, before.meal_order);
          banner('Nu s-a salvat: ' + result.error, 'rosu');
        } else if (result.state === 'in-coada') {
          // queued: stays displayed, sent when the network returns
          askSync();
        }
      });
    });
  });

  // retries: when the network returns, when you come back to the app, and periodically
  window.addEventListener('online', function () {
    queue.retry();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') queue.retry();
  });
  setInterval(function () {
    if (queue.unsaved()) queue.retry();
  }, 8000);

  // Background Sync: with a service worker, ask the browser to wake the page when the
  // network comes back (the tab may be in the background; the phone may have slept).
  function askSync() {
    if (!('serviceWorker' in navigator) || !('SyncManager' in window)) return;
    navigator.serviceWorker.ready
      .then(function (reg) {
        return reg.sync.register('c1-coada');
      })
      .catch(function () {
        /* unsupported or denied: the listeners above still retry */
      });
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      if (ev.data && ev.data.type === 'c1-flush') queue.retry();
    });
  }
  window.addEventListener('offline', askSync);
  if (queue.unsaved()) askSync();

  // warning when leaving the page with unsaved changes
  window.addEventListener('beforeunload', function (ev) {
    if (queue.unsaved() || queue.busy()) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });
  document.querySelectorAll('a[href]').forEach(function (a) {
    a.addEventListener('click', async function (ev) {
      if (!queue.unsaved()) return;
      ev.preventDefault();
      await queue.retry();
      if (!queue.unsaved()) {
        location.href = a.href;
        return;
      }
      const leaves = await window.c1.askConfirmation({
        title: 'Ai modificări nesalvate',
        detail:
          queue.unsaved() +
          ' notări nu au ajuns încă la server (fără conexiune). Rămân pe telefon și ' +
          'se trimit automat când deschizi din nou ecranul Azi.',
        buttonLabel: 'Pleacă oricum',
      });
      if (leaves) location.href = a.href;
    });
  });

  // „marchează liberă" sits under the date now, so it gets a confirmation: a stray tap would
  // take the day out of the invoice (marks are kept, the banner offers „Am ținut program azi").
  const formLibera = document.querySelector('form[data-libera]');
  if (formLibera) {
    formLibera.addEventListener('submit', async function (ev) {
      if (formLibera.dataset.trimis) return;
      ev.preventDefault();
      const sigur = await window.c1.askConfirmation({
        title: 'Marchezi ziua liberă?',
        detail: 'Ziua nu se mai taxează și nu intră în factură. Prezența notată rămâne — poți reveni oricând cu „Am ținut program azi".',
        buttonLabel: 'Da, liberă',
      });
      if (!sigur) return;
      formLibera.dataset.trimis = '1';
      formLibera.submit();
    });
  }

  applyFromQueue();
  if (queue.unsaved()) {
    showState({ state: 'nesalvat', unsaved: queue.unsaved() });
    queue.retry();
  }
})();
