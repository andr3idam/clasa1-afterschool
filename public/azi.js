/* Ecranul „Azi": comutare instantă, salvare prin coadă (rezistă la rețea slabă), fără reload.
   Fără JS, butoanele fac POST normal. */
(function () {
  const { bp, csrf, banner } = window.c1;
  const stare = document.getElementById('stare-salvare');

  // trimite o modificare; erorile de rețea (și 5xx) sunt marcate ca reîncercabile
  async function trimite(m) {
    let r;
    try {
      r = await fetch(bp + '/api/azi', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ data: m.data, copilId: m.copilId, camp: m.camp, valoare: m.valoare }),
      });
    } catch (e) {
      throw Object.assign(new Error('fără conexiune'), { retea: true });
    }
    const j = await r.json().catch(() => ({ ok: false, eroare: 'răspuns invalid' }));
    if (r.status >= 500) throw Object.assign(new Error(j.eroare || 'server'), { retea: true });
    if (!r.ok || !j.ok) {
      const msg = j.eroare === 'csrf' ? 'sesiunea a expirat — reîncarcă pagina' : j.eroare || 'eroare ' + r.status;
      throw Object.assign(new Error(msg), { status: r.status });
    }
    return j;
  }

  const coada = window.c1Coada.creeazaCoada({ stocare: window.localStorage, trimite });

  function arataStare(s) {
    if (!stare) return;
    stare.dataset.stare = s.stare;
    stare.textContent =
      s.stare === 'salvat' ? 'Salvat ✓'
        : s.stare === 'se-salveaza' ? 'Se salvează…'
          : 'Nesalvat (' + s.nesalvate + ') — reîncerc automat';
  }
  coada.asculta(arataStare);

  function contor(c) {
    if (!c) return;
    const a = document.getElementById('c-prezenti');
    const b = document.getElementById('c-portii');
    if (a) a.textContent = c.prezenti;
    if (b) b.textContent = c.portii;
  }

  function picteaza(form, prezent, comanda) {
    const bPrez = form.querySelector('[data-camp=prezent]');
    const bMas = form.querySelector('[data-camp=comanda]');
    bPrez.dataset.activ = prezent ? '1' : '0';
    bPrez.className = 'tap stare ' + (prezent ? 'prezent' : 'absent');
    bPrez.textContent = prezent ? 'Prezent' : 'Absent';
    bMas.dataset.activ = comanda ? '1' : '0';
    bMas.className = 'tap masa ' + (comanda && prezent ? 'are' : '');
    bMas.textContent = comanda && prezent ? '🍽 Masă' : 'Fără masă';
    bMas.disabled = !prezent;
  }

  // modificări rămase nesalvate de data trecută (alt tab / telefonul s-a închis): arată-le pe ecran
  function aplicaDinCoada() {
    for (const m of coada.toate()) {
      const form = document.querySelector('.rind[data-copil="' + m.copilId + '"]');
      if (!form || form.querySelector('[name=data]').value !== m.data) continue;
      const bPrez = form.querySelector('[data-camp=prezent]');
      const bMas = form.querySelector('[data-camp=comanda]');
      const p = m.camp === 'prezent' ? !!m.valoare : bPrez.dataset.activ === '1';
      const c = m.camp === 'comanda' ? !!m.valoare : bMas.dataset.activ === '1';
      picteaza(form, p, c);
    }
  }

  document.querySelectorAll('.rind').forEach(function (form) {
    form.addEventListener('submit', function (ev) {
      const buton = ev.submitter;
      if (!buton || !buton.dataset.camp) return;
      ev.preventDefault();

      const data = form.querySelector('[name=data]').value;
      const copilId = Number(form.dataset.copil);
      const camp = buton.dataset.camp;
      const nou = buton.dataset.activ !== '1' ? 1 : 0;
      const bPrez = form.querySelector('[data-camp=prezent]');
      const bMas = form.querySelector('[data-camp=comanda]');
      const inainte = { prezent: bPrez.dataset.activ === '1', comanda: bMas.dataset.activ === '1' };
      const dupa = { ...inainte, [camp]: !!nou };
      picteaza(form, dupa.prezent, dupa.comanda); // optimist

      coada.adauga({ data: data, copilId: copilId, camp: camp, valoare: nou }).then(function (rez) {
        if (rez.stare === 'salvat') {
          picteaza(form, rez.raspuns.prezent, rez.raspuns.comanda);
          contor(rez.raspuns.contor);
          if (rez.raspuns.avertisment) banner(rez.raspuns.avertisment, 'galben');
        } else if (rez.stare === 'refuzat') {
          picteaza(form, inainte.prezent, inainte.comanda);
          banner('Nu s-a salvat: ' + rez.eroare, 'rosu');
        }
        // 'in-coada': rămâne afișat, se trimite când revine rețeaua
      });
    });
  });

  // reîncercări: când revine rețeaua, când revii în aplicație și periodic
  window.addEventListener('online', function () { coada.reincearca(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') coada.reincearca();
  });
  setInterval(function () { if (coada.nesalvate()) coada.reincearca(); }, 8000);

  // avertisment la plecarea de pe pagină cu modificări nesalvate
  window.addEventListener('beforeunload', function (ev) {
    if (coada.nesalvate() || coada.ocupat()) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });
  document.querySelectorAll('a[href]').forEach(function (a) {
    a.addEventListener('click', async function (ev) {
      if (!coada.nesalvate()) return;
      ev.preventDefault();
      await coada.reincearca();
      if (!coada.nesalvate()) { location.href = a.href; return; }
      const pleaca = await window.c1.cereConfirmare({
        titlu: 'Ai modificări nesalvate',
        detaliu: coada.nesalvate() + ' notări nu au ajuns încă la server (fără conexiune). Rămân pe telefon și ' +
          'se trimit automat când deschizi din nou ecranul Azi.',
        etichetaButon: 'Pleacă oricum',
      });
      if (pleaca) location.href = a.href;
    });
  });

  aplicaDinCoada();
  if (coada.nesalvate()) { arataStare({ stare: 'nesalvat', nesalvate: coada.nesalvate() }); coada.reincearca(); }
})();
