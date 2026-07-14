/**
 * Panel sunucusu. localhost:5173'te kontrol paneli açar.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { hafiza: hafizaYolu } = require('./klasorler');
const { exec } = require('child_process');
const { run } = require('./otomasyon');
const { run: rateCardRun } = require('./rateCard');
const { run: kuponRun } = require('./kupon');
const { run: kuponOlusturRun } = require('./kuponOlustur');
const { run: indirimOlusturRun } = require('./indirimOlustur');
const { run: hedefKampanyaRun } = require('./hedefKampanya');

const PORT = 5173;
const CFG = path.join(__dirname, 'config.json');
const KALIPLAR = path.join(__dirname, 'kaliplar.json');

let clients = [];
let calisiyor = false;
let durdurFlag = false;

function broadcast(line) {
  console.log(line);
  const data = `data: ${JSON.stringify({ line })}\n\n`;
  clients.forEach((res) => { try { res.write(data); } catch (e) {} });
}
function send(res, code, type, body) { res.writeHead(code, { 'Content-Type': type }); res.end(body); }
function bodyOku(req, cb) { let body = ''; req.on('data', (d) => { body += d; if (body.length > 1000000) req.destroy(); }); req.on('end', () => cb(body)); }
function kaliplariOku() { try { const x = JSON.parse(fs.readFileSync(KALIPLAR, 'utf8')); return Array.isArray(x) ? x : []; } catch (_) { return []; } }
function kaliplariYaz(x) { fs.writeFileSync(KALIPLAR, JSON.stringify(x, null, 2), 'utf8'); }

const server = http.createServer((req, res) => {
  const u = req.url.split('?')[0];

  if (req.method === 'GET' && (u === '/' || u === '/index.html')) {
    fs.readFile(path.join(__dirname, 'panel.html'), (e, buf) =>
      e ? send(res, 500, 'text/plain', 'panel.html bulunamadi') : send(res, 200, 'text/html; charset=utf-8', buf));
    return;
  }
  if (req.method === 'GET' && u === '/ayarlar') {
    fs.readFile(CFG, (e, buf) => send(res, 200, 'application/json; charset=utf-8', e ? '{}' : buf));
    return;
  }
  if (req.method === 'GET' && u === '/kaliplar') {
    send(res, 200, 'application/json; charset=utf-8', JSON.stringify(kaliplariOku()));
    return;
  }
  if (req.method === 'POST' && u === '/kaliplar') {
    bodyOku(req, (body) => {
      let k; try { k = JSON.parse(body || '{}'); } catch (_) { send(res, 400, 'application/json', '{"hata":"gecersiz json"}'); return; }
      if (!k || !String(k.ad || '').trim()) { send(res, 400, 'application/json', '{"hata":"ad gerekli"}'); return; }
      k.id = String(k.id || ('kalip-' + Date.now())).replace(/[^a-zA-Z0-9_-]/g, '-');
      k.ad = String(k.ad).trim().slice(0, 80);
      const liste = kaliplariOku(); const i = liste.findIndex((x) => x.id === k.id);
      if (i >= 0) liste[i] = k; else liste.push(k);
      try { kaliplariYaz(liste); send(res, 200, 'application/json; charset=utf-8', JSON.stringify(k)); }
      catch (e) { send(res, 500, 'application/json', JSON.stringify({ hata: e.message })); }
    });
    return;
  }
  if (req.method === 'DELETE' && u === '/kaliplar') {
    const id = new URL(req.url, 'http://localhost').searchParams.get('id') || '';
    const liste = kaliplariOku().filter((x) => x.id !== id);
    try { kaliplariYaz(liste); send(res, 200, 'application/json', '{"ok":true}'); }
    catch (e) { send(res, 500, 'application/json', JSON.stringify({ hata: e.message })); }
    return;
  }
  if (req.method === 'GET' && u === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
    res.write('retry: 3000\n\n');
    clients.push(res);
    req.on('close', () => { clients = clients.filter((c) => c !== res); });
    return;
  }
  if (req.method === 'POST' && u === '/baslat') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      if (calisiyor) { send(res, 409, 'application/json', '{"hata":"zaten calisiyor"}'); return; }
      let gelen = {}; try { gelen = JSON.parse(body || '{}'); } catch (e) {}
      let mevcut = {}; try { mevcut = JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch (e) {}
      const yeni = Object.assign(mevcut, gelen);
      try { fs.writeFileSync(CFG, JSON.stringify(yeni, null, 2)); } catch (e) {}
      send(res, 200, 'application/json', '{"ok":true}');

      calisiyor = true; durdurFlag = false;
      broadcast('--- Başlatılıyor ---');
      try {
        if (yeni.mod === 'hedefKampanya') await hedefKampanyaRun(yeni, broadcast, () => durdurFlag);
        else if (yeni.mod === 'komisyon') await rateCardRun(yeni, broadcast, () => durdurFlag);
        else if (yeni.mod === 'kupon') await kuponRun(yeni, broadcast, () => durdurFlag);
        else if (yeni.mod === 'kuponOlustur') await kuponOlusturRun(yeni, broadcast, () => durdurFlag);
        else if (yeni.mod === 'indirimOlustur') await indirimOlusturRun(yeni, broadcast, () => durdurFlag);
        else await run(yeni, broadcast, () => durdurFlag);
      }
      catch (e) { broadcast('HATA: ' + (e.message || e)); }
      calisiyor = false;
      broadcast('@@BITTI@@');
    });
    return;
  }
  if (req.method === 'POST' && u === '/durdur') {
    durdurFlag = true;
    send(res, 200, 'application/json', '{"ok":true}');
    broadcast('>> Durdurma istendi — mevcut ürün bitince duracak.');
    return;
  }
  if (req.method === 'POST' && u === '/cache-temizle') {
    try { fs.unlinkSync(hafizaYolu('cache.json')); } catch (e) {}
    send(res, 200, 'application/json', '{"ok":true}');
    broadcast('>> Hafıza (cache) temizlendi.');
    return;
  }
  send(res, 404, 'text/plain', 'yok');
});

const url = 'http://localhost:' + PORT;
function tarayiciAc() {
  const cmd = process.platform === 'win32' ? 'start "" "' + url + '"'
    : process.platform === 'darwin' ? 'open "' + url + '"' : 'xdg-open "' + url + '"';
  exec(cmd);
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log('\nPanel ZATEN calisiyor: ' + url + '\nTarayicidan o adrese git.\n');
    tarayiciAc();
    setTimeout(() => process.exit(0), 1500);
  } else {
    console.log('\nSunucu hatasi: ' + (e && e.message ? e.message : e) + '\n');
  }
});

server.listen(PORT, () => {
  console.log('\nPanel hazir: ' + url + '\n(Bu pencereyi acik birak. Kapatmak icin Ctrl+C.)\n');
  tarayiciAc();
});
