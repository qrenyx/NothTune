@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js from https://nodejs.org and run this file again. & pause & exit /b)
call npm install
call npm run dist:win
echo.
echo Done. Installer and portable .exe are in the "dist" folder.
pause
