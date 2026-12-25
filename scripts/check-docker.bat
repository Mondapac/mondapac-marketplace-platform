@echo off
rem Called by dev-local.bat, ops-local.bat and pilot-local.bat: exit code 0 when Docker's engine answers.
rem Docker Desktop shows its window before its engine answers, so this waits a minute or more. When the
rem engine still does not answer, it prints Docker's own error: "not running" is only one of the causes.
setlocal
where docker >nul 2>nul || (echo Docker is not installed. Install Docker Desktop and start it. & exit /b 1)
set /a TRIES=0
:wait
docker info >nul 2>nul && exit /b 0
if %TRIES% equ 0 echo Docker's engine does not answer yet. Waiting a minute or more for it ...
set /a TRIES+=1
if %TRIES% geq 12 goto :noanswer
ping -n 6 127.0.0.1 >nul
goto :wait

:noanswer
echo.
echo What Docker says now:
docker info --format "{{.ServerVersion}}" && exit /b 0
echo Docker's engine does not answer.
echo Docker context in use:
docker context show
if defined DOCKER_HOST echo DOCKER_HOST is set to %DOCKER_HOST%
echo.
echo Docker Desktop not open: start it and wait until it says "Engine running".
echo Open, but this still appears: look for a question in its window, then use Restart in its menu.
echo Then run this file again.
exit /b 1
