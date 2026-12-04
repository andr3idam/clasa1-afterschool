'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const COST = 12;

async function hashParola(p) {
  return bcrypt.hash(String(p), COST);
}

async function verificaParola(p, hash) {
  try {
    return await bcrypt.compare(String(p), String(hash));
  } catch {
    return false;
  }
}

function semneaza(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

/**
 * Token de sesiune: `id.versiune.expirare.semnătură`. Versiunea vine din `utilizatori.sesiune_ver`
 * și crește la schimbarea/resetarea parolei și la dezactivare — toate sesiunile vechi cad.
 * Token-urile vechi `id.expirare.semnătură` (dinainte de versiuni) se citesc ca versiunea 0.
 *
 * `rotunjireMs` rotunjește expirarea în sus la un multiplu (ex. o oră). Folosit la reînnoirea
 * glisantă: două cereri în același interval produc exact același token, deci nu se calcă pe
 * cookie unul altuia (altfel o cerere paralelă ar putea schimba tokenul sub un POST în zbor).
 */
function tokenSesiune(userId, ttlMs, secret, versiune = 0, rotunjireMs = 0, acum = Date.now()) {
  let exp = acum + ttlMs;
  if (rotunjireMs > 0) exp = Math.ceil(exp / rotunjireMs) * rotunjireMs;
  const base = `${userId}.${Number(versiune) || 0}.${exp}`;
  return `${base}.${semneaza(secret, base)}`;
}

function citesteToken(token, secret, acum = Date.now()) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [id, ver, exp, sig] = parts.length === 4 ? parts : [parts[0], '0', parts[1], parts[2]];
  const base = parts.length === 4 ? `${id}.${ver}.${exp}` : `${id}.${exp}`;
  const expected = semneaza(secret, base);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const expN = Number(exp);
  if (!Number.isFinite(expN) || expN < acum) return null;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  const versiune = Number(ver);
  if (!Number.isInteger(versiune) || versiune < 0) return null;
  return { userId, versiune, exp: expN };
}

function csrfPentru(secret, token) {
  return semneaza(secret, 'csrf:' + String(token));
}

function csrfValid(secret, token, primit) {
  if (!token || !primit) return false;
  const expected = Buffer.from(csrfPentru(secret, token));
  const got = Buffer.from(String(primit));
  if (expected.length !== got.length) return false;
  return crypto.timingSafeEqual(expected, got);
}

function limiter({ max = 10, fereastraMs = 15 * 60 * 1000 } = {}) {
  const map = new Map();
  return {
    verifica(key) {
      const t = Date.now();
      let e = map.get(key);
      if (!e || e.reset < t) {
        e = { count: 0, reset: t + fereastraMs };
        map.set(key, e);
      }
      e.count += 1;
      if (e.count > max) return { ok: false, retryAfter: Math.max(1, Math.ceil((e.reset - t) / 1000)) };
      return { ok: true };
    },
    reset(key) {
      map.delete(key);
    },
    /** Blocat acum, fără să numere o încercare nouă. */
    blocat(key) {
      const e = map.get(key);
      if (!e || e.reset < Date.now() || e.count < max) return null;
      return Math.max(1, Math.ceil((e.reset - Date.now()) / 1000));
    },
    _map: map,
  };
}

function parolaTemporara() {
  const alfabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = crypto.randomBytes(8);
  for (const b of bytes) out += alfabet[b % alfabet.length];
  return out;
}

module.exports = {
  hashParola,
  verificaParola,
  tokenSesiune,
  citesteToken,
  csrfPentru,
  csrfValid,
  limiter,
  parolaTemporara,
};
