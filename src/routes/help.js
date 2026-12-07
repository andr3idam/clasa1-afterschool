'use strict';

/**
 * "How to use it": a short page, in the teacher's language, for any logged-in account.
 * Does not touch the database: only the template.
 */
module.exports = function (r, ctx) {
  const { bp } = ctx;

  r.get('/ajutor', (req, res) => {
    if (!req.user) return res.redirect(bp + '/login');
    res.render('ajutor', { title: 'Cum se folosește' });
  });
};
