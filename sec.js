/**
 * Komut satırı sürümü (panelsiz). config.json'daki ayarlarla çalışır.
 * Panel için BASLAT.bat'ı kullan (server.js).
 */
const cfg = require('./config.json');
const { run } = require('./otomasyon');

run(cfg, (line) => console.log(line)).then(() => {
  console.log('\n(Tarayıcı açık bırakıldı. Kontrol edip kapatabilirsin.)');
});
