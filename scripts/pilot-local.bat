@echo off
rem The first launch's database on this computer: one admin, one seller (AFG hypermarket) with 50 products,
rem the approved category tree, the default attributes and feature sets, the company details.
rem Runbook: scripts\ops-data\PILOT.md.
rem
rem   scripts\pilot-local.bat           start everything on the pilot's data (nothing added, nothing deleted);
rem                                     also after a git pull: closes the old windows, migrates, builds
rem   scripts\pilot-local.bat build     save a copy of the current data, DELETE all of it and build the pilot's
rem                                     (asks for the admin's email and for a typed confirmation first)
rem   scripts\pilot-local.bat continue  go on with a build whose loader window was closed or failed
rem   scripts\pilot-local.bat undo      save a copy of the pilot's data and bring back what the build replaced
rem
rem Needs what scripts\dev-local.bat needs.
setlocal
rem Run from one of this environment's own windows, the script would close itself in :closewindows.
title Pilot start
cd /d "%~dp0.."
set "MODE=%~1"
if "%MODE%"=="" set "MODE=start"
if /i not "%MODE%"=="start" if /i not "%MODE%"=="build" if /i not "%MODE%"=="continue" if /i not "%MODE%"=="undo" (
  echo Usage: scripts\pilot-local.bat [start^|build^|continue^|undo]
  goto :fail
)
where node >nul 2>nul || (echo Node.js is not installed. & goto :fail)
where docker >nul 2>nul || (echo Docker is not installed. & goto :fail)
docker info >nul 2>nul || (echo Docker is not running. Start Docker Desktop and run this again. & goto :fail)
if not exist ".env" (
  echo Creating .env from .env.example
  copy /y ".env.example" ".env" >nul
)
docker compose up -d --wait postgres redis mailpit || goto :fail

if /i "%MODE%"=="build" goto :build
if /i "%MODE%"=="undo" goto :undo
node scripts\ops-data\ops.mjs check --pilot || goto :fail
set "OPS_LOADER_ARGS=skip"
if /i "%MODE%"=="continue" call :askemail
if /i "%MODE%"=="continue" set "OPS_LOADER_ARGS=--profile pilot"
rem Windows of an earlier start may still be open: a second API or worker beside them could not start.
call :closewindows
goto :run

:build
echo.
echo This DELETES every account, seller, product, buyer and order in the database on this computer and
echo builds the first launch's data. A copy of the current data is saved in .local\pilot-backups first.
echo.
call :askemail
node scripts\ops-data\ops.mjs check --before-pilot || goto :fail
echo.
set "ANSWER="
set /p "ANSWER=Type DELETE to go on: "
if not "%ANSWER%"=="DELETE" goto :nothing
call :closewindows
node scripts\ops-data\ops.mjs wipe --pilot --confirmed || goto :fail
set "OPS_LOADER_ARGS=--profile pilot"
goto :run

:undo
echo.
echo This replaces the pilot's data with the data the build replaced. A copy of the pilot's data is saved first.
set "ANSWER="
set /p "ANSWER=Type UNDO to go on: "
if not "%ANSWER%"=="UNDO" goto :nothing
call :closewindows
node scripts\ops-data\ops.mjs undo-pilot --confirmed || goto :fail
echo Done. Start it the way you did before (for the operational test data: scripts\ops-local.bat update).
pause
endlocal
exit /b 0

:run
call "%~dp0dev-local.bat" pilot || goto :fail
endlocal
exit /b 0

:askemail
set "PILOT_ADMIN_EMAIL="
set /p "PILOT_ADMIN_EMAIL=Email of the one admin account: "
exit /b 0

:closewindows
echo Closing the windows of a running environment
rem "MondaPac " with a space: the titles this environment's windows have, nothing else.
rem A browser showing a MondaPac page can have such a title too: never close a browser.
taskkill /f /t /fi "WINDOWTITLE eq MondaPac *" /fi "IMAGENAME ne chrome.exe" /fi "IMAGENAME ne msedge.exe" /fi "IMAGENAME ne firefox.exe" /fi "IMAGENAME ne brave.exe" /fi "IMAGENAME ne opera.exe" >nul 2>nul
rem Give Windows a moment to free the ports.
ping -n 4 127.0.0.1 >nul
exit /b 0

:nothing
echo Nothing changed.
pause
endlocal
exit /b 1

:fail
echo.
echo Something failed above. The steps are in scripts\ops-data\PILOT.md.
pause
endlocal
exit /b 1
