'use strict';

const express = require('express');
const path = require('path');
const auth = require('./auth');
const h = require('./helpers');

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const parte of header.split(';')) {
    const i = parte.indexOf('=');
    if (i < 0) continue;
    out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return out;
}

async function seedInvatatoare(db, config) {
  const n = db.prepare('SELECT COUNT(*) AS c FROM utilizatori').get().c;
  if (n > 0) return false;
  const hash = await auth.hashParola(config.invatatoare.parolaInitiala);
  db.prepare(
    `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, stare, parola_temporara, creat_la)
     VALUES(?,?,?,?,?,?,?)`
  ).run(
    config.invatatoare.utilizator,
    hash,
    'Învățătoarea',
    'invatatoare',
    'activ',
    1,
    new Date().toISOString()
  );
  return true;
}

function createApp({ db, config, basePath = '', sessionSecret, clock = () => new Date(), secureCookie = false }) {
  if (!sessionSecret) throw new Error('sessionSecret lipsă');

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(express.json({ limit: '64kb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  const r = express.Router();
  const bp = (basePath || '').replace(/\/+$/, '');

  const ctx = { db, config, bp, sessionSecret, clock, h, auth };

  ctx.cereInvatatoare = (req, res, next) => {
    if (!req.user) return res.redirect(bp + '/login');
    if (req.user.rol !== 'invatatoare') return res.status(403).send('Acces interzis');
    next();
  };
  ctx.cereParinte = (req, res, next) => {
    if (!req.user) return res.redirect(bp + '/login');
    if (req.user.rol !== 'parinte') return res.status(403).send('Acces interzis');
    next();
  };
  ctx.autentifica = (res, user) => {
    const ttl = user.rol === 'invatatoare' ? 12 * 3600 * 1000 : 30 * 24 * 3600 * 1000;
    const token = auth.tokenSesiune(user.id, ttl, sessionSecret);
    res.cookie('c1sid', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: !!secureCookie,
      maxAge: ttl,
      path: '/',
    });
    return token;
  };
  ctx.deconecteaza = (res) => res.clearCookie('c1sid', { path: '/' });

  r.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));

  // sesiune + context pentru șabloane
  r.use((req, res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies.c1sid || '';
    req.cookieToken = token;
    const t = token ? auth.citesteToken(token, sessionSecret) : null;
    if (t) {
      const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(t.userId);
      if (u && u.stare === 'activ') req.user = u;
    }
    req.csrf = token ? auth.csrfPentru(sessionSecret, token) : '';
    res.locals.bp = bp;
    res.locals.user = req.user || null;
    res.locals.config = config;
    res.locals.csrf = req.csrf;
    res.locals.h = h;
    res.locals.titlu = '';
    res.locals.clock = clock;
    next();
  });

  // CSRF pe orice POST autentificat (login/înregistrare sunt exceptate: nu au încă sesiune)
  r.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (req.path === '/login' || req.path === '/inregistrare') return next();
    const trimis = (req.body && req.body._csrf) || req.get('x-csrf-token');
    if (!auth.csrfValid(sessionSecret, req.cookieToken, trimis)) {
      return res.status(403).json({ ok: false, eroare: 'csrf' });
    }
    next();
  });

  require('./routes/auth')(r, ctx);
  require('./routes/azi')(r, ctx);
  require('./routes/facturi')(r, ctx);
  require('./routes/plati')(r, ctx);
  require('./routes/copii')(r, ctx);
  require('./routes/parinte')(r, ctx);

  app.use(bp || '/', r);

  app.use((req, res) => res.status(404).send('Pagina nu există.'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('[clasa1]', err);
    if (req.path.startsWith('/api/')) return res.status(500).json({ ok: false, eroare: 'server' });
    res.status(500).send('Eroare internă. Reîncearcă.');
  });

  return app;
}

module.exports = { createApp, seedInvatatoare, parseCookies };
