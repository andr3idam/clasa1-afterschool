'use strict';

const d = require('../data');
const { limiter } = require('../auth');

module.exports = function (r, ctx) {
  const { db, config, bp, auth } = ctx;
  const rateLimiter = limiter({ max: 10, windowMs: 15 * 60 * 1000 });

  r.get('/', (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    if (req.user.role === 'teacher') return res.redirect(bp + '/azi');
    return res.redirect(bp + '/parinte');
  });

  r.get('/healthz', (req, res) => res.json({ ok: true, app: 'clasa1' }));

  r.get('/login', (req, res) => {
    if (req.user) return res.redirect(bp + '/');
    res.render('login', { title: 'Intrare', error: null });
  });

  r.post('/login', async (req, res) => {
    const ip = req.ip || 'x';
    const check = rateLimiter.check(ip);
    if (!check.ok) {
      res.setHeader('Retry-After', String(check.retryAfter));
      return res.status(429).render('login', {
        title: 'Intrare',
        error: `Prea multe încercări. Reîncearcă peste ${Math.ceil(check.retryAfter / 60)} minute.`,
      });
    }
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    const passwordOk = u ? await auth.verifyPassword(password, u.password_hash) : false;

    if (!u || !passwordOk) {
      return res.status(401).render('login', { title: 'Intrare', error: 'Nume de utilizator sau parolă greșită.' });
    }
    if (u.state === 'pending') {
      return res.status(403).render('login', {
        title: 'Intrare',
        error: 'Contul așteaptă confirmarea învățătoarei. Reîncearcă mai târziu.',
      });
    }
    if (u.state !== 'active') {
      return res.status(403).render('login', { title: 'Intrare', error: 'Cont dezactivat.' });
    }
    rateLimiter.reset(ip);
    ctx.authenticate(res, u);
    const destination = u.temporary_password ? '/schimba-parola' : u.role === 'teacher' ? '/azi' : '/parinte';
    res.redirect(bp + destination);
  });

  r.post('/logout', (req, res) => {
    ctx.logout(res);
    res.redirect(bp + '/login');
  });

  r.get('/schimba-parola', (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    res.render('schimba-parola', { title: 'Schimbă parola', error: null });
  });

  r.post('/schimba-parola', async (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    const { password, password2 } = req.body;
    if (!password || String(password).length < 8) {
      return res.status(400).render('schimba-parola', { title: 'Schimbă parola', error: 'Parola trebuie să aibă minim 8 caractere.' });
    }
    if (password !== password2) {
      return res.status(400).render('schimba-parola', { title: 'Schimbă parola', error: 'Parolele nu coincid.' });
    }
    const hash = await auth.hashPassword(password);
    db.prepare('UPDATE users SET password_hash = ?, temporary_password = 0, session_version = session_version + 1 WHERE id = ?').run(
      hash,
      req.user.id
    );
    // the other devices are signed out; this one gets a new cookie with the new version
    ctx.authenticate(res, db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
    res.redirect(bp + (req.user.role === 'teacher' ? '/azi' : '/parinte'));
  });

  // Registration has two steps: first the class code, only then the list of children.
  // The children's names never reach a response without the correct code.
  const codeLimiter = limiter({ max: 10, windowMs: 15 * 60 * 1000 });
  const childrenWithPlaces = () =>
    d.listChildren(db).map((c) => {
      const n = db
        .prepare("SELECT COUNT(*) AS n FROM users WHERE child_id = ? AND role = 'parent' AND state IN ('active','pending')")
        .get(c.id).n;
      return { ...c, busy: n };
    });
  const codeStep = (res, error, status = 200) =>
    res.status(status).render('inregistrare', { title: 'Înregistrare părinte', step: 'cod', code: '', children: [], error, ok: false });

  r.get('/inregistrare', (req, res) => codeStep(res, null));

  r.post('/inregistrare', async (req, res) => {
    const ip = req.ip || 'x';
    const wait = codeLimiter.blocked(ip);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      return codeStep(res, `Prea multe coduri greșite. Reîncearcă peste ${Math.ceil(wait / 60)} minute.`, 429);
    }
    const code = String(req.body.classroomCode || '').trim();
    if (code.toUpperCase() !== String(config.classroomCode).toUpperCase()) {
      codeLimiter.check(ip);
      return codeStep(res, 'Codul clasei nu e corect.', 400);
    }
    const children = childrenWithPlaces();
    // step 1 submitted with the code only: show the full form
    if (req.body.username === undefined && req.body.child_id === undefined) {
      return res.render('inregistrare', { title: 'Înregistrare părinte', step: 'date', code, children, error: null, ok: false });
    }
    const error = (msg, status) =>
      res
        .status(status || 400)
        .render('inregistrare', { title: 'Înregistrare părinte', step: 'date', code, children, error: msg, ok: false });

    const username = String(req.body.username || '').trim();
    const name = String(req.body.name || '').trim();
    const childId = Number(req.body.child_id);
    const password = String(req.body.password || '');

    if (!/^[a-zA-Z0-9._-]{3,20}$/.test(username)) {
      return error('Numele de utilizator: 3–20 caractere, litere/cifre fără diacritice (. _ - sunt permise).');
    }
    if (password.length < 8) return error('Parola trebuie să aibă minim 8 caractere.');
    if (!name) return error('Scrie numele tău.');
    const child = children.find((c) => c.id === childId && c.active);
    if (!child) return error('Alege copilul.');
    if (child.busy >= 2) return error('Acest copil are deja conturile complete (maxim 2). Cere ajutor învățătoarei.');
    const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (exists) return error('Numele de utilizator e luat. Alege altul (de exemplu cu iniţiala ta).');

    const hash = await auth.hashPassword(password);
    db.prepare(
      `INSERT INTO users(username, password_hash, name, role, child_id, state, created_at)
       VALUES(?,?,?,?,?,?,?)`
    ).run(username, hash, name, 'parent', childId, 'pending', new Date().toISOString());

    res.render('inregistrare', { title: 'Înregistrare părinte', step: 'gata', code: '', children: [], error: null, ok: true });
  });
};
