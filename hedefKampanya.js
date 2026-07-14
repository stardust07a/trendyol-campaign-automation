const { kaliciTarayiciBaslat } = require('./tarayiciBaslat');
const path = require('path');
const fs = require('fs');
const { hafiza: hafizaYolu } = require('./klasorler');

const PROFILE = path.join(__dirname, 'tarayici-profili');
const bekle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function kontrolluBekle(ms, dur, log) {
  let kalan = Math.max(0, Number(ms) || 0);
  while (kalan > 0 && !dur()) {
    if (kalan === ms || kalan === 60000 || kalan === 30000) log(`>> Sonraki açılışa ${Math.ceil(kalan / 1000)} saniye...`);
    const parca = Math.min(5000, kalan);
    await bekle(parca); kalan -= parca;
  }
  return !dur();
}

function paraCoz(x) {
  if (x == null) return null;
  let s = String(x).trim().replace(/[^\d.,]/g, '');
  if (s.includes('.') && s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function kampanyaKuralCoz(metin, tur) {
  const t = String(metin || '').replace(/\s+/g, ' ');
  const yuzdeM = t.match(/(?:Net\s*)?%\s*(\d+(?:[.,]\d+)?)\s*(?:İndirim|indirim)/i) ||
    t.match(/Sepette\s*%\s*(\d+(?:[.,]\d+)?)/i);
  const esikM = t.match(/(\d[\d.]*)\s*TL['’]?ye\s*%\s*(\d+(?:[.,]\d+)?)/i);
  const adetM = t.match(/(\d+)\s*Adet\s*ve\s*Üzeri\s*%\s*(\d+(?:[.,]\d+)?)/i);
  const kuponM = t.match(/(\d[\d.]*)\s*TL\s*Üzerine\s*(\d[\d.]*)\s*TL\s*Kupon/i);
  if (kuponM) return { tur, tip: 'sabit', esik: paraCoz(kuponM[1]), tutar: paraCoz(kuponM[2]), oran: 0, adet: 1 };
  if (adetM) return { tur, tip: 'yuzde', esik: 0, tutar: 0, oran: paraCoz(adetM[2]), adet: Number(adetM[1]) };
  if (esikM) return { tur, tip: 'yuzde', esik: paraCoz(esikM[1]), tutar: 0, oran: paraCoz(esikM[2]), adet: 1 };
  return { tur, tip: 'yuzde', esik: 0, tutar: 0, oran: yuzdeM ? paraCoz(yuzdeM[1]) : null, adet: 1 };
}

function kampanyaTuruAlgila(metin) {
  const t = String(metin || '').replace(/\s+/g, ' ').toLocaleLowerCase('tr');
  if (/mikro\s*ihracat|mikro\s*ihracata\s*özel/.test(t)) return 'mikro';
  if (/trendyol\s*plus|plus\s*müşterilerine/.test(t)) return 'plus';
  if (/süper\s*avantajlı|avantajlı\s*fiyat|avantajlı\s*ürün/.test(t)) return 'avantaj';
  return 'normal';
}

function kampanyaIdCoz(url) {
  return String(url || '').match(/\/campaigns\/details\/(\d+)/i)?.[1] || String(url || '').match(/^\d+$/)?.[0] || '';
}

function adayHesapla(kural, fiyatlar, hedef, tolerans) {
  const alt = hedef * (1 - tolerans / 100);
  const ust = hedef * (1 + tolerans / 100);
  const normal = fiyatlar.normal;
  const plus = fiyatlar.plus != null ? fiyatlar.plus : normal;
  if (!(normal > 0)) return { uygun: false, sebep: 'ürün sayfasında fiyat yok' };

  // Türkiye/Plus fiyatı zaten hedefte veya hedefin altındaysa gereksiz yeni indirim yok.
  const mevcut = kural.tur === 'plus' ? plus : normal;
  if (kural.tur !== 'mikro' && mevcut <= ust) {
    return { uygun: false, sebep: mevcut < alt ? 'mevcut fiyat hedefin altında' : 'mevcut fiyat zaten hedefte', mevcut };
  }
  if (kural.oran == null && kural.tip !== 'sabit') return { uygun: false, sebep: 'kampanya oranı okunamadı' };
  if (kural.esik > 0 && normal + 0.001 < kural.esik) return { uygun: false, sebep: 'kampanya alt limiti sağlanmıyor', mevcut };

  let sonuc;
  if (kural.tip === 'sabit') sonuc = normal - kural.tutar;
  else sonuc = normal * (1 - kural.oran / 100);
  // Kampanyalar art arda uygulanır. Tek kampanyada hedefe varması şart değil;
  // fiyatı hedefe doğru düşürmesi ve alt toleransın altına taşımaması yeterlidir.
  const uygun = sonuc >= alt - 0.01 && sonuc < mevcut - 0.01;
  return {
    uygun,
    mevcut,
    sonuc,
    sebep: uygun
      ? (sonuc <= ust + 0.01 ? (kural.adet > 1 ? `${kural.adet} adet koşuluyla hedefte` : 'hedef aralığında') : 'hedefe doğru ilerliyor')
      : `sonuç ${sonuc.toFixed(2)} TL uygun değil`,
  };
}

async function filtreleriUygula(page, urunAdi, kategoriYolu, log) {
  const urun = String(urunAdi || '').trim();
  const yol = String(kategoriYolu || '').split(/\s*(?:>|\/|→)\s*/).map((x) => x.trim()).filter(Boolean);
  if (!urun && !yol.length) return { ok: false, sebep: 'otomatik filtre alanları boş' };

  if (urun) {
    const yazildi = await page.evaluate((deger) => {
      const host = document.querySelector('[data-testid="product-title-input"]');
      if (!host) return false;
      try { host.value = deger; } catch (_) {}
      const input = host.shadowRoot?.querySelector('input');
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(input, deger); else input.value = deger;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      host.dispatchEvent(new CustomEvent('bl-input', { detail: deger, bubbles: true }));
      host.dispatchEvent(new Event('input', { bubbles: true }));
      host.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, urun).catch(() => false);
    if (!yazildi) return { ok: false, sebep: 'Ürün Adı alanı bulunamadı' };
  }

  if (yol.length) {
    const acildi = await page.evaluate(() => {
      const host = document.querySelector('[data-testid="category"] bl-input') || document.querySelector('[data-testid="category"]');
      if (!host) return false; host.click(); return true;
    }).catch(() => false);
    if (!acildi) return { ok: false, sebep: 'Kategori Seçimi alanı bulunamadı' };
    await bekle(350);
    for (let i = 0; i < yol.length; i++) {
      const yer = await page.evaluate((ad) => {
        const kok = document.querySelector('[data-testid="category"] .node-container');
        if (!kok) return { ok: false };
        const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
        const aranan = norm(ad);
        const nodes = [...kok.querySelectorAll('.node')];
        for (let ni = nodes.length - 1; ni >= 0; ni--) {
          const lis = [...nodes[ni].querySelectorAll('li')];
          for (let lii = 0; lii < lis.length; lii++) {
            const li = lis[lii];
            const metin = norm(li.childNodes?.[0]?.textContent || li.textContent);
            if (metin === aranan) return { ok: true, sutun: ni, sira: lii };
          }
        }
        return { ok: false };
      }, yol[i]).catch(() => ({ ok: false }));
      if (!yer.ok) return { ok: false, sebep: `kategori adımı bulunamadı: ${yol[i]}` };
      const nodes = page.locator('[data-testid="category"] .node');
      const node = nodes.nth(yer.sutun);
      const item = node.locator('li').nth(yer.sira);
      if (i < yol.length - 1) {
        // Ara seviyeler hover ile yan sütunu açar: Giyim -> Üst Giyim -> ...
        await item.hover({ force: true });
        await bekle(450);
      } else {
        // Son yaprak gerçek kategori seçimidir.
        await item.click({ force: true });
        await page.waitForFunction(() => !document.querySelector('[data-testid="category"] .node-container'), null, { timeout: 5000 }).catch(() => {});
        await bekle(700);
      }
    }
  }

  const filtre = page.locator('[data-testid="modal-search-button"]');
  if (await filtre.count() !== 1) return { ok: false, sebep: 'Filtrele butonu bulunamadı' };
  await filtre.click({ force: true });
  log('>> Filtrele butonuna basıldı; sonuçların yenilenmesi bekleniyor...');
  await bekle(2200);
  const sonucVar = await page.evaluate(() => document.querySelectorAll('tr.parent-element').length > 0).catch(() => false);
  if (!sonucVar) return { ok: false, sebep: 'Filtrele sonrası ürün tablosu yüklenmedi' };
  log(`>> Otomatik filtre tamamlandı · ürün adı: ${urun || '-'} · kategori: ${yol.join(' > ') || '-'}`);
  return { ok: true };
}

async function urunFiyatlariFactory(ctx) {
  const p = await ctx.newPage();
  await p.goto('https://www.trendyol.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  return async (contentId) => {
    for (let deneme = 0; deneme < 3; deneme++) {
      const r = await p.evaluate(async (id) => {
        try {
          const yanit = await fetch('https://www.trendyol.com/x/x-p-' + id, { credentials: 'include' });
          if (!yanit.ok) return null;
          const html = await yanit.text();
          if (!html.includes(String(id))) return null;
          const deger = (ad) => {
            const re = new RegExp('"' + ad + '"\\s*:\\s*\\{[^}]*?"value"\\s*:\\s*([0-9.]+)', 'i');
            const m = html.match(re); return m ? Number(m[1]) : null;
          };
          const normal = deger('couponApplicablePrice') ?? deger('originalPrice') ?? deger('discountedPrice') ?? deger('sellingPrice');
          const plus = deger('tyPlusCouponApplicablePrice') ?? normal;
          return { normal, plus, selling: deger('sellingPrice'), discounted: deger('discountedPrice') };
        } catch (_) { return null; }
      }, contentId).catch(() => null);
      if (r && r.normal > 0) return r;
      await bekle(900);
    }
    return null;
  };
}

async function parentVaryantlariOku(page, parentIdx) {
  const acik = await page.evaluate((pi) => {
    const pr = document.querySelectorAll('tr.parent-element')[pi];
    if (!pr) return { var: false, tiklandi: false };
    if (pr.nextElementSibling?.classList?.contains('child-element')) return { var: true, tiklandi: false };
    const icon = pr.querySelector('bl-icon.arrow-down-icon');
    if (!icon) return { var: false, tiklandi: false };
    icon.click(); return { var: false, tiklandi: true };
  }, parentIdx).catch(() => ({ var: false, tiklandi: false }));
  if (acik.tiklandi) await bekle(550);
  return page.evaluate((pi) => {
    const pr = document.querySelectorAll('tr.parent-element')[pi];
    if (!pr) return [];
    const out = [];
    const rowInfo = (row, parentIdx, childIdx) => {
      const a = row.querySelector('a[href*="-p-"]');
      const href = a?.href || '';
      const m = href.match(/-p-(\d+)/);
      const host = row.querySelector('bl-checkbox');
      const input = host?.shadowRoot?.querySelector('input');
      const satirKimligi = String(row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
      return { parentIdx, childIdx, contentId: m ? m[1] : null, baslik: (a?.textContent || row.textContent || '').trim(), satirKimligi, checked: !!input?.checked, hasCheckbox: !!input };
    };
    let n = pr.nextElementSibling, ci = 0;
    while (n?.classList?.contains('child-element')) { out.push(rowInfo(n, pi, ci++)); n = n.nextElementSibling; }
    if (!out.length) out.push(rowInfo(pr, pi, -1));
    return out;
  }, parentIdx);
}

async function checkboxSec(page, x) {
  return page.evaluate(({ parentIdx, childIdx }) => {
    const pr = document.querySelectorAll('tr.parent-element')[parentIdx];
    if (!pr) return false;
    let row = pr;
    if (childIdx >= 0) { let n = pr.nextElementSibling, i = 0; while (n?.classList?.contains('child-element')) { if (i++ === childIdx) { row = n; break; } n = n.nextElementSibling; } }
    const input = row.querySelector('bl-checkbox')?.shadowRoot?.querySelector('input');
    if (!input) return false;
    if (!input.checked) input.click();
    return !!input.checked;
  }, x).catch(() => false);
}

async function sonraki(page) {
  return page.evaluate(() => {
    const p = document.querySelector('bl-pagination');
    const b = p?.shadowRoot?.querySelector('bl-button.next') || [...(p?.shadowRoot?.querySelectorAll('bl-button') || [])].find((x) => x.getAttribute('icon') === 'arrow_right');
    if (!b || b.disabled) return false; b.click(); return true;
  }).catch(() => false);
}

async function kaldigiSayfayaGit(page, hedefSayfa, beklemeMs, log, dur) {
  const hedef = Math.max(1, Number(hedefSayfa) || 1);
  if (hedef <= 1) return 1;
  log(`>> Kaldığı sayfaya dönülüyor: ${hedef}`);
  let ulasilan = 1;
  while (ulasilan < hedef && !dur()) {
    if (!(await sonraki(page))) break;
    ulasilan++;
    await page.waitForFunction((p) => {
      const el = document.querySelector('bl-pagination');
      return !el || Number(el.currentPage) === p;
    }, ulasilan, { timeout: 10000 }).catch(() => {});
    await bekle(Math.max(350, Number(beklemeMs) || 800));
  }
  log(`>> Devam sayfası hazır: ${ulasilan}${ulasilan < hedef ? ` (istenen ${hedef}, son sayfaya ulaşıldı)` : ''}`);
  return ulasilan;
}

async function secimSayaciOku(page) {
  return page.evaluate(() => {
    const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
    const butonlar = [...document.querySelectorAll('bl-button,button')];
    const maksimum = butonlar.find((x) => /Maksimum Fiyata Getirip Onaya Gönder/i.test(norm(x.textContent)));
    const dogrudan = butonlar.find((x) => /^Seçilenleri\s+Onaya\s+Gönder\s*\(/i.test(norm(x.textContent)));
    const dm = norm(dogrudan?.textContent).match(/\(\s*(\d+)\s*\/\s*(\d+)\s*\)/);
    if (maksimum) {
      const radio = [...document.querySelectorAll('bl-radio')].find((x) => /Seçilen Ürünler/i.test(norm(x.textContent)));
      const rm = norm(radio?.textContent).match(/Seçilen Ürünler\s*\(\s*(\d+)\s*\)/i);
      return { tip: 'maksimum', secili: rm ? Number(rm[1]) : null, limit: dm ? Number(dm[2]) : 350 };
    }
    return dm ? { tip: 'dogrudan', secili: Number(dm[1]), limit: Number(dm[2]) } : { tip: null, secili: null, limit: null };
  }).catch(() => ({ tip: null, secili: null, limit: null }));
}

async function secilenleriOnayaGonder(page, log) {
  const tip = await page.evaluate(() => {
    const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
    const butonlar = [...document.querySelectorAll('bl-button,button')];
    if (butonlar.some((x) => /Maksimum Fiyata Getirip Onaya Gönder/i.test(norm(x.textContent)))) return 'maksimum';
    if (butonlar.some((x) => /^Seçilenleri\s+Onaya\s+Gönder\s*\(/i.test(norm(x.textContent)))) return 'dogrudan';
    return null;
  }).catch(() => null);
  if (!tip) { log('HATA: Kampanyanın onaya gönderme tipi tanınamadı.'); return false; }

  // Maksimum fiyat tipinde önce mutlaka "Seçilen Ürünler" seçilir; "Tüm Ürünler" kullanılmaz.
  if (tip === 'maksimum') {
    const kapsam = await page.evaluate(() => {
      const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
      const radio = [...document.querySelectorAll('bl-radio')].find((x) => /Seçilen Ürünler/i.test(norm(x.textContent)));
      if (!radio) return { ok: false, sebep: 'Seçilen Ürünler seçeneği bulunamadı' };
      const inner = radio.shadowRoot?.querySelector('input,[role="radio"]');
      try { (inner || radio).click(); } catch (_) { return { ok: false, sebep: 'Seçilen Ürünler tıklanamadı' }; }
      const grup = radio.closest('bl-radio-group');
      const deger = radio.getAttribute('value') || radio.value;
      if (grup && deger != null) {
        try { grup.value = deger; } catch (_) {}
        grup.dispatchEvent(new CustomEvent('bl-change', { detail: deger, bubbles: true }));
        grup.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return { ok: true };
    }).catch(() => ({ ok: false, sebep: 'Seçilen Ürünler seçilemedi' }));
    if (!kapsam.ok) { log('HATA: ' + kapsam.sebep + '; güvenlik için onay durduruldu.'); return false; }
    await bekle(900);
    const kapsamSecili = await page.evaluate(() => {
      const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
      const radio = [...document.querySelectorAll('bl-radio')].find((x) => /Seçilen Ürünler/i.test(norm(x.textContent)));
      if (!radio) return false;
      const inner = radio.shadowRoot?.querySelector('input,[role="radio"]');
      const grup = radio.closest('bl-radio-group');
      const deger = radio.getAttribute('value') || radio.value;
      return !!(inner?.checked || radio.checked || radio.getAttribute('checked') != null || (grup && deger != null && String(grup.value) === String(deger)));
    }).catch(() => false);
    if (!kapsamSecili) { log('HATA: "Seçilen Ürünler" seçimi doğrulanamadı; tüm ürünlerin gönderilmemesi için duruldu.'); return false; }
    log('>> Tip 1: "Seçilen Ürünler" seçildi; siyah maksimum fiyat butonu kullanılacak.');
  } else {
    log('>> Tip 2: Turuncu "Seçilenleri Onaya Gönder" butonu kullanılacak.');
  }

  let tiklandi = false;
  for (let i = 0; i < 12 && !tiklandi; i++) {
    tiklandi = await page.evaluate((onayTipi) => {
      const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
      const regex = onayTipi === 'maksimum' ? /Maksimum Fiyata Getirip Onaya Gönder/i : /^Seçilenleri\s+Onaya\s+Gönder\s*\(/i;
      const b = [...document.querySelectorAll('bl-button,button')].find((x) => regex.test(norm(x.textContent)));
      if (!b || b.disabled || b.getAttribute('disabled') != null) return false;
      const inner = b.shadowRoot?.querySelector('button');
      if (inner?.disabled) return false;
      try { (inner || b).click(); return true; } catch (_) { return false; }
    }, tip).catch(() => false);
    if (!tiklandi) await bekle(500);
  }
  if (!tiklandi) { log(`HATA: ${tip === 'maksimum' ? 'Maksimum Fiyata Getirip Onaya Gönder' : 'Seçilenleri Onaya Gönder'} butonu aktif bulunamadı.`); return false; }
  log(`>> ${tip === 'maksimum' ? 'Maksimum Fiyata Getirip Onaya Gönder' : 'Seçilenleri Onaya Gönder'} tıklandı.`);
  await bekle(1200);

  // Bazı kampanyalarda ikinci bir onay penceresi açılıyor.
  await page.evaluate(() => {
    const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
    const modal = document.querySelector('[role="dialog"],bl-modal,[class*="modal" i]');
    const b = modal ? [...modal.querySelectorAll('bl-button,button')].find((x) => /^(Onayla|Evet|Gönder|Tamam|Devam)$/i.test(norm(x.textContent))) : null;
    if (b) { const inner = b.shadowRoot?.querySelector('button'); try { (inner || b).click(); } catch (_) {} }
  }).catch(() => {});

  let tamam = false;
  for (let i = 0; i < 16; i++) {
    tamam = await page.evaluate((onayTipi) => {
      const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
      const t = document.body.innerText || '';
      if (/Onaya\s*Gönderildi|katılım talebiniz|talebiniz alınmıştır|onaya[^\n]{0,50}başarıyla|başarıyla[^\n]{0,50}onaya/i.test(t)) return true;
      if (onayTipi === 'maksimum') {
        const radio = [...document.querySelectorAll('bl-radio')].find((x) => /Seçilen Ürünler/i.test(norm(x.textContent)));
        const m = norm(radio?.textContent).match(/Seçilen Ürünler\s*\(\s*(\d+)\s*\)/i);
        return !!(m && Number(m[1]) === 0);
      }
      const b = [...document.querySelectorAll('bl-button,button')].find((x) => /^Seçilenleri\s+Onaya\s+Gönder\s*\(/i.test(norm(x.textContent)));
      const m = norm(b?.textContent).match(/\(\s*(\d+)\s*\/\s*(\d+)\s*\)/);
      return !!(m && Number(m[1]) === 0);
    }, tip).catch(() => false);
    if (tamam) break;
    await bekle(500);
  }
  if (!tamam && tip === 'maksimum') {
    log('>> Siyah buton tıklandı; Trendyol anlık başarı sinyali vermedi. Gönderim 90 saniye sonra link yeniden açılarak doğrulanacak.');
    return { ok: true, tip, dogrulandi: false };
  }
  if (!tamam) { log('HATA: Turuncu onaya gönderimin tamamlandığı doğrulanamadı; tekrar gönderilmemesi için duruluyor.'); return false; }
  log(`>> ${tip === 'maksimum' ? 'Siyah maksimum fiyat' : 'Turuncu doğrudan onay'} gönderimi doğrulandı.`);
  return { ok: true, tip, dogrulandi: true };
}

async function run(cfg, log, shouldStop) {
  const dur = () => !!shouldStop?.();
  const hedef = Number(cfg.hedefKampanyaFiyat) || 449;
  const tolerans = Math.max(0, Number(cfg.hedefKampanyaTolerans) || 0);
  const haric = (cfg.haricKelimeler || []).map((x) => String(x).toLocaleLowerCase('tr').trim()).filter(Boolean);
  const urunAdi = String(cfg.hedefUrunAdi || '').trim();
  const kategoriYolu = String(cfg.hedefKategoriYolu || '').trim();
  let kampanyalar = Array.isArray(cfg.hedefKampanyalar) ? cfg.hedefKampanyalar.filter((x) => x?.url && ['otomatik','normal','avantaj','plus','mikro'].includes(x.tur)) : [];
  const benzersiz = new Map();
  for (const k of kampanyalar) {
    const anahtar = kampanyaIdCoz(k.url) || String(k.url).trim();
    const onceki = benzersiz.get(anahtar);
    if (!onceki || (onceki.tur === 'otomatik' && k.tur !== 'otomatik')) benzersiz.set(anahtar, k);
  }
  kampanyalar = [...benzersiz.values()];
  if (!kampanyalar.length) { log('HATA: hedef kampanya bağlantısı yok.'); return; }
  log(`HEDEF KAMPANYA: ${hedef} TL ±%${tolerans} · ${kampanyalar.length} bağlantı · fiyat kutularına DOKUNULMAZ`);

  const ctx = await kaliciTarayiciBaslat(PROFILE);
  const page = ctx.pages()[0] || await ctx.newPage();
  const fiyatOku = await urunFiyatlariFactory(ctx);
  try {
    // Yeni dönem ID'leri bir kez sayfadan tanınır, hafızaya yazılır ve iş önceliğine göre sıralanır.
    const turDosyasi = hafizaYolu('kampanya-turleri.json');
    let turHafiza = {}; try { turHafiza = JSON.parse(fs.readFileSync(turDosyasi, 'utf8')); } catch (_) {}
    let turHafizaDegisti = false;
    const taninmis = [];
    for (let i = 0; i < kampanyalar.length && !dur(); i++) {
      const k = { ...kampanyalar[i], _sira: i };
      const id = kampanyaIdCoz(k.url);
      if (k.tur === 'otomatik') {
        if (id && ['normal','avantaj','plus','mikro'].includes(turHafiza[id]?.tur)) {
          k.tur = turHafiza[id].tur;
          log(`>> Kampanya ID ${id} hafızadan tanındı: ${k.tur.toUpperCase()}`);
        } else {
          const taniUrl = String(k.url).replace(/\/campaign-products(?:[?#].*)?$/i, '/add-new-products');
          await page.goto(taniUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
          await bekle(1600);
          const metin = await page.evaluate(() => (document.body.innerText || '').slice(0, 7000)).catch(() => '');
          k.tur = kampanyaTuruAlgila(metin);
          const baslik = metin.split('\n').map((x) => x.trim()).find((x) => /İndirim|Kupon|Avantaj|Plus/i.test(x)) || '';
          if (id) { turHafiza[id] = { tur: k.tur, baslik, ts: Date.now() }; turHafizaDegisti = true; }
          log(`>> Yeni kampanya ID ${id || '?'} algılandı: ${k.tur.toUpperCase()}${baslik ? ` · ${baslik}` : ''}`);
        }
      }
      taninmis.push(k);
    }
    if (turHafizaDegisti) { try { fs.writeFileSync(turDosyasi, JSON.stringify(turHafiza, null, 2), 'utf8'); } catch (_) {} }
    const oncelik = { normal: 1, avantaj: 2, plus: 3, mikro: 4 };
    kampanyalar = taninmis.sort((a, b) => (oncelik[a.tur] - oncelik[b.tur]) || (a._sira - b._sira));
    log('>> Otomatik kampanya sırası: ' + kampanyalar.map((k) => `${kampanyaIdCoz(k.url) || '?'}=${k.tur}`).join(' → '));

    for (let ki = 0; ki < kampanyalar.length && !dur(); ki++) {
      const kamp = kampanyalar[ki];
      // Kullanıcı bazen "Daha Önce Eklediklerim" URL'sini kopyalar; seçim daima ürün ekleme ekranında yapılır.
      const secimUrl = kamp.url.replace(/\/campaign-products(?:[?#].*)?$/i, '/add-new-products');
      let kural = null, ad = kamp.url, toplamTaranan = 0, toplamSecilen = 0, toplamFiyatsiz = 0, hafizadanAtlanan = 0, devamSayfasi = 1;
      let kampanyaAtlandi = false;
      let bekleyenSiyahOnay = null;
      const fiyatCache = new Map();
      // Yalnızca bu kampanya bağlantısı boyunca yaşar; sonraki kampanyada yeni Set/Map oluşur.
      const kampanyaHafiza = new Set();
      for (let parti = 1; parti <= 100 && !dur(); parti++) {
        log(`>> Kampanya açılıyor${parti > 1 ? ` · parti ${parti}` : ''}...`);
        await page.goto(secimUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForSelector('bl-pagination', { timeout: 45000 }).catch(() => {});
        await bekle(1500);

        if (!kural) {
          const baslikMetni = await page.evaluate(() => (document.body.innerText || '').slice(0, 1800)).catch(() => '');
          kural = kampanyaKuralCoz(baslikMetni, kamp.tur);
          ad = baslikMetni.split('\n').map((x) => x.trim()).find((x) => /İndirim|Kupon/i.test(x)) || kamp.url;
          log(`===== ${ki + 1}/${kampanyalar.length} ${kamp.tur.toUpperCase()} · ${ad} =====`);
          log(`Kural: ${kural.tip === 'sabit' ? `${kural.esik} TL üzerine ${kural.tutar} TL` : `%${kural.oran ?? '?'} indirim`}${kural.esik ? ` · eşik ${kural.esik}` : ''}${kural.adet > 1 ? ` · ${kural.adet} adet` : ''}`);
        }

        // Tam otomatik: kategori/filtre üç kez denenir; kullanıcıdan buton beklenmez.
        let otomatik = { ok: false, sebep: 'başlatılmadı' };
        for (let deneme = 1; deneme <= 3 && !dur(); deneme++) {
          if (deneme > 1) {
            log(`>> Otomatik filtre yeniden deneniyor (${deneme}/3)...`);
            await page.goto(secimUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
            await page.waitForSelector('bl-pagination', { timeout: 30000 }).catch(() => {});
            await bekle(1800);
          }
          otomatik = await filtreleriUygula(page, urunAdi, kategoriYolu, log);
          if (otomatik.ok) break;
          log(`>> Filtre denemesi ${deneme}/3 başarısız: ${otomatik.sebep}`);
        }
        if (!otomatik.ok) {
          log('HATA: Kategori/Filtre tam otomatik uygulanamadı. Yanlış ürün seçmemek için bu kampanya atlandı; kullanıcı beklenmiyor.');
          kampanyaAtlandi = true;
          break;
        }

        const ilkSayac = await secimSayaciOku(page);
        if (bekleyenSiyahOnay) {
          const simdiki = Number(ilkSayac.secili);
          if (!Number.isFinite(simdiki)) {
            throw new Error('Siyah buton gönderimi sonrası seçili ürün sayacı okunamadı; yeniden gönderim yapılmadan duruldu.');
          }
          if (simdiki >= bekleyenSiyahOnay.adet) {
            throw new Error(`Siyah buton gönderimi doğrulanamadı: seçili sayaç hâlâ ${simdiki}. Yeniden tıklanmadı.`);
          }
          const sonPartiydi = bekleyenSiyahOnay.sonPartiydi;
          log(`>> Siyah buton gönderimi doğrulandı: sayaç ${bekleyenSiyahOnay.adet} → ${simdiki}.`);
          bekleyenSiyahOnay = null;
          if (sonPartiydi) { log('>> Son parti doğrulandı; bu kampanya tamamlandı.'); break; }
        }
        const limit = Math.min(350, ilkSayac.limit > 0 ? ilkSayac.limit : 350);
        let partiSecilen = Math.max(0, Number(ilkSayac.secili) || 0);
        let sayfa = await kaldigiSayfayaGit(page, devamSayfasi, cfg.beklemeSayfaMs, log, dur);
        let partiTaranan = 0, partiFiyatsiz = 0, limitDoldu = partiSecilen >= limit;
        log(`>> Parti limiti: ${partiSecilen}/${limit}. Program 350'yi aşmayacak.`);

        while (!dur() && !limitDoldu) {
          await page.waitForSelector('tr.parent-element', { timeout: 20000 }).catch(() => {});
          await bekle(900);
          const parentAdet = await page.evaluate(() => document.querySelectorAll('tr.parent-element').length).catch(() => 0);
          let yeni = 0;
          for (let pi = 0; pi < parentAdet && !dur() && !limitDoldu; pi++) {
            const satirlar = await parentVaryantlariOku(page, pi).catch(() => []);
            for (const x of satirlar) {
              if (dur() || limitDoldu) break;
              const anahtar = `${x.contentId || '-'}|${x.satirKimligi || `${sayfa}:${x.parentIdx}:${x.childIdx}`}`;
              if (!x.contentId) continue;
              if (kampanyaHafiza.has(anahtar)) { hafizadanAtlanan++; continue; }
              kampanyaHafiza.add(anahtar); yeni++; partiTaranan++; toplamTaranan++;
              const b = x.baslik.toLocaleLowerCase('tr');
              if (haric.some((h) => b.includes(h)) || x.checked || !x.hasCheckbox) continue;
              let fiyatlar = fiyatCache.get(x.contentId);
              if (!fiyatlar) { fiyatlar = await fiyatOku(x.contentId); if (fiyatlar) fiyatCache.set(x.contentId, fiyatlar); }
              if (!fiyatlar) { partiFiyatsiz++; toplamFiyatsiz++; continue; }
              const karar = adayHesapla(kural, fiyatlar, hedef, tolerans);
              if (karar.uygun && partiSecilen < limit) {
                if (await checkboxSec(page, x)) {
                  partiSecilen++; toplamSecilen++;
                  log(`  ✔ ${x.contentId} normal=${fiyatlar.normal.toFixed(2)} plus=${fiyatlar.plus.toFixed(2)} → ${karar.sonuc.toFixed(2)} TL · parti ${partiSecilen}/${limit}${kural.adet > 1 ? ` (${kural.adet} adet)` : ''}`);
                  if (partiSecilen >= limit) limitDoldu = true;
                }
              }
              await bekle(Number(cfg.beklemeUrunMs) || 150);
            }
            if ((pi + 1) % 5 === 0 || pi + 1 === parentAdet || limitDoldu) log(`  İlerleme: ana ürün ${pi + 1}/${parentAdet} · seçilen ${partiSecilen}/${limit}`);
          }
          log(`Sayfa ${sayfa} | ana ürün=${parentAdet} taranan=${partiTaranan} seçilen=${partiSecilen}/${limit} hafızadan-atlanan=${hafizadanAtlanan} fiyat-okunamadı=${partiFiyatsiz}`);
          if (limitDoldu || !yeni || !(await sonraki(page))) break;
          sayfa++; await bekle(Number(cfg.beklemeSayfaMs) || 1500);
        }

        if (partiSecilen <= 0) { log('>> Bu kampanyada onaya gönderilecek uygun ürün kalmadı.'); break; }
        if (limitDoldu) devamSayfasi = sayfa;
        log(`>> Parti hazır: ${partiSecilen}/${limit}. Kampanya ekranı tanınıp uygun onay akışı uygulanacak.`);
        const gonderim = await secilenleriOnayaGonder(page, log);
        if (!gonderim || !gonderim.ok) throw new Error('Onaya gönderim güvenli biçimde tamamlanamadı.');
        if (gonderim.tip === 'maksimum' && !gonderim.dogrulandi) {
          bekleyenSiyahOnay = { adet: partiSecilen, sayfa, sonPartiydi: !limitDoldu };
        }
        log('>> Onaydan sonra 1 dakika 30 saniye bekleme başladı.');
        if (!(await kontrolluBekle(90000, dur, log))) break;
        if (bekleyenSiyahOnay) { log('>> 90 saniye doldu; siyah gönderimi doğrulamak için aynı kampanya yeniden açılıyor.'); continue; }
        if (limitDoldu) { log('>> 90 saniye doldu; aynı kampanya yeniden açılıp kategori + filtre tekrar uygulanacak.'); continue; }
        log('>> Kampanyadaki son uygun parti gönderildi.');
        break;
      }
      log(`>> Kampanya ${kampanyaAtlandi ? 'atlandı' : 'tamamlandı'}: taranan=${toplamTaranan} seçilen=${toplamSecilen} hafızadan-atlanan=${hafizadanAtlanan} fiyat-okunamadı=${toplamFiyatsiz}`);
    }
  } finally {
    await ctx.close().catch(() => {});
  }
  log('HEDEF KAMPANYA TAMAMLANDI.');
}

module.exports = { run, kampanyaKuralCoz, kampanyaTuruAlgila, adayHesapla };
