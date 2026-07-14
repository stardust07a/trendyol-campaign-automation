/**
 * KOMISYON (rate-card) + AVANTAJ ETIKET (badge) MODULU
 * KURU: uygun araligi raporlar. GERCEK (komGercek): "Sec"e tiklar / fiyat yazar. GUNCELLE BASMAZ.
 *
 * Komisyon GORUNEN urun: taban kurali (komisyonKurallari.json). Uygun araliklardan (fiyat>=taban)
 *   EN DUSUK komisyonlu secilir. ("Gecerli aralik" zaten en uygunsa dokunmaz.)
 * Komisyon GORUNMEYEN urun (sadece badge): fiyat kutusuna limit*(1-tolerans/100) yazar (500'u gecmez).
 *
 * 100 varyant secince: ses + DUR. Sen "Secilenleri Guncelle" yap, yesil butona bas -> devam.
 * Hafta + kategori: SEN elle sec.
 */
const { kaliciTarayiciBaslat } = require('./tarayiciBaslat');
const path = require('path');
const fs = require('fs');
const { rapor: raporYolu } = require('./klasorler');

const PROFILE = path.join(__dirname, 'tarayici-profili');
const RATE_URL = 'https://partner.trendyol.com/pricing/rate-card';
const BADGE_URL = 'https://partner.trendyol.com/pricing/badge';
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

function paraCoz(x) {
  if (x == null) return null;
  x = ('' + x).trim();
  if (x.includes('.') && x.includes(',')) x = x.replace(/\./g, '').replace(',', '.');
  else if (x.includes(',')) x = x.replace(',', '.');
  else if (x.includes('.')) { const p = x.split('.'); if (!(p.length === 2 && p[1].length <= 2)) x = x.replace(/\./g, ''); }
  const v = parseFloat(x.replace(/[^\d.]/g, ''));
  return isNaN(v) ? null : v;
}
const vir = (n) => (n == null ? '' : (Math.round(n * 100) / 100).toString().replace('.', ','));

function tabanBul(kurallar, kom) {
  if (kom == null) return null;
  for (const b of kurallar) { if (kom <= b.komMax + 0.0001) return b.taban; }
  return kurallar.length ? kurallar[kurallar.length - 1].taban : null;
}

async function capBekle(page, log, dur, mesaj, otoOnay) {
  if (otoOnay) {
    log('>> ' + mesaj + ' OTO-ONAY: Secilenleri Guncelle -> Fiyati Tarife Boyunca Guncelle...');
    let a = false; try { a = await page.evaluate(() => { const b = [...document.querySelectorAll('button,bl-button')].find((x) => /Seçilenleri Güncelle/i.test(x.textContent || '') && !x.hasAttribute('disabled') && x.offsetParent !== null); if (b) { (b.shadowRoot ? b.shadowRoot.querySelector('button') || b : b).click(); return true; } return false; }); } catch (e) {}
    await bekle(2500);
    let c = false; try { c = await page.evaluate(() => { const b = [...document.querySelectorAll('button,bl-button')].find((x) => /Fiyatı Tarife Boyunca Güncelle/i.test(x.textContent || '') && x.offsetParent !== null); if (b) { (b.shadowRoot ? b.shadowRoot.querySelector('button') || b : b).click(); return true; } return false; }); } catch (e) {}
    await bekle(4500);
    log('   Guncelleme gonderildi (SecGuncelle=' + a + ', Tarife=' + c + '). Devam.');
    return;
  }
  log('@@SES_KATEGORI@@');
  log('>> ' + mesaj + ' Ustten "Secilenleri Guncelle" (+ "Fiyati Tarife Boyunca Guncelle") yap. Sonra mavi DEVAM butonuna bas.');
  try {
    await page.evaluate(() => {
      window.__komDevam = false;
      const eski = document.getElementById('__komDevamBtn'); if (eski) eski.remove();
      const b = document.createElement('button'); b.id = '__komDevamBtn';
      b.textContent = '✅ Guncelledim — DEVAM ET';
      b.style.cssText = 'position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:24px;padding:16px 26px;font-size:17px;font-weight:800;background:#2563eb;color:#fff;border:none;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.4);cursor:pointer';
      b.onclick = () => { window.__komDevam = true; b.remove(); };
      document.body.appendChild(b);
    });
  } catch (e) {}
  for (let i = 0; i < 1800 && !dur(); i++) { let h = false; try { h = await page.evaluate(() => !!window.__komDevam); } catch (e) {} if (h) break; await bekle(1000); }
  await bekle(1500);
}

async function run(cfg, log, shouldStop) {
  const dur = () => (shouldStop ? shouldStop() : false);
  let K = {};
  try { K = JSON.parse(fs.readFileSync(path.join(__dirname, 'komisyonKurallari.json'), 'utf8')); }
  catch (e) { log('HATA: komisyonKurallari.json okunamadi: ' + (e.message || e)); return; }

  const gercek = !!cfg.komGercek;
  const otoOnay = !!cfg.komOtoOnay;
  const badge = !!cfg.badge;
  const limit = Number(cfg.badgeLimit) || 500;
  const tol = Number(cfg.badgeTolerans) || 0;
  const fiyatYaz = Math.round(limit * (1 - tol / 100) * 100) / 100; // komisyon yoksa yazilacak
  const komCap = Number(cfg.komCap) || 100;
  const kelimeVar = (Array.isArray(cfg.komKelimeVar) ? cfg.komKelimeVar : (K.kelimeVar || [])).map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);
  const kelimeYok = (Array.isArray(cfg.komKelimeYok) && cfg.komKelimeYok.length ? cfg.komKelimeYok : (K.kelimeYok || [])).map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);
  const bantKural = (Array.isArray(cfg.komisyonBantlari) && cfg.komisyonBantlari.length ? cfg.komisyonBantlari : (Array.isArray(K.bantlar) ? K.bantlar : []))
    .map((b) => ({ komMax: Number(b.komMax), taban: Number(b.taban) }))
    .filter((b) => Number.isFinite(b.komMax) && Number.isFinite(b.taban))
    .sort((a, b) => a.komMax - b.komMax);
  const bekleSayfa = Number(cfg.beklemeSayfaMs) || 1200;
  const raporYaz = cfg.raporYaz !== false;
  const URL = badge ? BADGE_URL : RATE_URL;

  log((badge ? 'AVANTAJ ETIKET' : 'KOMISYON') + ' MODU ' + (gercek ? (otoOnay ? '(GERCEK + OTO-ONAY: Tarife Boyunca Guncelle)' : '(GERCEK — GUNCELLE BASMAZ, sen onayla)') : '(KURU — sadece rapor)'));
  log('Taban: ' + bantKural.map((b) => '<=%' + b.komMax + '->' + b.taban).join(' ') + (badge ? ' | Komisyon yoksa: ' + vir(limit * (1 - tol / 100)) + '-' + limit + ' arasi secenek sec' : ''));
  log('100-cap: ' + komCap + ' | haric: ' + (kelimeYok.join(', ') || '-'));

  const rapor = [['Baslik', 'Araliklar', 'GuncelKom', 'Secilen', 'Fiyat', 'Kom', 'Karar']];

  const ctx = await kaliciTarayiciBaslat(PROFILE);
  const page = ctx.pages()[0] || await ctx.newPage();
  try { await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) { log('Sayfa acilamadi: ' + (e.message || e)); }
  await bekle(2500);

  // HAFTA + KATEGORI KAPISI
  log('@@SES_KATEGORI@@');
  log('>> HAFTAYI (orn 14 Temmuz) ve KATEGORIYI sec + Filtrele. Hazir olunca yesil butona bas.');
  try {
    await page.evaluate(() => {
      window.__komHazir = false;
      if (document.getElementById('__komBtn')) return;
      const b = document.createElement('button'); b.id = '__komBtn';
      b.textContent = '✅ Hafta+Kategori hazir — BASLA';
      b.style.cssText = 'position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:24px;padding:16px 26px;font-size:17px;font-weight:800;background:#16a34a;color:#fff;border:none;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.4);cursor:pointer';
      b.onclick = () => { window.__komHazir = true; b.remove(); };
      document.body.appendChild(b);
    });
  } catch (e) {}
  for (let i = 0; i < 1200 && !dur(); i++) { let h = false; try { h = await page.evaluate(() => !!window.__komHazir); } catch (e) {} if (h) break; await bekle(1000); }
  log('>> Sayfa boyutu 50 deneniyor...');
  try {
    await page.evaluate(() => {
      const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => /50/.test(o.textContent || '')) && /ürün|adet|sayfa/i.test((s.textContent || '') + (s.previousSibling && s.previousSibling.textContent || '')));
      if (sel) { const opt = [...sel.options].find((o) => /50/.test(o.textContent || '')); if (opt) { sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true })); sel.dispatchEvent(new Event('input', { bubbles: true })); } }
    });
  } catch (e) {}
  await bekle(2000);
  log('>> Basliyor... (Her Sayfada 50 elle de secebilirsin)');
  await bekle(500);

  const say = { taranan: 0, secildi: 0, fiyatYazildi: 0, zatenUygun: 0, uygunYok: 0, kelimeEle: 0 };
  let sayfa = 0, turSecilen = 0;
  const gorulen = new Set();

  while (!dur()) {
    sayfa++;
    await bekle(bekleSayfa);
    let satirlar = [];
    try {
      satirlar = await page.evaluate(() => {
        const clean = (s) => (s || '').toString().replace(/\s+/g, ' ').trim();
        const trs = [...document.querySelectorAll('tr')].filter((t) => /ve (altı|üstü)/i.test(t.textContent || '') && t.querySelector('.price-box,[class*=price-box]'));
        return trs.map((t, ri) => {
          const cell0 = t.querySelector('td');
          let ad = clean(cell0 ? cell0.textContent : '');
          ad = ad.replace(/^Önerilen Ürün/i, '').replace(/^\d+\.\s*Buybox\s*\d+\.\s*sıradasınız/i, '').trim();
          const mk = ad.search(/Model Kod/i); if (mk > 0) ad = ad.slice(0, mk).trim();
          if (!ad || ad.length < 4) ad = [...t.querySelectorAll('a')].map((a) => clean(a.textContent)).filter((x) => x.length > 8).sort((a, b) => b.length - a.length)[0] || '';
          const kartlar = [...t.querySelectorAll('.price-box,[class*=price-box]')].map((k, ci) => {
            const txt = clean(k.textContent);
            return { ci, fiyat: (txt.match(/([\d.,]+)\s*₺/) || [])[1] || null, kom: (txt.match(/%\s*([\d.,]+)/) || [])[1] || null, gecerli: /Geçerli aralık/i.test(txt), secilebilir: !!k.querySelector('.radio-wrapper') };
          });
          const guncelKom = (clean(t.textContent).match(/Güncel Komisyon[^%]*%\s*([\d.,]+)/i) || [])[1] || null;
          return { ri, baslik: (ad || '').slice(0, 90), kartlar, guncelKom };
        });
      });
    } catch (e) { log('Sayfa ' + sayfa + ' okunamadi: ' + (e.message || e)); }

    if (!satirlar.length) { log('Sayfa ' + sayfa + ': satir yok, bitti.'); break; }

    let yeni = 0, sayfaSecim = 0;
    for (const s of satirlar) {
      if (dur()) break;
      const anahtar = s.baslik + '|' + s.kartlar.map((k) => k.fiyat + '/' + k.kom).join('|');
      if (gorulen.has(anahtar)) continue;
      gorulen.add(anahtar); yeni++; say.taranan++;

      const b = s.baslik.toLocaleLowerCase('tr');
      const varMi = kelimeVar.length === 0 || kelimeVar.every((k) => b.includes(k));
      const yokMu = !kelimeYok.some((k) => b.includes(k));
      const ozet = s.kartlar.map((k) => (k.gecerli ? '[' : '') + vir(paraCoz(k.fiyat)) + (k.kom ? '=%' + vir(paraCoz(k.kom)) : '') + (k.gecerli ? ']' : '')).join(' ');
      if (!varMi || !yokMu) { say.kelimeEle++; rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', '', '', '', 'ATLA (kelime)']); continue; }

      const komVar = s.kartlar.some((k) => paraCoz(k.kom) != null);
      let sectiMi = false;

      if (komVar) {
        // TABAN kurali
        let en = null;
        for (const k of s.kartlar) {
          const f = paraCoz(k.fiyat), km = paraCoz(k.kom);
          if (f == null || km == null) continue;
          const taban = tabanBul(bantKural, km);
          if (taban != null && f + 0.001 >= taban) { if (!en || km < en.km) en = { ci: k.ci, f, km, gecerli: k.gecerli, secilebilir: k.secilebilir }; }
        }
        if (!en) { say.uygunYok++; rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', '', '', '', 'ATLA (taban alti)']); continue; }
        if (en.gecerli || !en.secilebilir) { say.zatenUygun++; rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', (en.ci + 1) + '.', vir(en.f), '%' + vir(en.km), 'ZATEN UYGUN']); continue; }
        if (gercek) {
          try { await page.evaluate(({ ri, ci }) => { const trs = [...document.querySelectorAll('tr')].filter((t) => /ve (altı|üstü)/i.test(t.textContent || '') && t.querySelector('.price-box,[class*=price-box]')); const t = trs[ri]; if (!t) return; const k = [...t.querySelectorAll('.price-box,[class*=price-box]')][ci]; if (!k) return; const w = k.querySelector('.radio-wrapper'); if (w) w.click(); }, { ri: s.ri, ci: en.ci }); await bekle(250); } catch (e) {}
        }
        say.secildi++; sectiMi = true;
        rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', (en.ci + 1) + '.', vir(en.f), '%' + vir(en.km), gercek ? 'SECILDI' : 'SECILECEK']);
        log('  ' + (gercek ? '✔' : '·') + ' ' + (en.ci + 1) + '. ' + vir(en.f) + '₺ %' + vir(en.km) + '  ' + s.baslik.slice(0, 38));
      } else if (badge) {
        // KOMISYON YOK -> aralik seceneklerinden [limit*(1-tol), limit] arasindaki EN YUKSEGI sec (fiyat YAZMAZ)
        const altS = limit * (1 - tol / 100);
        let sec = null;
        for (const k of s.kartlar) { const f = paraCoz(k.fiyat); if (f == null) continue; if (f <= limit + 0.001 && f + 0.001 >= altS) { if (!sec || f > sec.f) sec = { ci: k.ci, f, gecerli: k.gecerli, secilebilir: k.secilebilir }; } }
        if (!sec) { say.uygunYok++; rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', '', '', '', 'ATLA (' + vir(altS) + '-' + limit + ' arasi secenek yok)']); continue; }
        if (sec.gecerli || !sec.secilebilir) { say.zatenUygun++; rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', (sec.ci + 1) + '.', vir(sec.f), '(kom yok)', 'ZATEN UYGUN']); continue; }
        if (gercek) { try { await page.evaluate(({ ri, ci }) => { const trs = [...document.querySelectorAll('tr')].filter((t) => /ve (altı|üstü)/i.test(t.textContent || '') && t.querySelector('.price-box,[class*=price-box]')); const t = trs[ri]; if (!t) return; const k = [...t.querySelectorAll('.price-box,[class*=price-box]')][ci]; if (!k) return; const w = k.querySelector('.radio-wrapper'); if (w) w.click(); }, { ri: s.ri, ci: sec.ci }); await bekle(250); } catch (e) {} }
        say.secildi++; sectiMi = true;
        rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', (sec.ci + 1) + '.', vir(sec.f), '(kom yok)', gercek ? 'SECILDI' : 'SECILECEK']);
        log('  ' + (gercek ? '✔' : '·') + ' ' + (sec.ci + 1) + '. ' + vir(sec.f) + '₺ (kom yok, ' + vir(altS) + '-' + limit + ')  ' + s.baslik.slice(0, 34));
      } else {
        say.uygunYok++; rapor.push([s.baslik, ozet, s.guncelKom ? '%' + s.guncelKom : '', '', '', '', 'ATLA (komisyon yok)']); continue;
      }

      // CAP: komisyon -> komCap; badge -> sayfa sonu (asagida)
      if (sectiMi && gercek) { sayfaSecim++; if (!badge) { turSecilen++; if (turSecilen >= komCap) { await capBekle(page, log, dur, komCap + ' varyant secildi (limit).', otoOnay); turSecilen = 0; } } }
    }
    log('Sayfa ' + sayfa + ' | taranan: ' + say.taranan + ' | secildi: ' + say.secildi + ' | zaten uygun: ' + say.zatenUygun + ' | kelime: ' + say.kelimeEle);
    if (yeni === 0 && sayfa > 1) { log('Yeni urun gelmedi, bitti.'); break; }
    // BADGE: sayfa degisince secim kaybolur -> once guncelle, sonra sonraki sayfa
    if (badge && gercek && sayfaSecim > 0) { await capBekle(page, log, dur, 'Bu sayfada ' + sayfaSecim + ' urun secildi/yazildi. SONRAKI SAYFAYA GECMEDEN guncelle (badge de sayfa degisince secim KAYBOLUR).', otoOnay); }

    const ilerledi = await page.evaluate(() => {
      const blp = document.querySelector('bl-pagination');
      if (blp && blp.shadowRoot) { const nx = [...blp.shadowRoot.querySelectorAll('bl-button,button')].find((b) => /arrow_right/i.test((b.getAttribute && b.getAttribute('icon')) || '')); if (nx) { const dis = nx.disabled || nx.hasAttribute('disabled') || /disabled/i.test(nx.className || ''); if (dis) return false; (nx.shadowRoot ? nx.shadowRoot.querySelector('button') || nx : nx).click(); return true; } }
      const alt = [...document.querySelectorAll('button,bl-button,a')].find((x) => /Sonraki/i.test(x.textContent || '') && !x.hasAttribute('disabled'));
      if (alt) { alt.click(); return true; }
      return false;
    }).catch(() => false);
    if (!ilerledi) { log('Son sayfa. Bitti.'); break; }
  }

  let dosya = null;
  if (raporYaz && rapor.length > 1) {
    const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    dosya = raporYolu((badge ? 'badge' : 'komisyon') + '-secim-' + ts + '.csv');
    const csv = '﻿' + rapor.map((r) => r.map((c) => '"' + ('' + c).replace(/"/g, '""') + '"').join(';')).join('\r\n');
    try { fs.writeFileSync(dosya, csv); } catch (e) { dosya = null; }
  }

  log('--- OZET ---');
  log('Taranan: ' + say.taranan + ' | secildi: ' + say.secildi + ' (fiyat yazilan: ' + say.fiyatYazildi + ') | zaten uygun: ' + say.zatenUygun + ' | uygun yok: ' + say.uygunYok + ' | kelime: ' + say.kelimeEle);
  if (dosya) log('RAPOR: ' + dosya);
  if (gercek) log('NOT: SECILDI/YAZILDI. Ustten "Secilenleri Guncelle" -> "Fiyati Tarife Boyunca Guncelle" ile SEN onayla. Program GUNCELLEMEDI.');
}

module.exports = { run };
