@echo off
rem The local operational test environment: the whole marketplace (admin, sellers, products, buyers,
rem orders paid in Stripe test mode, content) built through the API into an empty database, so the
rem admin panel, the seller panel and the buyer site can be tested like the real system.
rem Design: operational test data, option A, phase 3. Data: scripts\ops-data\README.md.
rem
rem   scripts\ops-local.bat          start everything and top up the data (first run builds all of it, minutes)
rem   scripts\ops-local.bat reset    empty the database, build everything again, then save a backup
rem   scripts\ops-local.bat fast     bring the saved backup back (seconds) and start; needs a reset done before
rem   scripts\ops-local.bat update   after a git pull: close the old windows, install packages only if pnpm-lock.yaml changed,
rem                                 run the migrations, refresh .local\markets, start every service on the data you have (nothing deleted)
rem   scripts\ops-local.bat refresh  add today's activity to the running environment, deleting nothing (a minute):
rem                                 shelves filled, special prices renewed, a batch of today's orders (--orders N, default 6)
rem
rem scripts\demo-local.bat is the older, smaller demo and stays as it is. The two share one database: if it
rem holds the demo's data, run "reset" first (it asks before replacing it).
rem Needs what scripts\dev-local.bat needs. Orders need a Stripe test key in .env (README.md); without one
rem the orders are left out and everything else is built.
setlocal
cd /d "%~dp0.."
set "MODE=%~1"
if "%MODE%"=="" set "MODE=start"
if /i not "%MODE%"=="start" if /i not "%MODE%"=="reset" if /i not "%MODE%"=="fast" if /i not "%MODE%"=="refresh" if /i not "%MODE%"=="update" (
  echo Usage: scripts\ops-local.bat [start^|update^|reset^|fast^|refresh [--orders N]]
  goto :fail
)
where node >nul 2>nul || (echo Node.js is not installed. & goto :fail)
where docker >nul 2>nul || (echo Docker is not installed. & goto :fail)
docker info >nul 2>nul || (echo Docker is not running. Start Docker Desktop and run this again. & goto :fail)
if not exist ".env" (
  echo Creating .env from .env.example
  copy /y ".env.example" ".env" >nul
)

set "NO_STRIPE=0"
findstr /r /b /c:"STRIPE_SECRET_KEY=[sr]k_test_" ".env" >nul 2>nul || set "NO_STRIPE=1"
set "ONLY="
if "%NO_STRIPE%"=="1" (
  echo No Stripe test key in .env: the orders are left out. See scripts\ops-data\README.md.
  set "ONLY= --only admin,catalog,sellers,products,content"
)

if /i "%MODE%"=="refresh" (
  rem Needs the environment running (API, worker, Mailpit): the refresh only talks to it, and a reset or restore in progress holds the lock.
  docker compose up -d --wait postgres redis mailpit || goto :fail
  node scripts\ops-data\ops.mjs check || goto :checkfailed
  node scripts\ops-data\refresh.mjs %2 %3 %4 %5 || goto :fail
  endlocal
  exit /b 0
)
if /i "%MODE%"=="update" (
  rem The daily way after a git pull: restart on the data already there. No loader, no wipe, no restore.
  docker compose up -d --wait postgres redis mailpit || goto :fail
  node scripts\ops-data\ops.mjs check || goto :checkfailed
  call :closewindows
  set "OPS_LOADER_ARGS=skip"
  goto :run
)
if /i "%MODE%"=="start" (
  docker compose up -d --wait postgres redis mailpit || goto :fail
  node scripts\ops-data\ops.mjs check || goto :checkfailed
  set "OPS_LOADER_ARGS=%ONLY%"
  if not exist ".local\ops-data\backup\meta.json" set "OPS_LOADER_ARGS=--backup%ONLY%"
  goto :run
)

rem reset and fast replace the database. Check first (guards, other data, a matching backup); close the windows of a
rem running environment (they hold connections) only when nothing refuses and, for other data, you typed YES.
docker compose up -d --wait postgres redis mailpit || goto :fail
set "REPLACE="
if /i "%MODE%"=="fast" (
  node scripts\ops-data\ops.mjs check --fast || goto :checkfailed
  call :closewindows
  node scripts\ops-data\ops.mjs restore || goto :fail
  set "OPS_LOADER_ARGS=skip"
  goto :run
)
node scripts\ops-data\ops.mjs check
if %errorlevel% equ 0 goto :confirmed
if %errorlevel% neq 3 goto :fail
echo.
echo The database holds other data. A reset replaces ALL of it with the operational test data.
set "ANSWER="
set /p "ANSWER=Type YES to replace it: "
if not "%ANSWER%"=="YES" goto :nothing
set "REPLACE=--replace-unmarked"
:confirmed
call :closewindows
node scripts\ops-data\ops.mjs wipe %REPLACE% || goto :fail
set "OPS_LOADER_ARGS=--within-reset --backup%ONLY%"
goto :run

:nothing
echo Nothing changed.
endlocal
exit /b 1

:run
call "%~dp0dev-local.bat" ops || goto :fail
endlocal
exit /b 0

:closewindows
echo Closing the windows of a running environment
rem "MondaPac " with a space: the titles this environment's windows have, nothing else.
rem A browser showing a MondaPac page can have such a title too: never close a browser.
taskkill /f /t /fi "WINDOWTITLE eq MondaPac *" /fi "IMAGENAME ne chrome.exe" /fi "IMAGENAME ne msedge.exe" /fi "IMAGENAME ne firefox.exe" /fi "IMAGENAME ne brave.exe" /fi "IMAGENAME ne opera.exe" >nul 2>nul
rem Give Windows a moment to free the ports.
ping -n 4 127.0.0.1 >nul
exit /b 0

:checkfailed
rem Exit code 3: the database holds other data and nothing was changed; ops.mjs said what to do, and the
rem unlock advice below is for a reset that failed half way, so it is not shown.
if %errorlevel% neq 3 goto :fail
echo.
pause
endlocal
exit /b 1

:fail
echo.
echo Something failed above. Fix it and run this file again. If it says a reset has not finished (or a reset failed half way), run:
echo   node scripts\ops-data\ops.mjs unlock
echo and then scripts\ops-local.bat reset
pause
endlocal
exit /b 1
