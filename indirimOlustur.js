/**
 * INDIRIM OLUSTURUCU (basket-promotions/create — Net Indirim).
 * Kategoriyi ELLE secersin (yesil buton). SON "Indirim Olustur" butonuna BASMAZ.
 */
const { kaliciTarayiciBaslat } = require('./tarayiciBaslat');
const path = require('path');
const fs = require('fs');
const { hafiza: hafizaYolu } = require('./klasorler');
const { sayfaBoyutu20, kategoriKapisi, musteriFiyatiFactory, urunleriIsaretle, bekle } = require('./secimOrtak');

const PROFILE = path.join(__dirname, 'tarayici-profili');
const URL = 'https://partner.trendyol.com/promotions/basket-promotions/create';

async function run(cfg, log, shouldStop) {
  const dur = () => (shouldStop ? shouldStop() : false);
  let K = {};
  try { K = JSON.parse(fs.readFileSync(path.join(__dirname, 'komisyonKurallari.json'), 'utf8')); } catch (e) {}

  const esik = Number(cfg.kuponEsik) || 650;
  const tolerans = Number(cfg.kuponTolerans) || 0;
  const altSinir = Math.round(esik * (1 - tolerans / 100) * 100) / 100;
  const tutar = Number(cfg.kuponTutar) || 75;
  const adet = Number(cfg.kuponAdet) || 1000;
  const indirimAdi = cfg.indirimAdi || (tutar + ' TL tshirt');
  const kelimeVar = (Array.isArray(cfg.komKelimeVar) && cfg.komKelimeVar.length ? cfg.komKelimeVar : (K.kelimeVar || [])).map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);
  const kelimeYok = (Array.isArray(cfg.komKelimeYok) && cfg.komKelimeYok.length ? cfg.komKelimeYok : (K.kelimeYok || [])).map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);

  log('INDIRIM OLUSTURUCU (Net Indirim) — SON "Indirim Olustur" BUTONUNA BASMAZ, durur.');
  log('Kategori: ELLE (yesil buton) | Kural: PLUS fiyati >= ' + altSinir + ' -> ' + tutar + ' ₺, adet ' + adet + ', ad: ' + indirimAdi);

  const ctx = await kaliciTarayiciBaslat(PROFILE);
  const page = ctx.pages()[0] || await ctx.newPage();
  const musteriFiyati = musteriFiyatiFactory(ctx, cfg.fiyatTipi || 'plus');

  try { await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) { log('Sayfa acilamadi: ' + (e.message || e)); }
  await bekle(3000);

  // Net Indirim
  const n1 = await page.evaluate(() => { const el = [...document.querySelectorAll('bl-radio,label,div,span')].find((e) => /^Net İndirim/i.test((e.textContent || '').replace(/\s+/g, ' ').trim()) && (e.textContent || '').length < 70 && e.offsetParent !== null); if (!el) return false; const r = el.closest('label')?.querySelector('input[type=radio]') || (el.querySelector && el.querySelector('input[type=radio]')); (r || el.shadowRoot?.querySelector('input') || el).click(); return true; });
  log(n1 ? 'Net Indirim secildi.' : 'Net Indirim bulunamadi — elle sec.');
  await bekle(1300);

  // Belirli Ürünler (basket ozel radio: .products-radio)
  const n2 = await page.evaluate(() => {
    const d = [...document.querySelectorAll('div.products-radio-content,label,div,span')].find((e) => /^Belirli Ürünler$/i.test((e.textContent || '').replace(/\s+/g, ' ').trim()) && (e.textContent || '').length < 30 && e.offsetParent !== null);
    if (!d) return false;
    const kap = d.closest('[class*=products-radio]') || d.closest('label') || d.parentElement;
    const r = d.closest('label')?.querySelector('input[type=radio]') || (d.querySelector && d.querySelector('input[type=radio]'));
    (r || kap || d).click();
    return true;
  });
  log(n2 ? 'Belirli Urunler secildi.' : 'Belirli Urunler bulunamadi — elle sec.');
  await bekle(1500);

  // Ürün Seçin -> modal
  await page.evaluate(() => { const s = [...document.querySelectorAll('button,bl-button')].find((b) => /Ürün Seç/i.test((b.textContent || '')) && !/Toplu/i.test(b.textContent || '') && b.offsetParent !== null); if (s) (s.shadowRoot?.querySelector('button') || s).click(); });
  await bekle(3000);

  // KATEGORIYI ELLE SEC (yesil buton)
  await kategoriKapisi(page, log, dur, 'Acilan urun penceresinde kategoriyi (T-Shirt) ELLE filtrele');
  log('>> Sayfa boyutu 20 + urunler taraniyor...');
  await sayfaBoyutu20(page, log);

  let kayitliCidler = null;
  if (cfg.kayitliListe) { try { const j = JSON.parse(fs.readFileSync(hafizaYolu('secilenler.json'), 'utf8')); kayitliCidler = new Set((j.cidler || j).map(String)); log('Kayitli liste yuklendi: ' + kayitliCidler.size + ' urun (AYNI urunler secilecek).'); } catch (e) { log('Kayitli liste okunamadi — once digerini (Ayni urunler KAPALI) calistir.'); } }
  const cidler = await urunleriIsaretle(page, { altSinir, kelimeVar, kelimeYok, musteriFiyati, log, dur, kayitliCidler });
  const secSayi = cidler.length;
  if (!cfg.kayitliListe) { try { fs.writeFileSync(hafizaYolu('secilenler.json'), JSON.stringify({ ts: Date.now(), esik, tolerans, cidler })); log('Secilen ' + cidler.length + ' urun kaydedildi (digeri "Ayni urunler" ile bunu kullanir).'); } catch (e) {} }
  log('TOPLAM ISARETLENEN: ' + secSayi + ' urun (>= ' + altSinir + ' ₺)');
  if (secSayi === 0) { log('Uygun urun yok. Esik / tolerans / kategori kontrol et. Duruyor.'); return; }

  await page.evaluate(() => { const b = [...document.querySelectorAll('button,bl-button')].find((x) => /Ürünleri Seç/i.test((x.textContent || '')) && x.offsetParent !== null); if (b) (b.shadowRoot?.querySelector('button') || b).click(); });
  await bekle(2500);

  // Indirim Tipi: X TRY Indirim
  const tipOk = await page.evaluate(() => { const el = [...document.querySelectorAll('bl-radio,label,div,span')].find((e) => /X\s*TRY\s*İndirim/i.test((e.textContent || '').replace(/\s+/g, ' ')) && (e.textContent || '').length < 40 && e.offsetParent !== null); if (!el) return false; const r = el.closest('label')?.querySelector('input[type=radio]') || (el.querySelector && el.querySelector('input[type=radio]')); (r || el.shadowRoot?.querySelector('input') || el).click(); return true; });
  log(tipOk ? 'Indirim tipi: X TRY Indirim' : 'Indirim tipi bulunamadi — elle sec.');
  await bekle(1200);

  const inputDoldur = async (labelRe, deger, phRe) => page.evaluate(({ reStr, deger, phStr }) => {
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    let inp = null;
    if (phStr) { inp = [...document.querySelectorAll('input')].find((i) => new RegExp(phStr, 'i').test(i.getAttribute('placeholder') || '') && i.offsetParent !== null && !i.disabled); }
    if (!inp && reStr) { const rx = new RegExp(reStr, 'i'); const bas = [...document.querySelectorAll('label,div,span,bl-input')].find((e) => rx.test(clean(e.textContent)) && clean(e.textContent).length < 40); if (bas) { let kap = bas.closest('bl-input') || bas.parentElement; for (let d = 0; d < 4 && kap && !inp; d++) { inp = [...kap.querySelectorAll('input')].find((x) => !x.disabled && x.offsetParent !== null); kap = kap.parentElement; } } }
    if (inp) { const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; set.call(inp, '' + deger); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); return true; }
    return false;
  }, { reStr: labelRe ? (labelRe.source || labelRe) : null, deger, phStr: phRe ? (phRe.source || phRe) : null });

  log((await inputDoldur(/İndirim Tutar/, tutar, /^TRY$/)) ? ('Indirim tutari: ' + tutar) : 'Indirim tutari alani bulunamadi — elle gir.');
  await bekle(500);
  log((await inputDoldur(/Sipariş Adedi Limiti/, adet)) ? ('Siparis adedi: ' + adet) : 'Siparis adedi alani bulunamadi.');
  await bekle(500);
  log((await inputDoldur(/İndirim Adı/, indirimAdi)) ? ('Indirim adi: ' + indirimAdi) : 'Indirim adi alani bulunamadi — elle gir.');
  await bekle(800);

  log('=== HAZIR: PROGRAM DURDU (Indirim Olustur BASILMADI) ===');
  log(secSayi + ' urune ' + tutar + ' ₺ Net Indirim hazir. KONTROL ET, dogruysa KENDIN "Indirim Olustur"a bas.');
}

module.exports = { run };
