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
    // Un cookie stricat („c1tema=%") nu trebuie să dea 500 pe fiecare cerere: îl ignorăm.
    try {
      out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
    } catch {
      /* valoare cu % invalidă: se sare peste cookie */
    }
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

/**
 * Versiunea fișierelor statice = hash din CSS + JS. Intră în URL (`app.css?v=...`), ca telefoanele
 * să ia stilul nou imediat după un deploy (altfel țin app.css vechi în cache până la o oră).
 */
let _versiune = null;
function versiuneStatice({ proaspat = false } = {}) {
  if (_versiune && !proaspat) return _versiune;
  const fs = require('fs');
  const crypto = require('crypto');
  const pub = path.join(__dirname, '..', 'public');
  const hash = crypto.createHash('sha256');
  for (const f of ['app.css', 'app.js', 'azi.js', 'coada.js']) {
    try { hash.update(fs.readFileSync(path.join(pub, f))); } catch { /* lipsește */ }
  }
  _versiune = hash.digest('hex').slice(0, 10);
  return _versiune;
}

const TEME = ['albinute', 'clasic'];

const MARCA = { titlu: 'After School', clasa: '1C', nume: 'Albinuțe' };

/** Valoarea de dezvoltare care a stat ani de zile în repo: dacă ajunge în producție, oricine a citit codul își fabrică sesiune. */
const SECRET_INTERZIS = 'dev-secret-schimba-ma';

/**
 * Sesiunea e semnată cu SESSION_SECRET. Un secret lipsă sau cunoscut = cont de învățătoare
 * fabricabil de oricine: cookie-ul e `id.versiune.expirare.semnătură`, fără nicio altă cheie.
 * De aceea: fără secret nu pornim deloc, iar în producție cerem minim 32 de caractere.
 */
function verificaSecretSesiune(secret) {
  const s = String(secret === undefined || secret === null ? '' : secret);
  if (!s) throw new Error('SESSION_SECRET lipsește — aplicația nu pornește fără el');
  if (s === SECRET_INTERZIS) {
    throw new Error('SESSION_SECRET e valoarea implicită din repo (publică) — pune un secret propriu');
  }
  if (process.env.NODE_ENV === 'production' && s.length < 32) {
    throw new Error('SESSION_SECRET trebuie să aibă minim 32 de caractere (ex.: openssl rand -hex 32)');
  }
}

function createApp({ db, config, basePath = '', sessionSecret, clock = () => new Date(), secureCookie = false }) {
  verificaSecretSesiune(sessionSecret);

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

  const ctx = { db, config, bp, sessionSecret, clock, h, auth, marca: MARCA };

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
  // Sesiune glisantă: 30 de zile de la ULTIMA folosire. Cookie-ul se rescrie cel mult o dată pe
  // oră (rotunjirea la oră face tokenul identic pentru toate cererile din același interval).
  const ORA = 3600 * 1000;
  const acum = () => clock().getTime();
  const durataSesiune = () => Math.round(Number(config.zileSesiune || 30) * 24 * 3600 * 1000);

  ctx.autentifica = (res, user) => {
    const ttl = durataSesiune();
    const token = auth.tokenSesiune(user.id, ttl, sessionSecret, user.sesiune_ver || 0, ORA, acum());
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
    const t = token ? auth.citesteToken(token, sessionSecret, acum()) : null;
    let tokenCurent = token;
    if (t) {
      const u = db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(t.userId);
      // sesiune_ver crește la schimbarea/resetarea parolei și la dezactivare → sesiunile vechi cad
      if (u && u.stare === 'activ' && t.versiune === (u.sesiune_ver || 0)) req.user = u;
    }
    // Reînnoire glisantă: dacă din sesiune au trecut mai mult de o oră, o rescriem cu 30 de zile noi.
    // `req.cookieToken` rămâne cel primit, pentru CSRF-ul acestei cereri; pagina primește CSRF-ul nou.
    if (req.user && t && t.exp - acum() < durataSesiune() - ORA) {
      tokenCurent = ctx.autentifica(res, req.user);
    }
    req.csrf = req.user ? auth.csrfPentru(sessionSecret, tokenCurent) : '';
    res.locals.bp = bp;
    res.locals.user = req.user || null;
    // Ce scrie în butonul din dreapta sus: la învățătoare, numele de utilizator („invatatoare");
    // la părinți, primul cuvânt din nume („Popescu") — nu „popescu".
    res.locals.etichetaUser = req.user
      ? req.user.rol === 'invatatoare'
        ? req.user.nume_utilizator
        : String(req.user.nume || req.user.nume_utilizator || '').split(/\s+/)[0]
      : '';
    res.locals.config = config;
    res.locals.csrf = req.csrf;
    res.locals.h = h;
    res.locals.titlu = '';
    res.locals.clock = clock;
    res.locals.v = versiuneStatice();
    res.locals.tema = TEME.includes(cookies.c1tema) ? cookies.c1tema : TEME[0];
    res.locals.aiciUrl = req.originalUrl;
    res.locals.marca = MARCA;
    next();
  });

  // CSRF pe orice POST autentificat (login/înregistrare sunt exceptate: nu au încă sesiune)
  r.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (req.path === '/login' || req.path === '/inregistrare') return next();
    const trimis = (req.body && req.body._csrf) || req.get('x-csrf-token');
    if (req.user && auth.csrfValid(sessionSecret, req.cookieToken, trimis)) return next();
    // API-ul (fetch din app.js) primește JSON; formularele clasice (fără JS) primesc o pagină
    if (req.path.startsWith('/api/') || req.is('json') || req.get('x-csrf-token')) {
      return res.status(403).json({ ok: false, eroare: 'csrf' });
    }
    if (!req.user) return res.redirect(bp + '/login');
    return res
      .status(403)
      .type('html')
      .send(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<title>Pagina e veche</title><p style="font:18px sans-serif;padding:16px">Pagina a stat deschisă prea mult ' +
          'și acțiunea nu s-a salvat. <a href="' + bp + '/">Reîncarcă</a> și încearcă din nou.</p>'
      );
  });

  // parolă temporară: nimic altceva până nu o schimbă
  r.use((req, res, next) => {
    if (!req.user || !req.user.parola_temporara) return next();
    if (req.path === '/schimba-parola' || req.path === '/logout' || req.path === '/healthz') return next();
    if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(bp + '/schimba-parola');
    return res.status(403).json({ ok: false, eroare: 'schimba-parola' });
  });

  /** Luna poate avea facturi (provizorii, închidere, plăți): între primaLuna din config și luna curentă. */
  ctx.lunaFacturabila = (luna) => h.eLuna(luna) && luna >= config.primaLuna && luna <= h.lunaCurenta(clock());

  // tema e doar cosmetică: GET care pune un cookie și se întoarce (doar în aplicație, fără open redirect)
  r.get('/tema/:nume', (req, res) => {
    if (!TEME.includes(req.params.nume)) return res.status(404).send('Temă necunoscută.');
    res.cookie('c1tema', req.params.nume, { maxAge: 365 * 24 * 3600 * 1000, sameSite: 'lax', path: '/', httpOnly: true });
    const inapoi = String(req.query.inapoi || '');
    const sigur = inapoi.startsWith((bp || '') + '/') && !inapoi.startsWith((bp || '') + '//') && !/[\\\r\n]/.test(inapoi);
    res.redirect(sigur ? inapoi : (bp || '') + '/');
  });

  require('./routes/auth')(r, ctx);
  require('./routes/azi')(r, ctx);
  require('./routes/facturi')(r, ctx);
  require('./routes/plati')(r, ctx);
  require('./routes/copii')(r, ctx);
  require('./routes/parinte')(r, ctx);
  require('./routes/ajutor')(r, ctx);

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

module.exports = { createApp, seedInvatatoare, parseCookies, versiuneStatice, MARCA, verificaSecretSesiune };
