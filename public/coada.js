/*
 * Coada de salvare pentru „Azi". Fiecare atingere devine o modificare {data, copilId, camp, valoare};
 * se trimite imediat, iar dacă rețeaua cade rămâne în localStorage și se retrimite automat.
 * Cheia (data|copil|câmp) păstrează doar ultima valoare: API-ul primește valori absolute, deci e sigur.
 * Erorile de la server (luna închisă, zi blocată) nu se reîncearcă — se raportează.
 * Merge și în Node (pentru teste) și în browser (window.c1Coada).
 */
(function (radacina) {
  'use strict';

  const CHEIE = 'c1-coada';
  const VECHIME_MAX = 12 * 3600 * 1000;

  function creeazaCoada({ stocare, trimite, acum = () => Date.now() }) {
    const ascultatori = [];
    let inLucru = 0;

    function citeste() {
      let o = {};
      try { o = JSON.parse(stocare.getItem(CHEIE) || '{}') || {}; } catch (e) { o = {}; }
      const limita = acum() - VECHIME_MAX;
      for (const k of Object.keys(o)) if (!o[k] || o[k].la < limita) delete o[k];
      return o;
    }
    function scrie(o) {
      try {
        if (Object.keys(o).length) stocare.setItem(CHEIE, JSON.stringify(o));
        else stocare.removeItem(CHEIE);
      } catch (e) { /* stocare plină / mod privat: rămâne doar în memorie */ }
    }
    const cheie = (m) => m.data + '|' + m.copilId + '|' + m.camp;
    const nesalvate = () => Object.keys(citeste()).length;

    function anunta(stare) {
      const s = { stare, nesalvate: nesalvate() };
      for (const f of ascultatori) { try { f(s); } catch (e) { /* ignoră */ } }
    }

    async function trimiteUna(m) {
      inLucru++;
      try {
        const rasp = await trimite(m);
        const o = citeste();
        // scoate doar dacă între timp nu a apărut o valoare mai nouă pentru aceeași celulă
        if (o[cheie(m)] && o[cheie(m)].la === m.la) { delete o[cheie(m)]; scrie(o); }
        return { stare: 'salvat', raspuns: rasp };
      } catch (e) {
        if (e && e.retea) return { stare: 'in-coada' };
        const o = citeste();
        if (o[cheie(m)] && o[cheie(m)].la === m.la) { delete o[cheie(m)]; scrie(o); }
        return { stare: 'refuzat', eroare: (e && e.message) || 'eroare' };
      } finally {
        inLucru--;
      }
    }

    async function adauga(modificare) {
      const m = { ...modificare, la: acum() };
      const o = citeste();
      o[cheie(m)] = m;
      scrie(o);
      anunta('se-salveaza');
      const rez = await trimiteUna(m);
      anunta(nesalvate() ? 'nesalvat' : 'salvat');
      return rez;
    }

    async function reincearca() {
      const toate = Object.values(citeste());
      if (!toate.length) return;
      anunta('se-salveaza');
      for (const m of toate) {
        const r = await trimiteUna(m);
        if (r.stare === 'in-coada') break; // tot fără rețea: nu insista acum
      }
      anunta(nesalvate() ? 'nesalvat' : 'salvat');
    }

    return {
      adauga,
      reincearca,
      nesalvate,
      ocupat: () => inLucru > 0,
      asculta: (f) => ascultatori.push(f),
      toate: () => Object.values(citeste()),
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { creeazaCoada };
  else radacina.c1Coada = { creeazaCoada };
})(typeof window !== 'undefined' ? window : globalThis);
