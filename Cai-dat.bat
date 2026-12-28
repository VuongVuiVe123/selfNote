@echo off
setlocal
title Cai dat SelfNote
set "SN=%~dp0"
if not exist "%SN%server.js" goto nozip
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "const v=process.versions.node.split('.');process.exit(v[0]*100+v[1]*1>=2213?0:1)"
if errorlevel 1 goto oldnode
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut($d+'\SelfNote.lnk'); $s.TargetPath=$env:SN+'start.bat'; $s.WorkingDirectory=$env:SN; $s.IconLocation=$env:SN+'selfnote.ico'; $s.WindowStyle=7; $s.Save()"
if errorlevel 1 (echo Chua tao duoc bieu tuong. Ban van mo duoc bang file start.bat) else (echo Da tao bieu tuong SelfNote tren man hinh Desktop.)
echo Dang mo SelfNote...
start "SelfNote" /min /d "%SN%." cmd /c start.bat
timeout /t 4 >nul
exit /b 0
:nozip
echo Ban dang mo truc tiep trong file zip.
echo Hay chuot phai vao SelfNote.zip, chon Extract All, roi mo lai file nay trong thu muc vua giai nen.
pause
exit /b 1
:nonode
echo May chua co Node.js. Dang mo trang tai, chon ban LTS, cai xong thi chay lai file nay.
start "" https://nodejs.org/en/download
pause
exit /b 1
:oldnode
echo Node.js tren may da cu, can ban 22.13 tro len. Dang mo trang tai, cai xong thi chay lai file nay.
start "" https://nodejs.org/en/download
pause
exit /b 1
