/**
 * ORTAK: urun-secme penceresi mantigi.
 * Iki tablo tipini destekler:
 *  - KUPON  : tbody tr + input[checkbox] + .pagination (g-button-group)
 *  - INDIRIM: bl-table-row[selection-key] + shadow bl-checkbox + bl-pagination
 */
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

async function sayfaBoyutu20(page, log) {
  try {
    const ok = await page.evaluate(() => {
      const sels = [...document.querySelectorAll('select')].filter((s) => /Adet/i.test(s.textContent || ''));
      for (const sel of sels) { const opt = [...sel.options].find((o) => /20/.test(o.textContent || '')); if (opt) { sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true })); sel.dispatchEvent(new Event('input', { bubbles: true })); return 'native20'; } }
      return false;
    });
    if (log && ok) log('Sayfa boyutu 20 (native).');
    await bekle(1500);
  } catch (e) {}
}

async function kategoriSec(page, ad, log) {
  if (!ad) { if (log) log('Kategori adi bos — secilmedi.'); return false; }
  try {
    const acildi = await page.evaluate(() => {
      const cont = [...document.querySelectorAll('.select-input-container')].find((c) => /Kategori/i.test(c.getAttribute('label') || '') || /Kategorilerim/i.test((c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20)));
      if (!cont) return false;
      const op = cont.querySelector('.multiple-input') || cont.querySelector('.input-container') || cont;
      op.click(); return true;
    });
    if (!acildi) { if (log) log('Kategori kutusu (Kategorilerim) bulunamadi.'); return false; }
    await bekle(1700);
    const sec = await page.evaluate((ad) => {
      const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const hedef = ad.toLocaleLowerCase('tr');
      const el = [...document.querySelectorAll('li span, li label, li div')].find((e) => clean(e.textContent).toLocaleLowerCase('tr') === hedef && e.offsetParent !== null);
      if (!el) return false;
      const par = el.closest('label') || el.closest('li');
      const cb = par ? par.querySelector('input[type=checkbox]') : null;
      if (cb) { if (!cb.checked) cb.click(); return true; }
      el.click(); return true;
    }, ad);
    await bekle(800);
    await page.evaluate(() => { const cont = [...document.querySelectorAll('.select-input-container')].find((c) => /Kategori/i.test(c.getAttribute('label') || '')); const op = cont && (cont.querySelector('.multiple-input') || cont); if (op) op.click(); });
    await bekle(2500);
    if (log) log(sec ? ('Kategori secildi: ' + ad) : ('Kategori bulunamadi: ' + ad + ' — panelde adi tam yaz.'));
    return sec;
  } catch (e) { if (log) log('Kategori secilemedi: ' + (e.message || e)); return false; }
}

async function kategoriKapisi(page, log, dur, mesaj) {
  log('@@SES_KATEGORI@@');
  log('>> ' + (mesaj || 'Kategoriyi ELLE filtrele') + '. Hazir olunca sayfadaki yesil butona bas.');
  try {
    await page.evaluate(() => {
      window.__katHazir = false;
      if (document.getElementById('__katGateBtn')) return;
      const b = document.createElement('button'); b.id = '__katGateBtn';
      b.textContent = '✅ Kategoriyi filtreledim — DEVAM';
      b.style.cssText = 'position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:24px;padding:16px 26px;font-size:17px;font-weight:800;background:#16a34a;color:#fff;border:none;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.4);cursor:pointer';
      b.onclick = () => { window.__katHazir = true; b.remove(); };
      document.body.appendChild(b);
    });
  } catch (e) {}
  for (let i = 0; i < 1200 && !dur(); i++) { let h = false; try { h = await page.evaluate(() => !!window.__katHazir); } catch (e) {} if (h) break; await bekle(1000); }
}

async function tileSec(page, value, headingRe) {
  return page.evaluate(({ val, hre }) => {
    const clean = (s) => (s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
    const match = (t) => new RegExp('^' + val + '\\s*(₺|TL|tl)?$').test(t);
    let scope = document;
    if (hre) { const bas = [...document.querySelectorAll('*')].find((e) => new RegExp(hre, 'i').test(e.textContent || '') && (e.textContent || '').length < 45); if (bas) { let k = bas.parentElement; for (let d = 0; d < 5 && k; d++) { if ([...k.querySelectorAll('button,div,span,label,li')].some((e) => match(clean(e.textContent)) && e.offsetParent !== null)) { scope = k; break; } k = k.parentElement; } } }
    const el = [...scope.querySelectorAll('button,div,span,label,li')].filter((e) => match(clean(e.textContent)) && e.offsetParent !== null).sort((a, b) => a.textContent.length - b.textContent.length)[0];
    if (el) { (el.closest('button') || el).click(); return true; }
    return false;
  }, { val: value, hre: headingRe ? (headingRe.source || headingRe) : null });
}

function musteriFiyatiFactory(ctx, tercih) {
  const plusOnce = (tercih || 'plus') === 'plus';
  let detay = null;
  return async function (contentId) {
    try {
      if (!detay) detay = await ctx.newPage();
      if (!/www\.trendyol\.com/.test(detay.url() || '')) { await detay.goto('https://www.trendyol.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}); }
      const r = await detay.evaluate(async ({ id, plusOnce }) => {
        try {
          const res = await fetch('https://www.trendyol.com/x/x-p-' + id, { credentials: 'include' });
          if (!res.ok) return null;
          const html = await res.text();
          if (!html.includes(String(id))) return null; // yanlis/fallback sayfa (throttle) -> reddet
          const grab = (re) => { const m = html.match(re); return m ? m[1] : null; };
          const plus = () => grab(/"tyPlusCouponApplicablePrice"\s*:\s*\{[^}]*?"value"\s*:\s*([\d.]+)/);
          const normal = () => grab(/"couponApplicablePrice"\s*:\s*\{[^}]*?"value"\s*:\s*([\d.]+)/) || grab(/"discountedPrice"\s*:\s*\{[^}]*?"value"\s*:\s*([\d.]+)/) || grab(/"sellingPrice"\s*:\s*\{[^}]*?"value"\s*:\s*([\d.]+)/);
          return plusOnce ? (plus() || normal()) : (normal() || plus());
        } catch (e) { return null; }
      }, { id: contentId, plusOnce });
      return r ? parseFloat(r) : null;
    } catch (e) { return null; }
  };
}

async function aktifSayfa(page) {
  return page.evaluate(() => {
    const blp = document.querySelector('bl-pagination');
    if (blp && blp.getAttribute('current-page')) return parseInt(blp.getAttribute('current-page'));
    const pags = [...document.querySelectorAll('.pagination, [class*="pagination"]')].filter((p) => p.offsetParent !== null && [...p.querySelectorAll('button')].some((b) => /^\d+$/.test((b.textContent || '').trim())));
    const kap = pags[pags.length - 1]; if (!kap) return null;
    const act = [...kap.querySelectorAll('button')].find((b) => /-secondary|active|selected|current/i.test(b.className || '') && /^\d+$/.test((b.textContent || '').trim()));
    return act ? parseInt(act.textContent.trim()) : null;
  }).catch(() => null);
}

async function sonrakiTikla(page) {
  return page.evaluate(() => {
    // bl-pagination (indirim)
    const blp = document.querySelector('bl-pagination');
    if (blp && blp.shadowRoot) {
      const nx = [...blp.shadowRoot.querySelectorAll('bl-button,button')].find((b) => /arrow_right/i.test((b.getAttribute && b.getAttribute('icon')) || '') || /\bnext\b/i.test(b.className || ''));
      if (nx) { const dis = nx.disabled || nx.hasAttribute('disabled') || /disabled/i.test(nx.className || ''); if (dis) return 'sonsayfa'; (nx.shadowRoot ? nx.shadowRoot.querySelector('button') || nx : nx).click(); return 'ok'; }
    }
    // .pagination g-button-group (kupon)
    const pags = [...document.querySelectorAll('.pagination, [class*="pagination"]')].filter((p) => p.offsetParent !== null && [...p.querySelectorAll('button')].some((b) => /^\d+$/.test((b.textContent || '').trim())));
    const kap = pags[pags.length - 1];
    if (!kap) return 'yok';
    const btns = [...kap.querySelectorAll('button')];
    if (btns.length < 3) return 'yok';
    let lastNum = -1;
    btns.forEach((b, i) => { if (/^\d+$/.test((b.textContent || '').trim())) lastNum = i; });
    let next = (lastNum >= 0 && btns[lastNum + 1]) ? btns[lastNum + 1] : btns[btns.length - 2];
    if (!next) return 'yok';
    if (next.disabled || /disabled|-disabled/i.test(next.className || '') || next.getAttribute('aria-disabled') === 'true') return 'sonsayfa';
    next.click(); return 'ok';
  }).catch(() => 'yok');
}

async function urunleriIsaretle(page, o) {
  const { altSinir, kelimeVar, kelimeYok, musteriFiyati, log, dur, kayitliCidler } = o;
  const kayitliMod = !!(kayitliCidler && kayitliCidler.size);
  const gorulen = new Set(); const secilen = new Set(); let sayfa = 0, secSayi = 0;

  const tip = await page.evaluate(() => {
    const bl = [...document.querySelectorAll('bl-table-row[selection-key]')].filter((r) => (r.getAttribute('selection-key') || '').length > 3);
    if (bl.length) return 'bl';
    if ([...document.querySelectorAll('tbody tr')].some((t) => t.querySelector('a[href*="-p-"]'))) return 'tr';
    return 'bos';
  });
  log('Tablo tipi: ' + tip + (kayitliMod ? ' | KAYITLI LISTE modu (' + kayitliCidler.size + ' urun)' : ''));

  while (!dur()) {
    sayfa++;
    await bekle(1300);
    const satirlar = await page.evaluate(() => {
      const clean = (s) => (s || '').toString().replace(/\s+/g, ' ').trim();
      const bl = [...document.querySelectorAll('bl-table-row[selection-key]')].filter((r) => (r.getAttribute('selection-key') || '').length > 3);
      if (bl.length) return bl.map((r) => { const a = r.querySelector('a[href*="-p-"]'); return { cid: r.getAttribute('selection-key'), baslik: clean((a && a.textContent) || r.textContent).slice(0, 90) }; });
      const trs = [...document.querySelectorAll('tbody tr')].filter((t) => t.querySelector('a[href*="-p-"]'));
      return trs.map((t) => { const a = t.querySelector('a[href*="-p-"]'); const m = ((a && a.href) || '').match(/-p-(\d+)/); return { cid: m ? m[1] : null, baslik: clean((a && a.textContent) || t.textContent).slice(0, 90) }; });
    }).catch(() => []);

    if (!satirlar.length) { log('Sayfa ' + sayfa + ': urun satiri okunamadi. Bitti.'); break; }
    const ilkCid = satirlar[0].cid;

    for (const s of satirlar) {
      if (dur()) break;
      if (!s.cid || gorulen.has(s.cid)) continue;
      gorulen.add(s.cid);
      let musteri = null;
      if (kayitliMod) {
        if (!kayitliCidler.has(String(s.cid))) continue;
      } else {
        const b = s.baslik.toLocaleLowerCase('tr');
        const varMi = kelimeVar.length === 0 || kelimeVar.every((k) => b.includes(k));
        const yokMu = !kelimeYok.some((k) => b.includes(k));
        if (!varMi || !yokMu) continue;
        musteri = await musteriFiyati(s.cid);
        if (musteri == null) { log('  ? fiyat okunamadi: ' + s.baslik.slice(0, 40)); continue; }
        if (musteri + 0.001 < altSinir) continue;
      }
      const ok = await page.evaluate((cid) => {
        // bl-table
        const row = document.querySelector('bl-table-row[selection-key="' + cid + '"]');
        if (row) {
          let blcb = null;
          for (const c of row.querySelectorAll('bl-table-cell')) { if (c.shadowRoot && c.shadowRoot.querySelector('bl-checkbox')) { blcb = c.shadowRoot.querySelector('bl-checkbox'); break; } }
          if (blcb) { const inp = blcb.shadowRoot && blcb.shadowRoot.querySelector('input'); if (inp) { if (!inp.checked) inp.click(); return inp.checked; } blcb.click(); return true; }
        }
        // tbody
        const t = [...document.querySelectorAll('tbody tr')].find((x) => { const a = x.querySelector('a[href*="-p-"]'); return a && a.href.includes('-p-' + cid); });
        if (t) { const c = t.querySelector('input[type=checkbox]'); if (c) { if (!c.checked) c.click(); return c.checked; } }
        return false;
      }, s.cid);
      if (ok && !secilen.has(s.cid)) { secilen.add(s.cid); secSayi++; log('  ✔ ' + (musteri != null ? musteri + ' ₺  ' : '') + s.baslik.slice(0, 46)); }
    }
    const akt = await aktifSayfa(page);
    log('Sayfa ' + sayfa + (akt ? ' (panel:' + akt + ')' : '') + ' | taranan: ' + gorulen.size + ' | SECILEN: ' + secSayi);

    const onceki = akt;
    const durum = await sonrakiTikla(page);
    if (durum !== 'ok') { log('Son sayfa (' + durum + '). Secim tamam.'); break; }

    let ilerledi = false;
    for (let bek = 0; bek < 14 && !ilerledi; bek++) {
      await bekle(700);
      const yeniAkt = await aktifSayfa(page);
      if (onceki && yeniAkt && yeniAkt > onceki) { ilerledi = true; break; }
      const yeniIlk = await page.evaluate(() => {
        const r = [...document.querySelectorAll('bl-table-row[selection-key]')].filter((x) => (x.getAttribute('selection-key') || '').length > 3)[0];
        if (r) return r.getAttribute('selection-key');
        const a = document.querySelector('tbody tr a[href*="-p-"]'); const m = ((a && a.href) || '').match(/-p-(\d+)/); return m ? m[1] : null;
      }).catch(() => null);
      if (yeniIlk && ilkCid && yeniIlk !== ilkCid) { ilerledi = true; break; }
    }
    if (!ilerledi) { log('Sayfa ilerlemedi (10sn). Bitti sayiliyor.'); break; }
  }
  return [...secilen];
}

module.exports = { sayfaBoyutu20, kategoriSec, kategoriKapisi, tileSec, musteriFiyatiFactory, urunleriIsaretle, bekle };
