const fs = require('fs');
const path = require('path');

const VERILER = path.join(__dirname, 'veriler');
const RAPORLAR = path.join(VERILER, 'raporlar');
const HAFIZA = path.join(VERILER, 'hafiza');
const LOGLAR = path.join(VERILER, 'loglar');

for (const klasor of [VERILER, RAPORLAR, HAFIZA, LOGLAR]) {
  fs.mkdirSync(klasor, { recursive: true });
}

module.exports = {
  VERILER,
  RAPORLAR,
  HAFIZA,
  LOGLAR,
  rapor: (ad) => path.join(RAPORLAR, ad),
  hafiza: (ad) => path.join(HAFIZA, ad),
  log: (ad) => path.join(LOGLAR, ad),
};
