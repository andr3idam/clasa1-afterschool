'use strict';

const express = require('express');
const path = require('path');
const crypto = require('crypto');
const auth = require('./auth');
const h = require('./helpers');

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    // A broken cookie ("c1tema=%") must not give a 500 on every request: ignore it.
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* invalid % value: skip the cookie */
    }
  }
  return out;
}

async function seedTeacher(db, config) {
  const n = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (n > 0) return false;
  const hash = await auth.hashPassword(config.teacher.initialPassword);
  db.prepare(
    `INSERT INTO users(username, password_hash, name, role, state, temporary_password, created_at)
     VALUES(?,?,?,?,?,?,?)`
  ).run(config.teacher.username, hash, 'Învățătoarea', 'teacher', 'active', 1, new Date().toISOString());
  return true;
}

/**
 * Static files version = hash of CSS + JS. It goes into the URL (`app.css?v=...`) so phones
 * pick up the new style right after a deploy (otherwise they keep the old app.css cached for up to an hour).
 */
let _version = null;
function staticVersion({ fresh = false } = {}) {
  if (_version && !fresh) return _version;
  const fs = require('fs');
  const crypto = require('crypto');
  const pub = path.join(__dirname, '..', 'public');
  const hash = crypto.createHash('sha256');
  for (const f of ['app.css', 'app.js', 'azi.js', 'coada.js']) {
    try {
      hash.update(fs.readFileSync(path.join(pub, f)));
    } catch {
      /* missing */
    }
  }
  _version = hash.digest('hex').slice(0, 10);
  return _version;
}

// first = default. "teracota" is the warm cream/terracotta look; honey and clasic stay available.
const THEMES = ['teracota', 'albinute', 'clasic'];

const BRAND = { title: 'After School', classroom: '1C', name: 'Albinuțe' };

/** The development value that sat in the repo for years: if it reaches production, anyone who has read the code can forge a session. */
const REJECTED_PLACEHOLDER = 'dev-secret-schimba-ma';

/**
 * The session is signed with SESSION_SECRET. A missing or known secret means a teacher account
 * anyone can forge: the cookie is `id.version.expiry.signature`, with no other key.
 * Hence: without a secret we do not start at all, and in production we require at least 32 characters.
 */
function checkSessionSecret(secret) {
  const s = String(secret === undefined || secret === null ? '' : secret);
  if (!s) throw new Error('SESSION_SECRET lipsește — aplicația nu pornește fără el');
  if (s === REJECTED_PLACEHOLDER) {
    throw new Error('SESSION_SECRET e valoarea implicită din repo (publică) — pune un secret propriu');
  }
  if (process.env.NODE_ENV === 'production' && s.length < 32) {
    throw new Error('SESSION_SECRET trebuie să aibă minim 32 de caractere (ex.: openssl rand -hex 32)');
  }
}

function createApp({ db, config, basePath = '', sessionSecret, clock = () => new Date(), secureCookie = false }) {
  checkSessionSecret(sessionSecret);

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(express.json({ limit: '64kb' }));
  app.use((req, res, next) => {
    // CSP nonce for the few views that legitimately need an inline <script>. New nonce per
    // request, so an injected inline script cannot reuse the value.
    res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data:",
        // inline style attributes are used in a couple of views; scripts are nonce-gated
        "style-src 'self' 'unsafe-inline'",
        "script-src 'self' 'nonce-" + res.locals.cspNonce + "'",
        "connect-src 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
        "base-uri 'none'",
        "object-src 'none'",
      ].join('; ')
    );
    if (secureCookie) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  const r = express.Router();
  const bp = (basePath || '').replace(/\/+$/, '');

  const ctx = { db, config, bp, sessionSecret, clock, h, auth, brand: BRAND };

  ctx.requireTeacher = (req, res, next) => {
    if (!req.user) return res.redirect(bp + '/login');
    if (req.user.role !== 'teacher') return res.status(403).send('Acces interzis');
    next();
  };
  ctx.requireParent = (req, res, next) => {
    if (!req.user) return res.redirect(bp + '/login');
    if (req.user.role !== 'parent') return res.status(403).send('Acces interzis');
    next();
  };
  // Sliding session: 30 days from the LAST use. The cookie is rewritten at most once per
  // hour (rounding to the hour makes the token identical for all requests in the same interval).
  const HOUR = 3600 * 1000;
  const now = () => clock().getTime();
  const sessionDuration = () => Math.round(Number(config.sessionDays || 30) * 24 * 3600 * 1000);

  ctx.authenticate = (res, user) => {
    const ttl = sessionDuration();
    const token = auth.sessionToken(user.id, ttl, sessionSecret, user.session_version || 0, HOUR, now());
    res.cookie('c1sid', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: !!secureCookie,
      maxAge: ttl,
      path: '/',
    });
    return token;
  };
  ctx.logout = (res) => res.clearCookie('c1sid', { path: '/' });

  // CSS/JS are referenced as ?v=<hash of their contents>, so they never change under the
  // same URL and can be cached for a year. Everything else keeps an hour. sw.js must NOT be
  // cached long, or a deploy would leave phones on an old worker.
  r.use(
    express.static(path.join(__dirname, '..', 'public'), {
      maxAge: '1h',
      setHeaders(res, filePath) {
        if (filePath.endsWith('/sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (/\.(css|js)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );

  // session + template context
  r.use((req, res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies.c1sid || '';
    req.cookieToken = token;
    const t = token ? auth.readToken(token, sessionSecret, now()) : null;
    let currentToken = token;
    if (t) {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(t.userId);
      // session_version is incremented on password change/reset and on deactivation → old sessions die
      if (u && u.state === 'active' && t.version === (u.session_version || 0)) req.user = u;
    }
    // Sliding renewal: if more than an hour has passed since the session was written, rewrite it with 30 fresh days.
    // `req.cookieToken` stays the one received, for this request's CSRF; the page gets the new CSRF.
    if (req.user && t && t.exp - now() < sessionDuration() - HOUR) {
      currentToken = ctx.authenticate(res, req.user);
    }
    req.csrf = req.user ? auth.csrfFor(sessionSecret, currentToken) : '';
    res.locals.bp = bp;
    res.locals.user = req.user || null;
    // What the top-right button shows: for the teacher, the username ("invatatoare");
    // for parents, the first word of the name ("Popescu"), not "popescu".
    res.locals.userLabel = req.user
      ? req.user.role === 'teacher'
        ? req.user.username
        : String(req.user.name || req.user.username || '').split(/\s+/)[0]
      : '';
    res.locals.config = config;
    res.locals.csrf = req.csrf;
    res.locals.h = h;
    res.locals.title = '';
    res.locals.clock = clock;
    res.locals.v = staticVersion();
    res.locals.theme = THEMES.includes(cookies.c1tema) ? cookies.c1tema : THEMES[0];
    res.locals.currentUrl = req.originalUrl;
    res.locals.brand = BRAND;
    next();
  });

  // CSRF on every authenticated POST (login/registration are exempt: no session yet)
  r.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (req.path === '/login' || req.path === '/inregistrare') return next();
    const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
    if (req.user && auth.csrfValid(sessionSecret, req.cookieToken, sent)) return next();
    // The API (fetch from app.js) gets JSON; classic forms (no JS) get a page
    if (req.path.startsWith('/api/') || req.is('json') || req.get('x-csrf-token')) {
      return res.status(403).json({ ok: false, error: 'csrf' });
    }
    if (!req.user) return res.redirect(bp + '/login');
    return res
      .status(403)
      .type('html')
      .send(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<title>Pagina e veche</title><p style="font:18px sans-serif;padding:16px">Pagina a stat deschisă prea mult ' +
          'și acțiunea nu s-a salvat. <a href="' +
          bp +
          '/">Reîncarcă</a> și încearcă din nou.</p>'
      );
  });

  // temporary password: nothing else until it is changed
  r.use((req, res, next) => {
    if (!req.user || !req.user.temporary_password) return next();
    if (req.path === '/schimba-parola' || req.path === '/logout' || req.path === '/healthz') return next();
    if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(bp + '/schimba-parola');
    return res.status(403).json({ ok: false, error: 'schimba-parola' });
  });

  /** The month can have invoices (provisional, closing, payments): between `firstMonth` from the config and the current month. */
  ctx.billableMonth = (month) => h.isMonth(month) && month >= config.firstMonth && month <= h.currentMonth(clock());

  // the theme is cosmetic only: a GET that sets a cookie and redirects back (inside the app only, no open redirect)
  r.get('/tema/:nume', (req, res) => {
    if (!THEMES.includes(req.params.nume)) return res.status(404).send('Temă necunoscută.');
    res.cookie('c1tema', req.params.nume, { maxAge: 365 * 24 * 3600 * 1000, sameSite: 'lax', path: '/', httpOnly: true });
    const back = String(req.query.inapoi || '');
    const safe = back.startsWith((bp || '') + '/') && !back.startsWith((bp || '') + '//') && !/[\\\r\n]/.test(back);
    res.redirect(safe ? back : (bp || '') + '/');
  });

  require('./routes/auth')(r, ctx);
  require('./routes/today')(r, ctx);
  require('./routes/invoices')(r, ctx);
  require('./routes/payments')(r, ctx);
  require('./routes/children')(r, ctx);
  require('./routes/parent')(r, ctx);
  require('./routes/help')(r, ctx);

  app.use(bp || '/', r);

  app.use((req, res) => res.status(404).send('Pagina nu există.'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('[clasa1]', err);
    if (req.path.startsWith('/api/')) return res.status(500).json({ ok: false, error: 'server' });
    res.status(500).send('Eroare internă. Reîncearcă.');
  });

  return app;
}

module.exports = { createApp, seedTeacher, parseCookies, staticVersion, BRAND, checkSessionSecret };
