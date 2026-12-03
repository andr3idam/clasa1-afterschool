'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  numeClasa: 'Clasa 1',
  codClasa: 'CLASA1',
  tarifAfterschoolZi: 30,
  pretMasaZi: 20,
  // prima lună în care clasa ține program; nu se fac facturi pentru luni de dinainte
  primaLuna: '2026-09',
  invatatoare: { utilizator: 'invatatoare', parolaInitiala: 'schimba-ma-acum' },
};

function incarcaConfig(cale) {
  let dinFisier = {};
  if (cale && fs.existsSync(cale)) {
    dinFisier = JSON.parse(fs.readFileSync(cale, 'utf8'));
  }
  const inv = dinFisier.invatatoare || {};
  const cfg = {
    ...DEFAULTS,
    ...dinFisier,
    invatatoare: {
      ...DEFAULTS.invatatoare,
      ...inv,
      // acceptă și vechea cheie "email" (până la v2 autentificarea era pe email)
      utilizator: String(inv.utilizator || inv.email || DEFAULTS.invatatoare.utilizator).trim(),
    },
    tarifAfterschoolZi: Number(dinFisier.tarifAfterschoolZi ?? DEFAULTS.tarifAfterschoolZi),
    pretMasaZi: Number(dinFisier.pretMasaZi ?? DEFAULTS.pretMasaZi),
  };
  if (!cfg.codClasa || String(cfg.codClasa).length < 4) {
    throw new Error('config: codClasa trebuie să aibă minim 4 caractere');
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(cfg.primaLuna))) {
    throw new Error('config: primaLuna trebuie să fie de forma AAAA-LL (de exemplu 2026-09)');
  }
  if (!/^[a-zA-Z0-9._-]{3,}$/.test(cfg.invatatoare.utilizator)) {
    throw new Error('config: invatatoare.utilizator are nevoie de minim 3 caractere (litere, cifre, . _ -)');
  }
  return cfg;
}

function caleImplicita() {
  return process.env.CONFIG_PATH || path.join(__dirname, '..', 'config', 'config.json');
}

module.exports = { incarcaConfig, caleImplicita, DEFAULTS };
