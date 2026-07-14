const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

function adaylar() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const liste = [
    process.env.TRENDYOL_BROWSER_PATH,
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
  ].filter(Boolean).filter((p, i, a) => a.indexOf(p) === i && fs.existsSync(p));
  // Son seçenek Playwright'ın kendi Chromium paketidir.
  return [...liste, null];
}

function izinHatasi(err) {
  const yazi = String(err && (err.stack || err.message || err));
  return /\b(?:EPERM|EACCES|ENOENT)\b|erişim engellendi|access is denied/i.test(yazi);
}

async function kaliciTarayiciBaslat(profil, secenekler = {}) {
  const hatalar = [];
  for (const executablePath of adaylar()) {
    try {
      const opts = { headless: false, viewport: null, args: ['--start-maximized'], ...secenekler };
      if (executablePath) opts.executablePath = executablePath;
      return await chromium.launchPersistentContext(profil, opts);
    } catch (err) {
      const ad = executablePath || 'Playwright Chromium';
      hatalar.push(`${ad}: ${err && (err.code || err.message)}`);
      // Profil kilidi, bozuk oturum vb. hatalarda başka tarayıcı denemek sorunu gizler.
      if (!izinHatasi(err)) throw err;
    }
  }
  const e = new Error('Tarayıcı Windows tarafından başlatılamadı. Chrome/Edge için çalıştırma izni kontrol edilmeli.\n' + hatalar.join('\n'));
  e.code = 'BROWSER_SPAWN_DENIED';
  throw e;
}

module.exports = { kaliciTarayiciBaslat };
