@echo off
title ForexFunView dev server
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules\.bin\vite.cmd (
  echo Installing dependencies, first run only...
  call npm install || (echo npm install failed - send the messages above to Claude. & pause & exit /b 1)
)
echo Starting ForexFunView at http://localhost:5173
start "" http://localhost:5173
call npm run dev
pause
