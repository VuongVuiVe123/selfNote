@echo off
title SelfNote
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node server.js
if errorlevel 1 pause
exit /b
:nonode
echo May chua co Node.js. Chay file Cai-dat.bat truoc.
pause
