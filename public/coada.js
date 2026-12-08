/*
 * The save queue for "Azi" (Today). Each tap becomes a change {date, childId, field, value};
 * it is sent immediately, and if the network drops it stays in localStorage and is resent automatically.
 * The key (date|child|field) keeps only the last value: the API receives absolute values, so this is safe.
 * Server errors (month closed, day blocked) are not retried; they are reported.
 * Works in Node (for tests) and in the browser (window.c1Coada).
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
      try {
        o = JSON.parse(storage.getItem(KEY) || '{}') || {};
      } catch {
        o = {};
      }
      const limit = now() - MAX_AGE;
      for (const k of Object.keys(o)) if (!o[k] || o[k].at < limit) delete o[k];
      return o;
    }
    function write(o) {
      try {
        if (Object.keys(o).length) storage.setItem(KEY, JSON.stringify(o));
        else storage.removeItem(KEY);
      } catch {
        /* storage full / private mode: stays in memory only */
      }
    }
    const key = (m) => m.date + '|' + m.childId + '|' + m.field;
    const unsaved = () => Object.keys(read()).length;

    function announce(state) {
      const s = { state, unsaved: unsaved() };
      for (const f of listeners) {
        try {
          f(s);
        } catch {
          /* ignore */
        }
      }
    }

    async function sendOne(m) {
      inProgress++;
      try {
        const resp = await send(m);
        const o = read();
        // remove only if no newer value for the same cell appeared in the meantime
        if (o[key(m)] && o[key(m)].at === m.at) {
          delete o[key(m)];
          write(o);
        }
        return { state: 'salvat', response: resp };
      } catch (e) {
        if (e && e.network) return { state: 'in-coada' };
        const o = read();
        if (o[key(m)] && o[key(m)].at === m.at) {
          delete o[key(m)];
          write(o);
        }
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
        if (r.state === 'in-coada') break; // still no network: do not insist now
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
