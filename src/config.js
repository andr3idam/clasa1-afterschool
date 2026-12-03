'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  numeClasa: 'Clasa 1',
  codClasa: 'CLASA1',
  tarifAfterschoolZi: 30,
  pretMasaZi: 20,
  invatatoare: { email: 'invatatoare@exemplu.ro', parolaInitiala: 'schimba-ma-acum' },
};

function incarcaConfig(cale) {
  let dinFisier = {};
  if (cale && fs.existsSync(cale)) {
    dinFisier = JSON.parse(fs.readFileSync(cale, 'utf8'));
  }
  const cfg = {
    ...DEFAULTS,
    ...dinFisier,
    invatatoare: { ...DEFAULTS.invatatoare, ...(dinFisier.invatatoare || {}) },
    tarifAfterschoolZi: Number(dinFisier.tarifAfterschoolZi ?? DEFAULTS.tarifAfterschoolZi),
    pretMasaZi: Number(dinFisier.pretMasaZi ?? DEFAULTS.pretMasaZi),
  };
  if (!cfg.codClasa || String(cfg.codClasa).length < 4) {
    throw new Error('config: codClasa trebuie să aibă minim 4 caractere');
  }
  return cfg;
}

function caleImplicita() {
  return process.env.CONFIG_PATH || path.join(__dirname, '..', 'config', 'config.json');
}

module.exports = { incarcaConfig, caleImplicita, DEFAULTS };
