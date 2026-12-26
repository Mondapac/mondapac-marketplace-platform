@echo off
rem Opens the documentation site on this computer: http://localhost:3005
rem Run from anywhere: double-click this file or run scripts\docs-local.bat.
rem Needs: Node.js 24.20+ and pnpm 10 (npm i -g pnpm@10). No Docker, no database.
rem Optional argument "public": the edition for sellers and buyers, without the team's pages.
rem It builds the site again each time, so it shows the documentation of the code in this folder.
setlocal
cd /d "%~dp0.."
set "EDITION=team"
if /i "%~1"=="public" set "EDITION=public"

where node >nul 2>nul || (echo Node.js is not installed. Install Node 24.20 or newer from https://nodejs.org & goto :fail)
where pnpm >nul 2>nul || (echo pnpm is not installed. Run: npm i -g pnpm@10 & goto :fail)

echo [1/3] Checking packages
call pnpm install --frozen-lockfile || goto :fail
echo [2/3] Building the documentation (the first time takes a few minutes)
call pnpm --filter "@mondapac/docs..." build || goto :fail
echo [3/3] Starting the site
rem Opens the browser a few seconds later, when the site answers.
start "" /b cmd /c "timeout /t 4 /nobreak >nul & start http://localhost:3005"
echo To stop: close this window.
call pnpm --filter @mondapac/docs start %EDITION% || goto :fail
endlocal
exit /b 0

:fail
echo.
echo The documentation site did not start. The lines above say why.
pause
endlocal
exit /b 1
