'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const COST = 12;

async function hashPassword(p) {
  return bcrypt.hash(String(p), COST);
}

async function verifyPassword(p, hash) {
  try {
    return await bcrypt.compare(String(p), String(hash));
  } catch {
    return false;
  }
}

function sign(secret, payload) {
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
function sessionToken(userId, ttlMs, secret, version = 0, roundingMs = 0, now = Date.now()) {
  let exp = now + ttlMs;
  if (roundingMs > 0) exp = Math.ceil(exp / roundingMs) * roundingMs;
  const base = `${userId}.${Number(version) || 0}.${exp}`;
  return `${base}.${sign(secret, base)}`;
}

function readToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [id, versionStr, exp, sig] = parts.length === 4 ? parts : [parts[0], '0', parts[1], parts[2]];
  const base = parts.length === 4 ? `${id}.${versionStr}.${exp}` : `${id}.${exp}`;
  const expected = sign(secret, base);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const expN = Number(exp);
  if (!Number.isFinite(expN) || expN < now) return null;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  const version = Number(versionStr);
  if (!Number.isInteger(version) || version < 0) return null;
  return { userId, version, exp: expN };
}

function csrfFor(secret, token) {
  return sign(secret, 'csrf:' + String(token));
}

function csrfValid(secret, token, received) {
  if (!token || !received) return false;
  const expected = Buffer.from(csrfFor(secret, token));
  const got = Buffer.from(String(received));
  if (expected.length !== got.length) return false;
  return crypto.timingSafeEqual(expected, got);
}

function limiter({ max = 10, windowMs = 15 * 60 * 1000 } = {}) {
  const map = new Map();
  return {
    check(key) {
      const t = Date.now();
      let e = map.get(key);
      if (!e || e.reset < t) {
        e = { count: 0, reset: t + windowMs };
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
    blocked(key) {
      const e = map.get(key);
      if (!e || e.reset < Date.now() || e.count < max) return null;
      return Math.max(1, Math.ceil((e.reset - Date.now()) / 1000));
    },
    _map: map,
  };
}

function temporaryPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = crypto.randomBytes(8);
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

module.exports = {
  hashPassword,
  verifyPassword,
  sessionToken,
  readToken,
  csrfFor,
  csrfValid,
  limiter,
  temporaryPassword,
};
