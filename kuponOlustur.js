/**
 * KUPON OLUSTURUCU (coupons/create). ONAY ekraninda DURUR, basmaz.
 * Kategoriyi kendisi secer (cfg.kategoriAdi). Kural: PLUS fiyati >= esik*(1-tol/100).
 */
const { kaliciTarayiciBaslat } = require('./tarayiciBaslat');
const path = require('path');
const fs = require('fs');
const { hafiza: hafizaYolu } = require('./klasorler');
const { sayfaBoyutu20, kategoriSec, tileSec, musteriFiyatiFactory, urunleriIsaretle, bekle } = require('./secimOrtak');

const PROFILE = path.join(__dirname, 'tarayici-profili');
const URL = 'https://partner.trendyol.com/promotions/coupons/create';

async function run(cfg, log, shouldStop) {
  const dur = () => (shouldStop ? shouldStop() : false);
  let K = {};
  try { K = JSON.parse(fs.readFileSync(path.join(__dirname, 'komisyonKurallari.json'), 'utf8')); } catch (e) {}

  const esik = Number(cfg.kuponEsik) || 650;
  const tolerans = Number(cfg.kuponTolerans) || 0;
  const altSinir = Math.round(esik * (1 - tolerans / 100) * 100) / 100;
  const tutar = Number(cfg.kuponTutar) || 75;
  const altLimit = (cfg.kuponAltLimit != null) ? Number(cfg.kuponAltLimit) : 0;
  const adet = Number(cfg.kuponAdet) || 1000;
  const kategoriAdi = cfg.kategoriAdi || 'T-Shirt';
  const kelimeVar = (Array.isArray(cfg.komKelimeVar) && cfg.komKelimeVar.length ? cfg.komKelimeVar : (K.kelimeVar || [])).map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);
  const kelimeYok = (Array.isArray(cfg.komKelimeYok) && cfg.komKelimeYok.length ? cfg.komKelimeYok : (K.kelimeYok || [])).map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);

  log('KUPON OLUSTURUCU — SON ADIMDA (ONAY) DURUR, ONAYLAMAZ.');
  log('Kategori (oto): ' + kategoriAdi + ' | Kural: PLUS fiyati >= ' + altSinir + ' -> ' + tutar + ' ₺ kupon, alt limit ' + altLimit + ', adet ' + adet + '.');

  const ctx = await kaliciTarayiciBaslat(PROFILE);
  const page = ctx.pages()[0] || await ctx.newPage();
  const musteriFiyati = musteriFiyatiFactory(ctx, cfg.fiyatTipi || 'plus');

  try { await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) { log('Sayfa acilamadi: ' + (e.message || e)); }
  await bekle(3000);

  const tiklaDevam = async () => page.evaluate(() => { const b = [...document.querySelectorAll('button,bl-button')].find((x) => /DEVAM ET/i.test((x.textContent || '')) && !x.hasAttribute('disabled') && x.offsetParent !== null); if (b) { (b.shadowRoot?.querySelector('button') || b).click(); return true; } return false; });

  // ADIM 1
  await page.evaluate(() => {
    const bul = (re) => [...document.querySelectorAll('label,div,span')].find((e) => re.test((e.textContent || '').replace(/\s+/g, ' ').trim()) && (e.textContent || '').length < 60);
    const k = bul(/^Kupon Oluştur/); if (k) { const r = k.closest('label')?.querySelector('input[type=radio]') || k.querySelector('input[type=radio]'); if (r && !r.checked) r.click(); }
    const u = bul(/^Üründen Kazan/); if (u) { const r = u.closest('label')?.querySelector('input[type=radio]') || u.querySelector('input[type=radio]'); if (r && !r.checked) r.click(); }
  });
  await bekle(600); await tiklaDevam(); log('Adim 1 (Uründen Kazan) -> DEVAM'); await bekle(2500);

  // ADIM 2: Belirli Ürünlerime Olustur (label.g-radio > input) -> izgara
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('div,label,span')].find((e) => /Belirli Ürünlerime Oluştur/i.test((e.textContent || '').replace(/\s+/g, ' ').trim()) && (e.textContent || '').length < 50 && e.offsetParent !== null);
    if (b) {
      const lab = b.closest('label');
      const radio = (lab && lab.querySelector('input[type=radio]')) || (b.querySelector && b.querySelector('input[type=radio]')) || b.closest('[class*=products-radio]');
      (radio || lab || b).click();
    }
  });
  await bekle(2000);
  // varsa ayri "Ürün Seç" butonu
  await page.evaluate(() => { const s = [...document.querySelectorAll('button,bl-button')].find((b) => /Ürün Seç/i.test((b.textContent || '')) && !/Toplu/i.test(b.textContent || '') && b.offsetParent !== null); if (s) (s.shadowRoot?.querySelector('button') || s).click(); });
  await bekle(3000);

  // KATEGORIYI KENDISI SEC
  await kategoriSec(page, kategoriAdi, log);
  log('>> Sayfa boyutu 20 + urunler taraniyor...');
  await sayfaBoyutu20(page, log);

  let kayitliCidler = null;
  if (cfg.kayitliListe) { try { const j = JSON.parse(fs.readFileSync(hafizaYolu('secilenler.json'), 'utf8')); kayitliCidler = new Set((j.cidler || j).map(String)); log('Kayitli liste yuklendi: ' + kayitliCidler.size + ' urun (AYNI urunler secilecek).'); } catch (e) { log('Kayitli liste okunamadi — once digerini (Ayni urunler KAPALI) calistir.'); } }
  const cidler = await urunleriIsaretle(page, { altSinir, kelimeVar, kelimeYok, musteriFiyati, log, dur, kayitliCidler });
  const secSayi = cidler.length;
  if (!cfg.kayitliListe) { try { fs.writeFileSync(hafizaYolu('secilenler.json'), JSON.stringify({ ts: Date.now(), esik, tolerans, cidler })); log('Secilen ' + cidler.length + ' urun kaydedildi (digeri "Ayni urunler" ile bunu kullanir).'); } catch (e) {} }
  log('TOPLAM ISARETLENEN: ' + secSayi + ' urun (>= ' + altSinir + ' ₺)');
  if (secSayi === 0) { log('Uygun urun yok. Kategori adi / esik / tolerans kontrol et. Duruyor.'); return; }

  await page.evaluate(() => { const b = [...document.querySelectorAll('button,bl-button')].find((x) => /Ürünleri Seç/i.test((x.textContent || '')) && x.offsetParent !== null); if (b) (b.shadowRoot?.querySelector('button') || b).click(); });
  await bekle(2000); await tiklaDevam(); log('Urunler secildi -> DEVAM (Kupon Detaylari)'); await bekle(2500);

  // ADIM 3
  await page.evaluate(() => { const r = [...document.querySelectorAll('label,div,span')].find((e) => /Tutar\s*\(₺\)\s*İndirimi/i.test((e.textContent || '').replace(/\s+/g, ' ')) && (e.textContent || '').length < 40); if (r) { const inp = r.closest('label')?.querySelector('input[type=radio]') || r.querySelector('input[type=radio]'); (inp || r).click(); } });
  await bekle(1000);
  log((await tileSec(page, tutar, /Kupon Tutar/)) ? ('Tutar: ' + tutar + ' ₺') : ('Tutar tile bulunamadi (' + tutar + ') — elle sec.'));
  await bekle(700);
  log((await tileSec(page, altLimit, /Alışveriş Alt Limiti/)) ? ('Alt limit: ' + altLimit + ' ₺') : 'Alt limit tile bulunamadi — elle sec.');
  await bekle(700);
  await page.evaluate(({ adet }) => { const bas = [...document.querySelectorAll('*')].find((e) => /Kupon Adedi/i.test((e.textContent || '')) && (e.textContent || '').length < 40); let inp = null; if (bas) { let kap = bas.parentElement; for (let d = 0; d < 4 && kap && !inp; d++) { inp = kap.querySelector('input[type=text],input[type=number],input'); kap = kap.parentElement; } } if (inp) { const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; set.call(inp, '' + adet); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); } }, { adet });
  log('Kupon adedi: ' + adet);
  await bekle(800); await tiklaDevam(); log('Kupon Detaylari -> DEVAM (ONAY)'); await bekle(2500);

  log('=== HAZIR: ONAY EKRANI — PROGRAM DURDU ===');
  log(secSayi + ' urune ' + tutar + ' ₺ kupon (alt limit ' + altLimit + ', adet ' + adet + '). KONTROL ET, dogruysa KENDIN onayla.');
}

module.exports = { run };
