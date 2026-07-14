/**
 * Trendyol Kampanya Seçici - çekirdek
 * run(cfg, log, shouldStop) -> kampanya(lar)ı gezer, kurallara göre uygun ürünleri seçer.
 * ONAYA GÖNDERMEZ (otoOnay açık değilse).
 *
 * Özellikler: çoklu kampanya, indirim/komisyon/Avantajlı/Plus filtreleri,
 * kâr koruması, fiyat aralığı, CSV rapor, cache (ürün sayfası tekrar açılmaz),
 * oto "Her Sayfada 50".
 */
const { kaliciTarayiciBaslat } = require('./tarayiciBaslat');
const path = require('path');
const fs = require('fs');
const { rapor: raporYolu, hafiza: hafizaYolu } = require('./klasorler');

const PROFILE = path.join(__dirname, 'tarayici-profili');
const CACHE = hafizaYolu('cache.json');
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (x) => { if (x == null) return null; x = ('' + x).replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.'); const v = parseFloat(x); return isNaN(v) ? null : v; };
const vir = (n) => (n == null ? '' : (Math.round(n * 10) / 10).toString().replace('.', ','));
// Para çöz: hem "1.499,00" (TR) hem "458.94" (nokta ondalık) formatını doğru okur.
const paraCoz = (x) => { if (x == null) return null; x = ('' + x).trim(); if (x.includes('.') && x.includes(',')) x = x.replace(/\./g, '').replace(',', '.'); else if (x.includes(',')) x = x.replace(',', '.'); else if (x.includes('.')) { const p = x.split('.'); if (!(p.length === 2 && p[1].length <= 2)) x = x.replace(/\./g, ''); } const v = parseFloat(x.replace(/[^\d.]/g, '')); return isNaN(v) ? null : v; };

function hedefFiyatHesapla(A, must, maks) {
  if (maks == null) return null;
  let h;
  if (A.fiyatModu === 'sabit') { h = A.sabitFiyat; if (!h || h > maks + 0.001) return null; }
  else if (A.fiyatModu === 'yuzde') { if (must == null) return null; h = must * (1 - A.yuzdeIndirim / 100); if (h > maks) h = maks; }
  else { h = (A.musteriMax && A.musteriMax > 0) ? Math.min(A.musteriMax, maks) : maks; }
  h = Math.round(h * 100) / 100;
  if (h <= 0) return null;
  if (A.musteriMin && h < A.musteriMin - 0.001) return null;
  return h;
}

async function run(cfg, log, shouldStop) {
  const A = {
    limit: Number(cfg.indirimLimiti) || 15,
    kuru: !!cfg.kuruMod,
    cap: Number(cfg.maksimumSecim) || 350,
    beklemeSayfaMs: Number(cfg.beklemeSayfaMs) || 1500,
    beklemeUrunMs: Number(cfg.beklemeUrunMs) || 150,
    gelismis: !!cfg.gelismisMod,
    komisyonEsigi: Number(cfg.komisyonEsigi) || 19,
    plusEsigi: Number(cfg.plusEsigi) || 5,
    avantajliEle: cfg.avantajliEle !== false,
    otoOnay: !!cfg.otoOnay,
    // yeni
    raporYaz: cfg.raporYaz !== false,
    cacheKullan: cfg.cacheKullan !== false,
    cacheSaat: Number(cfg.cacheSaat) || 24,
    sayfaBoyutu50: cfg.sayfaBoyutu50 !== false,
    minFiyat: Number(cfg.minFiyat) || 0,
    maxFiyat: Number(cfg.maxFiyat) || 0,
    karKorumasi: !!cfg.karKorumasi,
    kampanyaIndirimi: Number(cfg.kampanyaIndirimi) || 10,
    toplamYukEsigi: Number(cfg.toplamYukEsigi) || 60,
    // Kategori/Kelime modu
    kategoriKelimeModu: !!cfg.kategoriKelimeModu,
    haricKelimeler: Array.isArray(cfg.haricKelimeler) ? cfg.haricKelimeler.map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean) : [],
    musteriMin: Number(cfg.musteriMinFiyat) || 0,
    musteriMax: Number(cfg.musteriMaxFiyat) || 0,
    gonderimBeklemeMs: Number(cfg.gonderimBeklemeMs) || 50000,
    // Fiyat yazma modu
    fiyatYaz: !!cfg.fiyatYaz,
    fiyatModu: cfg.fiyatModu || 'enyuksek',
    sabitFiyat: Number(cfg.sabitFiyat) || 0,
    yuzdeIndirim: Number(cfg.yuzdeIndirim) || 0,
    grupFiyatModu: !!cfg.grupFiyatModu,
  };
  // kampanya url'leri
  let urls = [];
  if (Array.isArray(cfg.kampanyaUrls) && cfg.kampanyaUrls.length) urls = cfg.kampanyaUrls;
  else if (cfg.kampanyaUrl) urls = [cfg.kampanyaUrl];
  urls = urls.map((u) => ('' + u).trim()).filter((u) => /^https?:\/\//.test(u));
  if (!urls.length) { log('HATA: geçerli kampanya linki yok.'); return; }

  const dur = () => (shouldStop ? shouldStop() : false);

  log('Mod: ' + (A.gelismis ? 'GELİŞMİŞ' : 'BASİT') + ' · ' + (A.kuru ? 'KURU (seçmez)' : 'GERÇEK') + ' · kampanya sayısı: ' + urls.length);
  log('Kurallar: indirim <= %' + A.limit + (A.gelismis ? ' · komisyon > ' + A.komisyonEsigi + ' · Avantajlı ' + (A.avantajliEle ? 'ELE' : 'önemsiz') + ' · Plus <= %' + A.plusEsigi : '') + (A.karKorumasi ? ' · kâr koruması: indirim+komisyon+kampanya(%' + A.kampanyaIndirimi + ') <= %' + A.toplamYukEsigi : '') + ((A.minFiyat || A.maxFiyat) ? ' · fiyat ' + A.minFiyat + '-' + (A.maxFiyat || '∞') : ''));
  if (A.kategoriKelimeModu) log('Kategori/Kelime modu: müşteri fiyat ' + A.musteriMin + '-' + (A.musteriMax || '∞') + ' · hariç kelimeler: ' + (A.haricKelimeler.join(', ') || '-') + ' · KATEGORİYİ ELLE SEÇ');
  if (A.otoOnay) log('!! OTO-ONAY AÇIK.');

  // cache yükle
  let cache = {};
  if (A.cacheKullan) { try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch (e) { cache = {}; } }
  const cacheKaydet = () => { try { fs.writeFileSync(CACHE, JSON.stringify(cache)); } catch (e) {} };

  // rapor
  const rapor = [['Kampanya', 'Sayfa', 'ContentId', 'Satis', 'Musteri', 'Indirim%', 'Komisyon', 'Avantajli', 'Plus%', 'Karar', 'Sebep']];
  const raporYaz = () => {
    if (!A.raporYaz || rapor.length <= 1) return null;
    const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    const dosya = raporYolu('rapor-' + ts + '.csv');
    const csv = '﻿' + rapor.map((r) => r.map((c) => '"' + ('' + c).replace(/"/g, '""') + '"').join(';')).join('\r\n');
    try { fs.writeFileSync(dosya, csv); return dosya; } catch (e) { return null; }
  };

  // Grup fiyat kuralları (kurallar.json)
  let grupKurallari = [];
  const kuralBul = (baslik) => { const b = ('' + (baslik || '')).toLocaleLowerCase('tr'); for (const k of grupKurallari) { if (k.kelimeler.length && k.kelimeler.every((kw) => b.includes(kw))) return k; } return null; };
  if (A.grupFiyatModu) {
    try { const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'kurallar.json'), 'utf8')); const arr = Array.isArray(raw) ? raw : (raw.kurallar || []); grupKurallari = arr.map((k) => ({ ad: k.ad || '', fiyat: Number(k.fiyat) || 0, gelismis: !!k.gelismis, kelimeler: (k.kelimeler || []).map((x) => ('' + x).toLocaleLowerCase('tr').trim()).filter(Boolean) })).filter((k) => k.fiyat > 0 && k.kelimeler.length); } catch (e) { log('kurallar.json okunamadı: ' + (e.message || e)); }
    log('GRUP FİYAT MODU: ' + grupKurallari.length + ' kural yüklendi.');
  }

  const ctx = await kaliciTarayiciBaslat(PROFILE);
  const top = { taranan: 0, secilen: 0, atlanan: 0, fiyatsiz: 0, avantajli: 0, plus: 0, komisyon: 0, indirim: 0, fiyat: 0, kar: 0, gonderim: 0 };
  let detayPage = null;
  let detayAcilan = 0; // kaç ürün sayfası gerçekten açıldı (cache dışı)

  // Ürün verisini GERÇEK tarayıcı sekmesinden fetch ile çeker (render yok ama tam tarayıcı kimliği -> engellenmez).
  async function urunDetay(contentId) {
    const c = cache[contentId];
    if (A.cacheKullan && c && (Date.now() - c.ts) < A.cacheSaat * 3600000) return { avantajli: c.avantajli, plusInd: c.plusInd, cache: true };
    try {
      if (!detayPage) detayPage = await ctx.newPage();
      if (!/trendyol\.com/.test(detayPage.url() || '')) {
        await detayPage.goto('https://www.trendyol.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      }
      let res = null;
      for (let deneme = 0; deneme < 3; deneme++) {
        res = await detayPage.evaluate(async (id) => {
          try {
            const r = await fetch('https://www.trendyol.com/x/x-p-' + id, { credentials: 'include' });
            if (!r.ok) return { hata: 'status' };
            const html = await r.text();
            if (!/tagDetails|sellingPrice/i.test(html)) return { hata: 'veriyok' };
            const avantajli =
              /"displayName"\s*:\s*"[^"]*[Aa]vantajl[^"]*"[\s\S]{0,150}?"hasStamp"\s*:\s*true/i.test(html) ||
              /"hasStamp"\s*:\s*true[\s\S]{0,150}?"displayName"\s*:\s*"[^"]*[Aa]vantajl/i.test(html);
            const gv = (k) => { const m = html.match(new RegExp('"' + k + '"\\s*:\\s*\\{\\s*"value"\\s*:\\s*([0-9.]+)')); return m ? parseFloat(m[1]) : null; };
            const selling = gv('sellingPrice') != null ? gv('sellingPrice') : gv('discountedPrice');
            const plusP = gv('tyPlusCouponApplicablePrice');
            let plusInd = 0;
            if (selling && plusP && plusP < selling) plusInd = ((selling - plusP) / selling) * 100;
            return { avantajli: avantajli, plusInd: plusInd };
          } catch (e) { return { hata: 'exc' }; }
        }, contentId);
        if (res && res.hata == null) break;
        await bekle(900);
      }
      if (!res || res.hata != null) return null;
      detayAcilan++;
      cache[contentId] = { avantajli: res.avantajli, plusInd: res.plusInd, ts: Date.now() };
      if (detayAcilan % 20 === 0) cacheKaydet();
      return { avantajli: res.avantajli, plusInd: res.plusInd, cache: false };
    } catch (e) { return null; }
  }

  async function onaylaGonder(page) {
    // ---------- TİP A: "Seçilenleri Onaya Gönder" (aktifse) ----------
    let aVar = false;
    for (let t = 0; t < 10; t++) {
      aVar = await page.evaluate(() => { const b = [...document.querySelectorAll('bl-button,button')].find((x) => /Seçilenleri Onaya Gönder/i.test(x.textContent || '')); return !!(b && !b.disabled); }).catch(() => false);
      if (aVar) break;
      await bekle(1000);
    }
    if (aVar) {
      await page.evaluate(() => { const b = [...document.querySelectorAll('bl-button,button')].find((x) => /Seçilenleri Onaya Gönder/i.test(x.textContent || '')); if (b) { try { b.click(); } catch (e) {} const inner = b.shadowRoot && b.shadowRoot.querySelector('button'); if (inner) { try { inner.click(); } catch (e) {} } } }).catch(() => {});
      await bekle(1500);
      await page.evaluate(() => { const b = [...document.querySelectorAll('bl-button,button')].find((x) => /^(Onayla|Evet|Gönder|Tamam|Devam)$/i.test((x.textContent || '').trim())); if (b) { const inner = b.shadowRoot && b.shadowRoot.querySelector('button'); (inner || b).click(); } }).catch(() => {});
      let ok = false;
      for (let t = 0; t < 15; t++) { ok = await page.evaluate(() => /Onaya\s*Gönderildi|katılım talebiniz|alınmıştır/i.test(document.body.innerText || '')).catch(() => false); if (ok) break; await bekle(1000); }
      await page.evaluate(() => { const k = [...document.querySelectorAll('bl-button,button,[class*="close" i]')].find((x) => { const t = (x.textContent || '').trim(); const al = (x.getAttribute && (x.getAttribute('aria-label') || '')) || ''; return t === '×' || t === 'X' || /kapat|close/i.test(al); }); if (k) { const i = k.shadowRoot && k.shadowRoot.querySelector('button'); (i || k).click(); } }).catch(() => {});
      await bekle(1000);
      return ok;
    }
    // ---------- TİP B: "Maksimum Fiyata Getirip Onaya Gönder" (Seçilen Ürünler radio) ----------
    const b = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('bl-button,button')].find((x) => /Maksimum Fiyata Getirip Onaya Gönder/i.test(x.textContent || ''));
      if (!btn) return { yok: true };
      const secR = [...document.querySelectorAll('bl-radio')].find((r) => /Seçilen Ürünler/i.test(r.textContent || ''));
      if (!secR) return { yok: true };
      const val = (secR.getAttribute && secR.getAttribute('value')) || secR.value || 'selected';
      const grp = secR.closest('bl-radio-group');
      if (grp) {
        try { grp.value = val; } catch (e) {}
        grp.dispatchEvent(new CustomEvent('bl-change', { detail: val, bubbles: true }));
        grp.dispatchEvent(new Event('change', { bubbles: true }));
      } else { try { secR.click(); } catch (e) {} }
      const secili = !!((grp && grp.value === val) || secR.checked);
      return { yok: false, secili: secili };
    }).catch(() => ({ yok: true }));
    if (b.yok) { log('>> Onay butonu bulunamadı (ne Tip A ne Tip B).'); return false; }
    if (!b.secili) { log('>> GÜVENLİK: "Seçilen Ürünler" seçilemedi -> gönderim İPTAL (tüm ürünler gitmesin).'); return false; }
    log('>> "Seçilen Ürünler" seçildi, "Maksimum Fiyata Getirip Onaya Gönder" tıklanıyor...');
    await bekle(800);
    await page.evaluate(() => { const btn = [...document.querySelectorAll('bl-button,button')].find((x) => /Maksimum Fiyata Getirip Onaya Gönder/i.test(x.textContent || '')); if (btn) { try { btn.click(); } catch (e) {} const inner = btn.shadowRoot && btn.shadowRoot.querySelector('button'); if (inner) { try { inner.click(); } catch (e) {} } } }).catch(() => {});
    log('>> Gönderildi, ' + Math.round(A.gonderimBeklemeMs / 1000) + ' sn bekleniyor...');
    await bekle(A.gonderimBeklemeMs);
    await page.evaluate(() => { const k = [...document.querySelectorAll('bl-button,button,[class*="close" i]')].find((x) => { const t = (x.textContent || '').trim(); const al = (x.getAttribute && (x.getAttribute('aria-label') || '')) || ''; return t === '×' || t === 'X' || /kapat|close/i.test(al); }); if (k) { const i = k.shadowRoot && k.shadowRoot.querySelector('button'); (i || k).click(); } }).catch(() => {});
    await bekle(1000);
    return true;
  }

  const sayacOku = (page) => page.evaluate(() => {
    const el = [...document.querySelectorAll('*')].find((e) => /Onaya Gönder/i.test(e.textContent || '') && (e.textContent || '').length < 40);
    const m = (el ? el.textContent : '').match(/\((\d+)\s*\/\s*(\d+)\)/);
    if (m) return { cur: +m[1], max: +m[2] };
    const sr = [...document.querySelectorAll('*')].find((e) => /Seçilen Ürünler\s*\(\d+\)/i.test(e.textContent || '') && (e.textContent || '').length < 30);
    const m2 = sr ? (sr.textContent.match(/\((\d+)\)/)) : null;
    if (m2) return { cur: +m2[1], max: null };
    return { cur: null, max: null };
  }).catch(() => ({ cur: null, max: null }));

  async function fiyatUygula(page, parentIdx, childIdx, hedef) {
    return await page.evaluate(async ({ parentIdx, childIdx, hedef }) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const pr = document.querySelectorAll('tr.parent-element')[parentIdx];
      if (!pr) return { ok: false, reason: 'parent-yok' };
      let row = null;
      if (childIdx === -1) row = pr;
      else { let n = pr.nextElementSibling, k = 0; while (n && n.classList && n.classList.contains('child-element')) { if (k === childIdx) { row = n; break; } k++; n = n.nextElementSibling; } }
      if (!row) return { ok: false, reason: 'satir-yok' };
      const bi = row.querySelector('bl-input.price-input') || row.querySelector('bl-input');
      if (!bi) return { ok: false, reason: 'input-yok' };
      const str = ('' + hedef).replace('.', ',');
      try {
        const inp = bi.shadowRoot && bi.shadowRoot.querySelector('input');
        if (inp) { const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(inp, str); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }
        try { bi.value = str; } catch (e) {}
        bi.dispatchEvent(new Event('input', { bubbles: true }));
        bi.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) {}
      await sleep(250);
      const uyg = [...row.querySelectorAll('.price-foot-link')].find((e) => /Uygula/i.test(e.textContent || '')) || [...row.querySelectorAll('*')].find((e) => /^\s*Uygula\s*$/i.test(e.textContent || ''));
      if (!uyg) return { ok: false, reason: 'uygula-yok' };
      uyg.click();
      await sleep(300);
      return { ok: true };
    }, { parentIdx, childIdx, hedef });
  }

  async function secVeyaYaz(page, i, v, hedefF) {
    if (A.fiyatYaz && hedefF != null) { const r = await fiyatUygula(page, i, v.childIdx, hedefF); return { ok: r.ok, already: false }; }
    return await varyantSec(page, i, v.childIdx);
  }

  async function sayfaBoyutuAyarla(page) {
    try {
      const ok = await page.evaluate(() => {
        const p = document.querySelector('bl-pagination');
        if (!p || !p.shadowRoot) return false;
        const sel = p.shadowRoot.querySelector('bl-select');
        if (!sel) return false;
        const opts = [...(sel.querySelectorAll ? sel.querySelectorAll('bl-select-option') : [])];
        const o50 = opts.find((o) => /(^|[^0-9])50([^0-9]|$)/.test(o.textContent || '') || o.getAttribute('value') === '50');
        if (o50) { o50.click(); return true; }
        try { sel.value = '50'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; } catch (e) {}
        return false;
      });
      if (ok) await bekle(2000);
      return ok;
    } catch (e) { return false; }
  }

  async function parentVaryantlariOku(page, parentIdx) {
    return page.evaluate(async (idx) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const fiyatAl = (txt, re) => (txt.match(re) || [])[1] || null;
      const komisyonAl = (txt) => {
        const kaliplar = [
          /%\s*([0-9]+(?:[.,][0-9]+)?)\s*Ürün\s*Komisyon/i,
          /Ürün\s*Komisyon[^0-9%]*%?\s*([0-9]+(?:[.,][0-9]+)?)/i,
          /Komisyon[^0-9%]*%?\s*([0-9]+(?:[.,][0-9]+)?)/i,
        ];
        for (const re of kaliplar) {
          const m = txt.match(re);
          if (m) return m[1];
        }
        const yuzdeler = [...txt.matchAll(/%\s*([0-9]+(?:[.,][0-9]+)?)/g)];
        for (const m of yuzdeler) {
          const after = txt.slice(m.index, m.index + 22);
          if (/Pamuk|Cotton|Polyester|Elastan|Viskon|Yün/i.test(after)) continue; // ürün adındaki yüzde
          const v = parseFloat(('' + m[1]).replace(',', '.'));
          if (!isNaN(v) && v > 0 && v < 100) return m[1]; // 0 ve 100 elenir (genelde içerik/isim)
        }
        return null;
      };
      const contentIdAl = (row, fallback) => {
        const link = row && row.querySelector('a[href*="-p-"]');
        const href = link ? link.href : '';
        return ((href.match(/-p-(\d+)/) || [])[1] || fallback || null);
      };
      const baslikAl = (row) => { const a = row && row.querySelector('a[href*="-p-"]'); return a ? (a.textContent || '').trim() : ((row && row.textContent) || '').trim().slice(0, 100); };
      const checkedMi = (cb) => {
        if (!cb) return false;
        const inp = cb.shadowRoot && cb.shadowRoot.querySelector('input');
        return !!(cb.checked || cb.getAttribute('checked') != null || (inp && inp.checked));
      };

      const pr = document.querySelectorAll('tr.parent-element')[idx];
      if (!pr) return { ok: false, variants: [] };
      let nx = pr.nextElementSibling;
      if (!(nx && nx.classList && nx.classList.contains('child-element'))) {
        const ar = pr.querySelector('bl-icon.arrow-down-icon');
        if (ar) ar.click();
      }
      let kids = [];
      for (let t = 0; t < 9; t++) {
        kids = [];
        let n = pr.nextElementSibling;
        while (n && n.classList && n.classList.contains('child-element')) { kids.push(n); n = n.nextElementSibling; }
        if (kids.length) break;
        await sleep(200);
      }
      if (!kids.length) {
        // TEKLİ ürün: veri ve checkbox ana satırda (childIdx: -1)
        const ptxt = pr.textContent || '';
        const pcb = pr.querySelector('bl-checkbox');
        const psatis = fiyatAl(ptxt, /Trendyol Satış Fiyat[ıi][^0-9]*([0-9][0-9.,]*)/i);
        const pmust = fiyatAl(ptxt, /Gördü[ğg]ü Fiyat[ıi]?[^0-9]*([0-9][0-9.,]*)/i);
        if (!psatis || !pmust) return { ok: false, variants: [] }; // açılmayan çoklu ürün -> tekrar denenecek
        return { ok: true, variants: [{
          childIdx: -1,
          satisRaw: psatis,
          mustRaw: pmust,
          komRaw: komisyonAl(ptxt),
          maksRaw: fiyatAl(ptxt, /Maksimum Tutar[^0-9]*([0-9][0-9.,]*)/i),
          contentId: contentIdAl(pr, null),
          baslik: baslikAl(pr),
          checked: checkedMi(pcb),
          hasCheckbox: !!pcb,
        }] };
      }

      const parentContentId = contentIdAl(pr, null);
      const variants = kids.map((row, childIdx) => {
        const txt = row.textContent || '';
        const cb = row.querySelector('bl-checkbox');
        return {
          childIdx,
          satisRaw: fiyatAl(txt, /Trendyol Satış Fiyat[ıi][^0-9]*([0-9][0-9.,]*)/i),
          mustRaw: fiyatAl(txt, /Gördü[ğg]ü Fiyat[ıi]?[^0-9]*([0-9][0-9.,]*)/i),
          komRaw: komisyonAl(txt),
          maksRaw: fiyatAl(txt, /Maksimum Tutar[^0-9]*([0-9][0-9.,]*)/i),
          contentId: contentIdAl(row, parentContentId),
          baslik: baslikAl(row),
          checked: checkedMi(cb),
          hasCheckbox: !!cb,
        };
      });
      return { ok: true, variants };
    }, parentIdx);
  }

  async function varyantSec(page, parentIdx, childIdx) {
    return page.evaluate(({ parentIdx, childIdx }) => {
      const checkedMi = (cb) => {
        if (!cb) return false;
        const inp = cb.shadowRoot && cb.shadowRoot.querySelector('input');
        return !!(cb.checked || cb.getAttribute('checked') != null || (inp && inp.checked));
      };
      const pr = document.querySelectorAll('tr.parent-element')[parentIdx];
      if (!pr) return { ok: false, reason: 'parent-yok' };
      let row = null;
      if (childIdx === -1) {
        row = pr; // tekli ürün: ana satır
      } else {
        let n = pr.nextElementSibling;
        let k = 0;
        while (n && n.classList && n.classList.contains('child-element')) {
          if (k === childIdx) { row = n; break; }
          k++;
          n = n.nextElementSibling;
        }
      }
      if (!row) return { ok: false, reason: 'varyant-yok' };
      const cb = row.querySelector('bl-checkbox');
      if (!cb) return { ok: false, reason: 'checkbox-yok' };
      if (checkedMi(cb)) return { ok: true, already: true };
      const inp = cb.shadowRoot && cb.shadowRoot.querySelector('input');
      try { row.scrollIntoView({ block: 'center' }); } catch (e) {}
      if (inp) inp.click();
      else cb.click();
      return { ok: true, already: false };
    }, { parentIdx, childIdx });
  }

  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(urls[0], { waitUntil: 'domcontentloaded' });
    let girisOk = false;
    for (let k = 0; k < 120; k++) {
      if (dur()) { log('Durduruldu.'); raporYaz(); cacheKaydet(); await ctx.close(); return; }
      if (await page.$('bl-pagination')) { girisOk = true; break; }
      if (k === 0) log('>> Giriş bekleniyor: açılan tarayıcıda Trendyol\'a giriş yap.');
      await bekle(3000);
    }
    if (!girisOk) { log('Giriş algılanamadı. Çıkılıyor.'); await ctx.close(); return; }

    for (let ci = 0; ci < urls.length; ci++) {
      if (dur()) break;
      const url = urls[ci];
      log('===== KAMPANYA ' + (ci + 1) + '/' + urls.length + ' =====');
      const enFazlaTur = A.otoOnay ? 60 : 1;
      let basladigiSayfa = 1;

      for (let tur = 1; tur <= enFazlaTur; tur++) {
        if (dur()) break;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('bl-pagination', { timeout: 30000 }).catch(() => {});
        await bekle(A.beklemeSayfaMs);
        // Kategori/Kelime modu: kullanıcı kategoriyi elle seçsin, sayfadaki butona basınca başlasın
        if (A.kategoriKelimeModu) {
          await page.evaluate(() => {
            window.__katHazir = false;
            const eski = document.getElementById('__katHazirBar'); if (eski) eski.remove();
            const d = document.createElement('div');
            d.id = '__katHazirBar';
            d.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#111827;color:#fff;padding:12px 16px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.4);font:14px/1.3 Arial;display:flex;gap:12px;align-items:center';
            const s1 = document.createElement('span'); s1.textContent = 'Kategoriyi seç + Filtrele\'ye bas, sonra →';
            const b = document.createElement('button');
            b.textContent = '✅ Kategori seçimi tamam — Başla';
            b.style.cssText = 'background:#16a34a;color:#fff;border:none;border-radius:8px;padding:10px 14px;font-weight:700;cursor:pointer;font-size:14px';
            b.onclick = () => { window.__katHazir = true; d.remove(); };
            d.appendChild(s1); d.appendChild(b);
            document.body.appendChild(d);
          }).catch(() => {});
          log('>> KATEGORİ MODU: Tarayıcıda kategoriyi seç + Filtrele, sonra sayfadaki yeşil "Başla" butonuna bas.');
          log('@@SES_KATEGORI@@');
          let katHazir = false;
          for (let w = 0; w < 900; w++) { // 15 dk bekle
            if (dur()) break;
            katHazir = await page.evaluate(() => !!window.__katHazir).catch(() => false);
            if (katHazir) break;
            await bekle(1000);
          }
          if (!katHazir && !dur()) { log('Kategori onayı gelmedi (zaman aşımı).'); }
          else if (katHazir) { log('>> Kategori seçildi, başlanıyor.'); }
          await bekle(1500);
        }
        if (A.sayfaBoyutu50) { const d = await sayfaBoyutuAyarla(page); if (d) log('Sayfa boyutu 50 yapıldı.'); }
        if (basladigiSayfa > 1) {
          log('Kaldığı sayfaya ilerleniyor: ' + basladigiSayfa);
          for (let ilerle = 1; ilerle < basladigiSayfa; ilerle++) {
            const okn = await page.evaluate(() => { const p = document.querySelector('bl-pagination'); const nb = p && p.shadowRoot && (p.shadowRoot.querySelector('bl-button.next') || [...p.shadowRoot.querySelectorAll('bl-button')].find((b) => b.getAttribute('icon') === 'arrow_right')); if (!nb || nb.disabled) return false; nb.click(); return true; }).catch(() => false);
            if (!okn) break;
            try { await page.waitForFunction((p) => { const el = document.querySelector('bl-pagination'); return el && el.currentPage === p; }, ilerle + 1, { timeout: 20000 }); } catch (e) {}
            await bekle(A.beklemeSayfaMs);
          }
        }

        // kampanya indirimini sayfadan oku (varsa)
        let kampInd = A.kampanyaIndirimi;
        try {
          const ki = await page.evaluate(() => { const m = (document.body.innerText.match(/Net\s*%?\s*(\d+)\s*İndirim/i) || document.body.innerText.match(/%\s*(\d+)\s*İndirim/i)); return m ? +m[1] : null; });
          if (ki) kampInd = ki;
        } catch (e) {}

        const meta = await page.evaluate(() => { const p = document.querySelector('bl-pagination'); return p ? { total: +p.getAttribute('total-items'), per: +p.getAttribute('items-per-page') } : { total: 0, per: 50 }; });
        const toplamSayfa = Math.max(1, Math.ceil((meta.total || 0) / (meta.per || 50)));
        log('Tur ' + tur + ': ' + meta.total + ' ürün · ' + toplamSayfa + ' sayfa (sayfa başı ' + meta.per + ')');

        let turSecilen = 0, capDoldu = false;

        for (let sayfa = basladigiSayfa; sayfa <= toplamSayfa; sayfa++) {
          if (dur()) break;
          let yuklendi = false;
          for (let d = 0; d < 3; d++) {
            try { await page.waitForSelector('tr.parent-element', { timeout: 15000 }); yuklendi = true; break; }
            catch (e) { log('Sayfa ' + sayfa + ': içerik gelmedi, yenileniyor (' + (d + 1) + ')'); await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {}); await bekle(2500); }
          }
          if (!yuklendi) { log('Sayfa ' + sayfa + ': yüklenemedi, atlanıyor.'); continue; }
          await bekle(A.beklemeSayfaMs);

          const adet = await page.evaluate(() => document.querySelectorAll('tr.parent-element').length);
          let sayac = await sayacOku(page);
          const s = { taranan: 0, secilen: 0, atlanan: 0, fiyatsiz: 0, rInd: 0, rKom: 0, rDet: 0, rAv: 0, rPlus: 0, rFiyat: 0, rKar: 0 };

          for (let i = 0; i < adet; i++) {
            if (dur()) break;
            if (turSecilen >= A.cap || (sayac.cur != null && sayac.cur >= A.cap)) { capDoldu = true; basladigiSayfa = sayfa; break; }

            let u = null;
            try { u = await parentVaryantlariOku(page, i); } catch (e) { u = null; }
            const variants = u && u.ok && Array.isArray(u.variants) ? u.variants : [];
            if (!variants.length) {
              s.fiyatsiz++; top.fiyatsiz++;
              rapor.push([url, sayfa, '', '', '', '', '', '', '', 'ATLANDI', 'varyant/fiyat okunamadı']);
              await bekle(A.beklemeUrunMs); continue;
            }

            for (const v of variants) {
              if (dur()) break;
              if (turSecilen >= A.cap || (sayac.cur != null && sayac.cur >= A.cap)) { capDoldu = true; basladigiSayfa = sayfa; break; }

              const satis = num(v.satisRaw);
              const must = num(v.mustRaw);
              const kom = v.komRaw != null ? parseFloat(('' + v.komRaw).replace(',', '.')) : null;

              if (satis == null || must == null || satis <= 0) {
                s.fiyatsiz++; top.fiyatsiz++;
                rapor.push([url, sayfa, v.contentId || '', vir(satis), vir(must), '', vir(kom), '', '', 'ATLANDI', 'fiyat okunamadı']);
                await bekle(A.beklemeUrunMs); continue;
              }
              s.taranan++; top.taranan++;
              const indirim = ((satis - must) / satis) * 100;

              const ekle = (karar, sebep, av, plusInd) => rapor.push([url, sayfa, v.contentId || '', vir(satis), vir(must), vir(indirim), vir(kom), av == null ? '' : (av ? 'EVET' : 'HAYIR'), plusInd == null ? '' : vir(plusInd), karar, sebep]);
              if (A.grupFiyatModu) {
                const kural = kuralBul(v.baslik);
                if (!kural) { s.atlanan++; s.rFiyat++; top.atlanan++; ekle('ATLANDI', 'grup bulunamadı'); await bekle(A.beklemeUrunMs); continue; }
                const mt = paraCoz(v.maksRaw);
                if (mt != null && kural.fiyat > mt + 0.001) { s.atlanan++; s.rFiyat++; top.atlanan++; top.fiyat++; ekle('ATLANDI', kural.ad + ': maks ' + vir(mt) + ' < hedef ' + vir(kural.fiyat)); await bekle(A.beklemeUrunMs); continue; }
                if (kural.gelismis) {
                  if (!(kom != null && kom > A.komisyonEsigi)) { s.atlanan++; s.rKom++; top.atlanan++; top.komisyon++; ekle('ATLANDI', kural.ad + ': komisyon ' + (kom == null ? 'okunamadı' : kom)); await bekle(A.beklemeUrunMs); continue; }
                  const detg = v.contentId ? await urunDetay(v.contentId) : null;
                  if (!detg) { s.atlanan++; s.rDet++; top.atlanan++; ekle('ATLANDI', kural.ad + ': sayfa okunamadı'); await bekle(A.beklemeUrunMs); continue; }
                  if (A.avantajliEle && detg.avantajli) { s.atlanan++; s.rAv++; top.atlanan++; top.avantajli++; ekle('ATLANDI', kural.ad + ': Avantajlı', detg.avantajli); await bekle(A.beklemeUrunMs); continue; }
                  const pig = detg.plusInd != null ? detg.plusInd : 0;
                  if (pig > A.plusEsigi + 0.001) { s.atlanan++; s.rPlus++; top.atlanan++; top.plus++; ekle('ATLANDI', kural.ad + ': Plus %' + pig.toFixed(1), detg.avantajli, pig); await bekle(A.beklemeUrunMs); continue; }
                }
                if (v.checked) { ekle('ZATEN', kural.ad + ' (zaten eklenmiş)'); await bekle(A.beklemeUrunMs); continue; }
                if (!A.kuru) { const rr = await fiyatUygula(page, i, v.childIdx, kural.fiyat); if (!rr.ok) { s.atlanan++; top.atlanan++; ekle('ATLANDI', kural.ad + ': fiyat yazılamadı (' + (rr.reason || '') + ')'); await bekle(A.beklemeUrunMs); continue; } await bekle(150); sayac = await sayacOku(page); }
                s.secilen++; top.secilen++; turSecilen++;
                ekle(A.kuru ? 'YAZILACAK' : 'YAZILDI', kural.ad + ' -> ' + vir(kural.fiyat));
                await bekle(A.beklemeUrunMs); continue;
              }
              const maksTutar = paraCoz(v.maksRaw);
              const hedefF = A.fiyatYaz ? hedefFiyatHesapla(A, must, maksTutar) : null;
              if (A.fiyatYaz && maksTutar != null && hedefF == null) { s.atlanan++; s.rFiyat++; top.atlanan++; top.fiyat++; ekle('ATLANDI', 'fiyat bandı dışı'); await bekle(A.beklemeUrunMs); continue; }

              if (A.kategoriKelimeModu) {
                // Kategori/Kelime modu: başlıkta hariç kelime + MÜŞTERİ fiyat aralığı (satış/indirim bakılmaz)
                const bl = (v.baslik || '').toLocaleLowerCase('tr');
                const hk = A.haricKelimeler.find((k) => bl.includes(k));
                if (hk) { s.atlanan++; s.rFiyat++; top.atlanan++; ekle('ATLANDI', 'hariç kelime: ' + hk); await bekle(A.beklemeUrunMs); continue; }
                if ((A.musteriMin && must < A.musteriMin) || (A.musteriMax && must > A.musteriMax)) { s.atlanan++; s.rFiyat++; top.atlanan++; top.fiyat++; ekle('ATLANDI', 'müşteri fiyat aralığı dışı (' + vir(must) + ')'); await bekle(A.beklemeUrunMs); continue; }
                const maks = paraCoz(v.maksRaw);
                if (maks != null && ((A.musteriMin && maks < A.musteriMin) || (A.musteriMax && maks > A.musteriMax))) { s.atlanan++; s.rFiyat++; top.atlanan++; top.fiyat++; ekle('ATLANDI', 'maksimum tutar aralığı dışı (' + vir(maks) + ')'); await bekle(A.beklemeUrunMs); continue; }
              } else {
                // fiyat aralığı (satış)
                if ((A.minFiyat && satis < A.minFiyat) || (A.maxFiyat && satis > A.maxFiyat)) { s.atlanan++; s.rFiyat++; top.atlanan++; top.fiyat++; ekle('ATLANDI', 'fiyat aralığı dışı'); await bekle(A.beklemeUrunMs); continue; }
                if (indirim > A.limit + 0.5) { s.atlanan++; s.rInd++; top.atlanan++; top.indirim++; ekle('ATLANDI', 'indirim %' + indirim.toFixed(1)); await bekle(A.beklemeUrunMs); continue; }
              }

              if (A.gelismis) {
                if (!(kom != null && kom > A.komisyonEsigi)) { s.atlanan++; s.rKom++; top.atlanan++; top.komisyon++; ekle('ATLANDI', 'komisyon ' + (kom == null ? 'okunamadı' : kom)); await bekle(A.beklemeUrunMs); continue; }
                if (v.checked) { ekle('ZATEN', 'zaten seçili'); await bekle(A.beklemeUrunMs); continue; } // zaten eklenmiş -> sayfa açmadan atla
                // kâr koruması (indirim + komisyon + kampanya yükü)
                if (A.karKorumasi) {
                  const yuk = indirim + (kom || 0) + kampInd;
                  if (yuk > A.toplamYukEsigi) { s.atlanan++; s.rKar++; top.atlanan++; top.kar++; ekle('ATLANDI', 'kâr: toplam yük %' + yuk.toFixed(1)); await bekle(A.beklemeUrunMs); continue; }
                }
                let det = null;
                if (v.contentId) det = await urunDetay(v.contentId);
                if (!det) { s.atlanan++; s.rDet++; top.atlanan++; ekle('ATLANDI', 'sayfa okunamadı'); await bekle(A.beklemeUrunMs); continue; }
                if (A.avantajliEle && det.avantajli) { s.atlanan++; s.rAv++; top.atlanan++; top.avantajli++; ekle('ATLANDI', 'Avantajlı Ürün', det.avantajli); await bekle(A.beklemeUrunMs); continue; }
                let plusInd = det.plusInd != null ? det.plusInd : 0;
                if (plusInd > A.plusEsigi + 0.001) { s.atlanan++; s.rPlus++; top.atlanan++; top.plus++; ekle('ATLANDI', 'Plus %' + plusInd.toFixed(1), det.avantajli, plusInd); await bekle(A.beklemeUrunMs); continue; }
                if (!v.hasCheckbox && !(A.fiyatYaz && hedefF != null)) { s.atlanan++; top.atlanan++; ekle('ATLANDI', 'checkbox bulunamadı', det.avantajli, plusInd); await bekle(A.beklemeUrunMs); continue; }
                if (!A.kuru) {
                  let tik = { ok: false };
                  try { tik = await secVeyaYaz(page, i, v, hedefF); await bekle(150); sayac = await sayacOku(page); } catch (e) {}
                  if (tik.already) { ekle('ZATEN', 'zaten seçili', det.avantajli, plusInd); await bekle(A.beklemeUrunMs); continue; }
                  if (!tik.ok) { s.atlanan++; top.atlanan++; ekle('ATLANDI', 'checkbox tıklanamadı', det.avantajli, plusInd); await bekle(A.beklemeUrunMs); continue; }
                }
                s.secilen++; top.secilen++; turSecilen++;
                ekle(A.kuru ? (A.fiyatYaz ? 'FİYAT-YAZILACAK' : 'SEÇİLECEK') : (A.fiyatYaz ? 'FİYAT-YAZILDI' : 'SEÇİLDİ'), (A.fiyatYaz && hedefF != null ? 'hedef ' + vir(hedefF) : 'uygun'), det.avantajli, plusInd);
              } else {
                if (v.checked) { ekle('ZATEN', 'zaten seçili'); await bekle(A.beklemeUrunMs); continue; }
                if (!v.hasCheckbox && !(A.fiyatYaz && hedefF != null)) { s.atlanan++; top.atlanan++; ekle('ATLANDI', 'checkbox bulunamadı'); await bekle(A.beklemeUrunMs); continue; }
                if (!A.kuru) {
                  let tik = { ok: false };
                  try { tik = await secVeyaYaz(page, i, v, hedefF); await bekle(150); sayac = await sayacOku(page); } catch (e) {}
                  if (tik.already) { ekle('ZATEN', 'zaten seçili'); await bekle(A.beklemeUrunMs); continue; }
                  if (!tik.ok) { s.atlanan++; top.atlanan++; ekle('ATLANDI', 'checkbox tıklanamadı'); await bekle(A.beklemeUrunMs); continue; }
                }
                s.secilen++; top.secilen++; turSecilen++;
                ekle(A.kuru ? (A.fiyatYaz ? 'FİYAT-YAZILACAK' : 'SEÇİLECEK') : (A.fiyatYaz ? 'FİYAT-YAZILDI' : 'SEÇİLDİ'), (A.fiyatYaz && hedefF != null ? 'hedef ' + vir(hedefF) : 'uygun'));
              }
              await bekle(A.beklemeUrunMs);
            }
            if (capDoldu) break;
          }

          const son = await sayacOku(page);
          const dokum = A.gelismis ? (' [indirim ' + s.rInd + ', komisyon ' + s.rKom + ', kâr ' + s.rKar + ', fiyat ' + s.rFiyat + ', sayfa-okunamadı ' + s.rDet + ', avantajlı ' + s.rAv + ', plus ' + s.rPlus + ']') : (' [indirim ' + s.rInd + ', fiyat ' + s.rFiyat + ']');
          log('Tur ' + tur + ' · Sayfa ' + sayfa + '/' + toplamSayfa + ' | taranan=' + s.taranan + ' ' + (A.kuru ? 'seçilecek' : 'seçilen') + '=' + s.secilen + ' atlanan=' + s.atlanan + dokum + ' fiyatsız=' + s.fiyatsiz + ' | panelde=' + son.cur + '/' + A.cap);

          if (capDoldu) { log('!! ' + A.cap + ' limitine ulaşıldı.'); break; }
          if (dur()) break;

          if (sayfa < toplamSayfa) {
            let nav = { ok: false, reason: '?' };
            try {
              nav = await page.evaluate(() => {
                const p = document.querySelector('bl-pagination');
                if (!p || !p.shadowRoot) return { ok: false, reason: 'pagination-yok' };
                const nb = p.shadowRoot.querySelector('bl-button.next') || [...p.shadowRoot.querySelectorAll('bl-button')].find((b) => b.getAttribute('icon') === 'arrow_right');
                if (!nb) return { ok: false, reason: 'ileri-yok' };
                if (nb.disabled) return { ok: false, reason: 'son-sayfa' };
                nb.click(); return { ok: true };
              });
            } catch (e) { nav = { ok: false, reason: 'hata' }; }
            if (!nav.ok) {
              if (nav.reason === 'son-sayfa') { log('Son sayfa.'); break; }
              log('Sayfa geçişi sorunu (' + nav.reason + '), bekleyip yeniden deniyorum...');
              await bekle(3000);
              const ok2 = await page.evaluate(() => { const p = document.querySelector('bl-pagination'); const nb = p && p.shadowRoot && (p.shadowRoot.querySelector('bl-button.next') || [...p.shadowRoot.querySelectorAll('bl-button')].find((b) => b.getAttribute('icon') === 'arrow_right')); if (!nb || nb.disabled) return false; nb.click(); return true; }).catch(() => false);
              if (!ok2) { log('Sayfa geçişi yapılamadı, tur bitiriliyor.'); break; }
            }
            try { await page.waitForFunction((p) => { const el = document.querySelector('bl-pagination'); return el && el.currentPage === p; }, sayfa + 1, { timeout: 30000 }); } catch (e) {}
            await bekle(A.beklemeSayfaMs);
          }
        } // sayfa

        if (A.kuru) { log('Tur ' + tur + ' bitti (kuru mod). Seçilecek: ' + turSecilen); break; }
        if (A.otoOnay && turSecilen > 0) {
          log('>> Oto-onay: ' + turSecilen + ' ürün onaya gönderiliyor...');
          const g = await onaylaGonder(page);
          if (g) { top.gonderim++; log('>> Gönderildi.' + (capDoldu ? ' Kalanlarla devam...' : '')); await bekle(2000); if (capDoldu) continue; else break; }
          log('>> Gönderilemedi (buton/onay bulunamadı). Duruyorum.'); break;
        }
        break;
      } // tur
    } // kampanya

    cacheKaydet();
    const raporDosya = raporYaz();
    log('========== ÖZET ==========');
    log('Taranan ' + top.taranan + ' · ' + (A.kuru ? 'Seçilecek' : 'Seçilen') + ' ' + top.secilen + ' · Atlanan ' + top.atlanan);
    log('  (indirim ' + top.indirim + ', komisyon ' + top.komisyon + ', kâr ' + top.kar + ', fiyat ' + top.fiyat + ', avantajlı ' + top.avantajli + ', plus ' + top.plus + ') · Fiyatsız ' + top.fiyatsiz);
    log('Ürün sayfası açılan (cache dışı): ' + detayAcilan);
    if (A.otoOnay) log('Otomatik gönderim: ' + top.gonderim);
    if (raporDosya) log('RAPOR: veriler/raporlar/' + path.basename(raporDosya));
    const sg = await sayacOku(page);
    log('Panelde şu an seçili: ' + sg.cur + '/' + sg.max);
    if (A.kuru) log('>> KURU MOD: seçilmedi. Raporu incele, doğruysa Gerçek mod.');
    else if (!A.otoOnay) log('>> Bitti. Gözden geçir, "Seçilenleri Onaya Gönder"e BAS.');
    else log('>> Bitti.');
    log(''); // bip
  } catch (err) {
    log('HATA: ' + (err && err.message ? err.message : err));
    try { cacheKaydet(); raporYaz(); } catch (e) {}
  } finally {
    log('Tarayıcı açık bırakıldı; kontrol edip kapatabilirsin.');
  }
  return top;
}

module.exports = { run };
