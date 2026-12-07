/*
 * Coada de salvare pentru „Azi". Fiecare atingere devine o modificare {data, copilId, camp, valoare};
 * se trimite imediat, iar dacă rețeaua cade rămâne în localStorage și se retrimite automat.
 * Cheia (data|copil|câmp) păstrează doar ultima valoare: API-ul primește valori absolute, deci e sigur.
 * Erorile de la server (luna închisă, zi blocată) nu se reîncearcă — se raportează.
 * Merge și în Node (pentru teste) și în browser (window.c1Coada).
 */
(function (root) {
  'use strict';

  const KEY = 'c1-coada';
  const MAX_AGE = 12 * 3600 * 1000;

  function createQueue({ storage, send, now = () => Date.now() }) {
    const listeners = [];
    let inProgress = 0;

    function read() {
      let o = {};
      try { o = JSON.parse(storage.getItem(KEY) || '{}') || {}; } catch (e) { o = {}; }
      const limit = now() - MAX_AGE;
      for (const k of Object.keys(o)) if (!o[k] || o[k].at < limit) delete o[k];
      return o;
    }
    function write(o) {
      try {
        if (Object.keys(o).length) storage.setItem(KEY, JSON.stringify(o));
        else storage.removeItem(KEY);
      } catch (e) { /* stocare plină / mod privat: rămâne doar în memorie */ }
    }
    const key = (m) => m.date + '|' + m.childId + '|' + m.field;
    const unsaved = () => Object.keys(read()).length;

    function announce(state) {
      const s = { state, unsaved: unsaved() };
      for (const f of listeners) { try { f(s); } catch (e) { /* ignoră */ } }
    }

    async function sendOne(m) {
      inProgress++;
      try {
        const resp = await send(m);
        const o = read();
        // scoate doar dacă între timp nu a apărut o valoare mai nouă pentru aceeași celulă
        if (o[key(m)] && o[key(m)].at === m.at) { delete o[key(m)]; write(o); }
        return { state: 'salvat', response: resp };
      } catch (e) {
        if (e && e.network) return { state: 'in-coada' };
        const o = read();
        if (o[key(m)] && o[key(m)].at === m.at) { delete o[key(m)]; write(o); }
        return { state: 'refuzat', error: (e && e.message) || 'eroare' };
      } finally {
        inProgress--;
      }
    }

    async function add(change) {
      const m = { ...change, at: now() };
      const o = read();
      o[key(m)] = m;
      write(o);
      announce('se-salveaza');
      const result = await sendOne(m);
      announce(unsaved() ? 'nesalvat' : 'salvat');
      return result;
    }

    async function retry() {
      const all = Object.values(read());
      if (!all.length) return;
      announce('se-salveaza');
      for (const m of all) {
        const r = await sendOne(m);
        if (r.state === 'in-coada') break; // tot fără rețea: nu insista acum
      }
      announce(unsaved() ? 'nesalvat' : 'salvat');
    }

    return {
      add,
      retry,
      unsaved,
      busy: () => inProgress > 0,
      listen: (f) => listeners.push(f),
      all: () => Object.values(read()),
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createQueue };
  else root.c1Queue = { createQueue };
})(typeof window !== 'undefined' ? window : globalThis);
