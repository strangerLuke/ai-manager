@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Установите Node.js LTS с сайта https://nodejs.org и запустите файл снова.
  pause
  exit /b
)
start "" cmd /c "timeout /t 2 >nul & start http://localhost:8080"
node server\server.js
pause
