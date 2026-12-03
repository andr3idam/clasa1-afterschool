/* Ecranul „Azi": comutare instantă, fără reload. Fără JS, butoanele fac POST normal. */
(function () {
  const { post, banner } = window.c1;

  function contor(c) {
    if (!c) return;
    const a = document.getElementById('c-prezenti');
    const b = document.getElementById('c-portii');
    if (a) a.textContent = c.prezenti;
    if (b) b.textContent = c.portii;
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

      // optimist: arată imediat noua stare
      function picteaza(prezent, comanda) {
        bPrez.dataset.activ = prezent ? '1' : '0';
        bPrez.className = 'tap stare ' + (prezent ? 'prezent' : 'absent');
        bPrez.textContent = prezent ? 'Prezent' : 'Absent';
        bMas.dataset.activ = comanda ? '1' : '0';
        bMas.className = 'tap masa ' + (comanda && prezent ? 'are' : '');
        bMas.textContent = comanda && prezent ? '🍽 Masă' : 'Fără masă';
        bMas.disabled = !prezent;
      }

      const inainte = {
        prezent: bPrez.dataset.activ === '1',
        comanda: bMas.dataset.activ === '1',
      };
      const dupa = { ...inainte, [camp]: !!nou };
      picteaza(dupa.prezent, dupa.comanda);

      post('/api/azi', { data: data, copilId: copilId, camp: camp, valoare: nou })
        .then(function (j) {
          picteaza(j.prezent, j.comanda);
          contor(j.contor);
          if (j.avertisment) banner(j.avertisment, 'galben');
        })
        .catch(function (e) {
          picteaza(inainte.prezent, inainte.comanda);
          banner('Nu s-a salvat: ' + e.message, 'rosu');
        });
    });
  });

  const meniu = document.getElementById('meniu');
  if (meniu) {
    let ultim = meniu.value;
    meniu.addEventListener('blur', function () {
      if (meniu.value === ultim) return;
      const form = meniu.closest('form');
      const data = form.querySelector('[name=data]').value;
      post('/api/meniu', { data: data, meniu: meniu.value })
        .then(function () { ultim = meniu.value; })
        .catch(function (e) { banner('Meniul nu s-a salvat: ' + e.message, 'rosu'); });
    });
  }
})();
