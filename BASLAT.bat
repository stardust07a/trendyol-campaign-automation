@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "%~dp0veriler\loglar" mkdir "%~dp0veriler\loglar"
echo ===== Trendyol Kampanya Secici =====
echo.
where node >nul 2>nul
if errorlevel 1 ( echo HATA: Node.js bulunamadi. https://nodejs.org & echo. & pause & exit /b )

if not exist node_modules (
  echo Paketler kuruluyor, bekleyin...
  call npm install > "%~dp0veriler\loglar\son-log.txt" 2>&1
)

echo Panel aciliyor: http://localhost:5173
echo Bu pencere boyle kalsin. Sorun olursa veriler\loglar\son-log.txt dosyasini bana gonder.
echo.
node server.js >> "%~dp0veriler\loglar\son-log.txt" 2>&1

echo.
echo === Program durdu. Ayrintilar: veriler\loglar\son-log.txt ===
pause
