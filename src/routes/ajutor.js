'use strict';

/**
 * „Cum se folosește" — o pagină scurtă, pe limba învățătoarei, pentru orice cont logat.
 * Nu atinge baza de date: doar șablonul.
 */
module.exports = function (r, ctx) {
  const { bp } = ctx;

  r.get('/ajutor', (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    res.render('ajutor', { titlu: 'Cum se folosește' });
  });
};
