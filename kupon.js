/**
 * KUPON / INDIRIM ANALIZI  -  KURU (hicbir indirim OLUSTURMAZ)
 * -----------------------------------------------------------
 * Amac: kampanya+komisyonla hedef fiyata (449) inemeyen tisortlere,
 * TEK bir Net Indirim yuzdesi ile 449 civarina getirmek icin
 * MANTIKLI indirim yuzdesini hesaplamak ve hangi urunlere uygulanacagini raporlamak.
 *
 * Veri kaynagi: rate-card sayfasi ("Musterinin Gordugu Fiyat" her urunde var).
 * Bu, urunun SU AN gercekte satildigi fiyattir (kampanyalar dahil).
 *
 * Adimlar:
 *  1) rate-card ac, kategoriyi ELLE filtrele (yesil buton), kelimeleri uygula.
 *  2) Her tisortun musteri fiyatini oku.
 *  3) Ortalamayi al -> 449'a getirecek yuzdeyi hesapla -> mantikli degere yuvarla.
 *  4) 449 ustunde satilan urunleri (indirime aday) + onerilen % ile yeni fiyati raporla.
 *  HICBIR SEY OLUSTURULMAZ. Sadece CSV rapor.
 *
 * run(cfg, log, shouldStop)
 */
const { kaliciTarayiciBaslat } = require('./tarayiciBaslat');
const path = require('path');
const fs = require('fs');
const { rapor: raporYolu } = require('./klasorler');

const PROFILE = path.join(__dirname, 'tarayici-profili');
const RATE_URL = 'https://partner.trendyol.com/pricing/rate-card';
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

async function run(cfg, log, shouldStop) {
  const dur = () => (shouldStop ? shouldStop() : false);

  let K = {};
  try { K = JSON.parse(fs.readFileSync(path.join(__dirname, 'komisyonKurallari.json'), 'utf8')); } catch (e) {}

  const hedef = Number(cfg.hedefFiyat) || Number(K.hedefFiyat) || 449;
  const kelimeVar = (Array.isArray(cfg.komKelimeVar) && cfg.komKelimeVar.length ? cfg.komKelimeVar : (K.kelimeVar || []))
    .map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);
  const kelimeYok = (Array.isArray(cfg.komKelimeYok) && cfg.komKelimeYok.length ? cfg.komKelimeYok : (K.kelimeYok || []))
    .map((k) => ('' + k).toLocaleLowerCase('tr').trim()).filter(Boolean);
  const bekleSayfa = Number(cfg.beklemeSayfaMs) || 1200;
  const yuvarla = Number(cfg.kuponYuvarla) || 5; // onerilen %'yi en yakin 5'e yuvarla
  const raporYaz = cfg.raporYaz !== false;

  log('KUPON/INDIRIM ANALIZI (KURU - hicbir indirim olusturulmaz)');
  log('Hedef fiyat: ' + hedef + '  |  iceren: ' + (kelimeVar.join(', ') || '(hepsi)') + '  |  haric: ' + (kelimeYok.join(', ') || '-'));

  const ctx = await kaliciTarayiciBaslat(PROFILE);
  const page = ctx.pages()[0] || await ctx.newPage();
  try { await page.goto(RATE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 }); }
  catch (e) { log('Sayfa acilamadi: ' + (e.message || e)); }
  await bekle(2500);

  // kategori/filtre kapisi
  log('@@SES_KATEGORI@@');
  log('>> Tarayicida kategoriyi (T-Shirt) SEC + Filtrele. Hazir olunca yesil butona bas.');
  try {
    await page.evaluate(() => {
      window.__kupHazir = false;
      if (document.getElementById('__kupBtn')) return;
      const b = document.createElement('button');
      b.id = '__kupBtn';
      b.textContent = '✅ Filtreyi yaptim — Indirim ANALIZI (kuru)';
      b.style.cssText = 'position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:24px;padding:16px 26px;font-size:17px;font-weight:800;background:#16a34a;color:#fff;border:none;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.4);cursor:pointer';
      b.onclick = () => { window.__kupHazir = true; b.remove(); };
      document.body.appendChild(b);
    });
  } catch (e) {}
  for (let i = 0; i < 900 && !dur(); i++) {
    let hazir = false;
    try { hazir = await page.evaluate(() => !!window.__kupHazir); } catch (e) {}
    if (hazir) break;
    await bekle(1000);
  }
  log('>> Basliyor (musteri fiyatlari okunuyor)...');
  await bekle(1500);

  const urunler = []; // {baslik, musteri, satis}
  const gorulen = new Set();
  let sayfa = 0;

  while (!dur()) {
    sayfa++;
    await bekle(bekleSayfa);
    let satirlar = [];
    try {
      satirlar = await page.evaluate(() => {
        const clean = (s) => (s || '').toString().replace(/\s+/g, ' ').trim();
        const trs = [...document.querySelectorAll('tr')].filter((t) => /Müşterinin Gördüğü Fiyat/i.test(t.textContent || ''));
        return trs.map((t) => {
          const link = [...t.querySelectorAll('a')].map((a) => clean(a.textContent)).filter((x) => x.length > 8).sort((a, b) => b.length - a.length)[0];
          const txt = clean(t.textContent);
          const mm = txt.match(/Müşterinin Gördüğü Fiyat\s*([\d.,]+)/i);
          const ss = txt.match(/Trendyol Satış Fiyatı\s*([\d.,]+)/i);
          return { baslik: link || txt.slice(0, 80), musteriRaw: mm ? mm[1] : null, satisRaw: ss ? ss[1] : null };
        });
      });
    } catch (e) { log('Sayfa ' + sayfa + ' okunamadi: ' + (e.message || e)); }

    let yeni = 0;
    for (const s of satirlar) {
      const anahtar = (s.baslik || '') + '|' + (s.musteriRaw || '');
      if (gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
      const b = ('' + (s.baslik || '')).toLocaleLowerCase('tr');
      const varMi = kelimeVar.length === 0 || kelimeVar.every((k) => b.includes(k));
      const yokMu = !kelimeYok.some((k) => b.includes(k));
      if (!varMi || !yokMu) continue;
      const musteri = paraCoz(s.musteriRaw);
      if (musteri == null) continue;
      urunler.push({ baslik: s.baslik, musteri, satis: paraCoz(s.satisRaw) });
      yeni++;
    }
    log('Sayfa ' + sayfa + ' | uygun tisort (kumulatif): ' + urunler.length);
    if (yeni === 0 && sayfa > 1) { log('Yeni urun gelmedi, bitti.'); break; }

    let sonrakiVar = false;
    try {
      sonrakiVar = await page.evaluate(() => {
        const p = document.querySelector('bl-pagination');
        if (p && p.shadowRoot) {
          const btns = [...p.shadowRoot.querySelectorAll('bl-button, button')];
          const nx = btns.find((b) => /next|arrow_right|Sonraki/i.test((b.getAttribute('icon') || '') + ' ' + (b.textContent || '')) || b.classList.contains('next'));
          if (nx && !nx.hasAttribute('disabled')) { (nx.shadowRoot ? nx.shadowRoot.querySelector('button') || nx : nx).click(); return true; }
        }
        const alt = [...document.querySelectorAll('button, bl-button, a')].find((x) => /Sonraki/i.test(x.textContent || '') && !x.hasAttribute('disabled'));
        if (alt) { alt.click(); return true; }
        return false;
      });
    } catch (e) {}
    if (!sonrakiVar) { log('Son sayfa. Tarama bitti.'); break; }
  }

  if (!urunler.length) { log('Uygun tisort bulunamadi (kelime filtresi cok mu dar? "iceren" kutusunu bosalt).'); return; }

  // hesaplar
  const tumFiyat = urunler.map((u) => u.musteri);
  const ortTum = tumFiyat.reduce((a, b) => a + b, 0) / tumFiyat.length;
  const adaylar = urunler.filter((u) => u.musteri > hedef + 0.001); // 449 ustunde satilanlar
  const ortAday = adaylar.length ? adaylar.reduce((a, b) => a + b.musteri, 0) / adaylar.length : 0;

  // onerilen %: TUM tisort ortalamasini 449'a getirecek yuzde, en yakin 5'e (asagi degil yakin) yuvarla
  const hamYuzde = ortTum > 0 ? (1 - hedef / ortTum) * 100 : 0;
  const oneri = Math.max(0, Math.round(hamYuzde / yuvarla) * yuvarla);

  log('--- OZET ---');
  log('Uygun tisort: ' + urunler.length + ' | 449 ustunde satilan (aday): ' + adaylar.length);
  log('Ortalama musteri fiyati (tum): ' + vir(ortTum) + ' ₺ | (sadece adaylar): ' + vir(ortAday) + ' ₺');
  log('449 icin gereken ham yuzde (tum ort.): %' + vir(hamYuzde) + ' -> ONERILEN: %' + oneri);
  log('Onerilen %' + oneri + ' uygulanirsa: ort. ' + vir(ortTum) + ' -> ' + vir(ortTum * (1 - oneri / 100)) + ' ₺');

  // rapor
  let dosya = null;
  if (raporYaz) {
    const rapor = [['Baslik', 'MusteriFiyati', 'TrendyolSatis', '449Ustu(Aday)', 'GerekliTekil%', 'Onerilen%', 'YeniFiyat@Oneri', 'Not']];
    for (const u of urunler) {
      const aday = u.musteri > hedef + 0.001;
      const gerekli = u.musteri > 0 ? (1 - hedef / u.musteri) * 100 : 0;
      const yeni = u.musteri * (1 - oneri / 100);
      let not = '';
      if (!aday) not = '449 altinda - indirim gerekmez';
      else if (yeni < hedef - 0.01) not = 'oneri ile 449 ALTINA iner';
      else if (yeni > hedef + 20) not = 'oneri yetmez, 449 uzeri kalir';
      rapor.push([u.baslik, vir(u.musteri), vir(u.satis), aday ? 'EVET' : 'hayir', vir(gerekli), oneri, vir(yeni), not]);
    }
    // ozet satiri
    rapor.push([]);
    rapor.push(['OZET', 'ort(tum)=' + vir(ortTum), 'ort(aday)=' + vir(ortAday), 'aday=' + adaylar.length, 'ham%=' + vir(hamYuzde), 'ONERI%=' + oneri, '', '']);
    const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    dosya = raporYolu('kupon-analiz-' + ts + '.csv');
    const csv = '﻿' + rapor.map((r) => r.map((c) => '"' + ('' + c).replace(/"/g, '""') + '"').join(';')).join('\r\n');
    try { fs.writeFileSync(dosya, csv); } catch (e) { dosya = null; }
  }
  if (dosya) log('RAPOR: ' + dosya);
  log('NOT: Hicbir indirim olusturulmadi. Onerilen %\'yi ve aday listesini raporda dogrula.');
  log('Sonraki adim: bu %\'yi basket-promotions/create ekraninda Net Indirim olarak uygulama (ayri, onayli).');
}

module.exports = { run };
