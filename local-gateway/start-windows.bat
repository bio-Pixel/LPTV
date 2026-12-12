@echo off
cd /d "%~dp0"
if not exist ".env" (
  echo [ERROR] Please copy .env.example to .env and set LOCAL_LIBRETV_PASSWORD first.
  pause
  exit /b 1
)
echo Starting Pan Home Gateway on http://192.168.10.70:8081 ...
node local-gateway.js
pause
