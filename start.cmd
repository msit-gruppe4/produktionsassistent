@echo off
rem Startet den KI-Produktionsassistenten und öffnet ihn im Browser.
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo Installiere Abhaengigkeiten ...
  call npm install --no-fund --no-audit
)
start "" http://localhost:3080
node --disable-warning=ExperimentalWarning src\server.js
pause
