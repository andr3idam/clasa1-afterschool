'use strict';

const d = require('../data');
const { limiter } = require('../auth');

module.exports = function (r, ctx) {
  const { db, config, bp, h, auth } = ctx;
  const lim = limiter({ max: 10, fereastraMs: 15 * 60 * 1000 });

  r.get('/', (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    if (req.user.rol === 'invatatoare') return res.redirect(bp + '/azi');
    return res.redirect(bp + '/parinte');
  });

  r.get('/healthz', (req, res) => res.json({ ok: true, app: 'clasa1' }));

  r.get('/login', (req, res) => {
    if (req.user) return res.redirect(bp + '/');
    res.render('login', { titlu: 'Intrare', eroare: null });
  });

  r.post('/login', async (req, res) => {
    const ip = req.ip || 'x';
    const chk = lim.verifica(ip);
    if (!chk.ok) {
      res.setHeader('Retry-After', String(chk.retryAfter));
      return res.status(429).render('login', {
        titlu: 'Intrare',
        eroare: `Prea multe încercări. Reîncearcă peste ${Math.ceil(chk.retryAfter / 60)} minute.`,
      });
    }
    const utilizator = String(req.body.utilizator || '').trim();
    const parola = String(req.body.parola || '');
    const u = db.prepare('SELECT * FROM utilizatori WHERE nume_utilizator = ?').get(utilizator);
    const buna = u ? await auth.verificaParola(parola, u.parola_hash) : false;

    if (!u || !buna) {
      return res.status(401).render('login', { titlu: 'Intrare', eroare: 'Nume de utilizator sau parolă greșită.' });
    }
    if (u.stare === 'in_asteptare') {
      return res.status(403).render('login', {
        titlu: 'Intrare',
        eroare: 'Contul așteaptă confirmarea învățătoarei. Reîncearcă mai târziu.',
      });
    }
    if (u.stare !== 'activ') {
      return res.status(403).render('login', { titlu: 'Intrare', eroare: 'Cont dezactivat.' });
    }
    lim.reset(ip);
    ctx.autentifica(res, u);
    const destinatie = u.parola_temporara ? '/schimba-parola' : u.rol === 'invatatoare' ? '/azi' : '/parinte';
    res.redirect(bp + destinatie);
  });

  r.post('/logout', (req, res) => {
    ctx.deconecteaza(res);
    res.redirect(bp + '/login');
  });

  r.get('/schimba-parola', (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    res.render('schimba-parola', { titlu: 'Schimbă parola', eroare: null });
  });

  r.post('/schimba-parola', async (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    const { parola, parola2 } = req.body;
    if (!parola || String(parola).length < 8) {
      return res.status(400).render('schimba-parola', { titlu: 'Schimbă parola', eroare: 'Parola trebuie să aibă minim 8 caractere.' });
    }
    if (parola !== parola2) {
      return res.status(400).render('schimba-parola', { titlu: 'Schimbă parola', eroare: 'Parolele nu coincid.' });
    }
    const hash = await auth.hashParola(parola);
    db.prepare(
      'UPDATE utilizatori SET parola_hash = ?, parola_temporara = 0, sesiune_ver = sesiune_ver + 1 WHERE id = ?'
    ).run(hash, req.user.id);
    // celelalte dispozitive ies; acesta primește un cookie nou, cu versiunea nouă
    ctx.autentifica(res, db.prepare('SELECT * FROM utilizatori WHERE id = ?').get(req.user.id));
    res.redirect(bp + (req.user.rol === 'invatatoare' ? '/azi' : '/parinte'));
  });

  // Înregistrarea are doi pași: întâi codul clasei, abia apoi lista copiilor.
  // Numele copiilor nu ajung niciodată într-un răspuns fără cod corect.
  const limCod = limiter({ max: 10, fereastraMs: 15 * 60 * 1000 });
  const copiiCuLocuri = () =>
    d.listaCopii(db).map((c) => {
      const n = db
        .prepare("SELECT COUNT(*) AS n FROM utilizatori WHERE copil_id = ? AND rol = 'parinte' AND stare IN ('activ','in_asteptare')")
        .get(c.id).n;
      return { ...c, ocupat: n };
    });
  const pasCod = (res, eroare, status = 200) =>
    res.status(status).render('inregistrare', { titlu: 'Înregistrare părinte', pas: 'cod', cod: '', copii: [], eroare, ok: false });

  r.get('/inregistrare', (req, res) => pasCod(res, null));

  r.post('/inregistrare', async (req, res) => {
    const ip = req.ip || 'x';
    const asteapta = limCod.blocat(ip);
    if (asteapta) {
      res.setHeader('Retry-After', String(asteapta));
      return pasCod(res, `Prea multe coduri greșite. Reîncearcă peste ${Math.ceil(asteapta / 60)} minute.`, 429);
    }
    const cod = String(req.body.codClasa || '').trim();
    if (cod.toUpperCase() !== String(config.codClasa).toUpperCase()) {
      limCod.verifica(ip);
      return pasCod(res, 'Codul clasei nu e corect.', 400);
    }
    const copii = copiiCuLocuri();
    // pasul 1 trimis doar cu codul: arată formularul complet
    if (req.body.utilizator === undefined && req.body.copil_id === undefined) {
      return res.render('inregistrare', { titlu: 'Înregistrare părinte', pas: 'date', cod, copii, eroare: null, ok: false });
    }
    const eroare = (msg, status) =>
      res.status(status || 400).render('inregistrare', { titlu: 'Înregistrare părinte', pas: 'date', cod, copii, eroare: msg, ok: false });

    const utilizator = String(req.body.utilizator || '').trim();
    const nume = String(req.body.nume || '').trim();
    const copilId = Number(req.body.copil_id);
    const parola = String(req.body.parola || '');

    if (!/^[a-zA-Z0-9._-]{3,20}$/.test(utilizator)) {
      return eroare('Numele de utilizator: 3–20 caractere, litere/cifre fără diacritice (. _ - sunt permise).');
    }
    if (parola.length < 8) return eroare('Parola trebuie să aibă minim 8 caractere.');
    if (!nume) return eroare('Scrie numele tău.');
    const copil = copii.find((c) => c.id === copilId && c.activ);
    if (!copil) return eroare('Alege copilul.');
    if (copil.ocupat >= 2) return eroare('Acest copil are deja conturile complete (maxim 2). Cere ajutor învățătoarei.');
    const exista = db.prepare('SELECT id FROM utilizatori WHERE nume_utilizator = ?').get(utilizator);
    if (exista) return eroare('Numele de utilizator e luat. Alege altul (de exemplu cu iniţiala ta).');

    const hash = await auth.hashParola(parola);
    db.prepare(
      `INSERT INTO utilizatori(nume_utilizator, parola_hash, nume, rol, copil_id, stare, creat_la)
       VALUES(?,?,?,?,?,?,?)`
    ).run(utilizator, hash, nume, 'parinte', copilId, 'in_asteptare', new Date().toISOString());

    res.render('inregistrare', { titlu: 'Înregistrare părinte', pas: 'gata', cod: '', copii: [], eroare: null, ok: true });
  });
};
