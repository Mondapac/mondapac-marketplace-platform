@echo off
rem Starts MondaPac locally on Windows: Docker services, database, API, worker, the seller and admin panels
rem and the buyer site.
rem Run from anywhere: double-click this file or run scripts\dev-local.bat.
rem Needs: Docker Desktop (running), Node.js 24.20+ and pnpm 10 (npm i -g pnpm@10).
rem Then open http://seller.localhost:3001 (seller), http://admin.localhost:3002 (admin) or
rem http://storefront.localhost:3003 (buyer site, port 3003; http://localhost:3003 also works). Mail arrives in Mailpit at http://localhost:8025 .
rem Optional argument "seed": also fills the database with the sample Brisbane marketplace (four
rem sellers, 14 products, prices, stock, a buyer) once the services are up; the sample logins are
rem written to .local\demo-credentials.txt. Without it nothing is added. Run "scripts\demo-local.bat"
rem for the same thing by double-click. The buyer site runs at http://storefront.localhost:3003
rem (STOREFRONT_ORIGIN below; port 3003 is fixed in apps\web\package.json). It shows sample data only.
rem Optional argument "ops": the operational test environment (scripts\ops-local.bat starts it): the loader of
rem scripts\ops-data fills the database through the API instead of the demo seed, the catalog seed jobs stay
rem off, the database gets the operational test marker, and the local Market file raises the sign-up and
rem sign-in limits of this machine and switches on refunds (test-mode Stripe key only).
rem Optional argument "pilot": the first launch's database (scripts\pilot-local.bat starts it): as "ops", but the
rem database must carry the pilot marker and the worker's catalog seed jobs run, as they do on a hosted launch.
rem The Market is AU, the first Market (HOSTED_MARKETS in .env.example and PANEL_HOSTS in
rem apps\seller\.env.example name it too; change all three together for another Market).
setlocal
cd /d "%~dp0.."
set "MARKET=AU"
set "SEED=0"
if /i "%~1"=="seed" set "SEED=1"
set "OPS=0"
if /i "%~1"=="ops" set "OPS=1"
set "PILOT=0"
set "PILOTFLAG="
if /i "%~1"=="pilot" (
  set "OPS=1"
  set "PILOT=1"
  set "PILOTFLAG=--pilot"
)
rem The buyer site's slot in the local demo: its origin is allowed for customer requests.
set "STOREFRONT_ORIGIN=http://storefront.localhost:3003"
echo Buyer site (when started): %STOREFRONT_ORIGIN%  (or http://localhost:3003)

where node >nul 2>nul || (echo Node.js is not installed. Install Node 24.20 or newer from https://nodejs.org & goto :fail)
where pnpm >nul 2>nul || (echo pnpm is not installed. Run: npm i -g pnpm@10 & goto :fail)
call "%~dp0check-docker.bat" || goto :fail

if not exist ".env" (
  echo Creating .env from .env.example
  copy /y ".env.example" ".env" >nul
)
rem An older .env may lack variables added since (for example MIGRATION_DATABASE_URL).
findstr /b /c:"MIGRATION_DATABASE_URL=" ".env" >nul 2>nul || (
  echo .env has no MIGRATION_DATABASE_URL: keeping it as .env.old and creating a new one from .env.example
  move /y ".env" ".env.old" >nul
  copy /y ".env.example" ".env" >nul
)
rem An .env from before ADR-0054 has no REDIS_URL: every rate-limit class is then counted in one
rem PostgreSQL row per origin, and parallel panel reads wait on its lock and empty the pool (BUG-019).
rem Compose starts Redis; the rollback switch RATE_LIMIT_STORE=postgres, when set, is left alone.
findstr /b /c:"REDIS_URL=" /c:"RATE_LIMIT_STORE=" ".env" >nul 2>nul || (
  echo .env has no REDIS_URL: adding REDIS_URL=redis://127.0.0.1:6379, the Redis of docker compose
  rem An empty line first, so a last line without a line break is not joined to the new one.
  echo.>>".env"
  echo REDIS_URL=redis://127.0.0.1:6379>>".env"
)
rem An .env from before the worker had its own database login: without it the worker refuses to start.
findstr /b /c:"WORKER_DATABASE_URL=" ".env" >nul 2>nul || (
  echo .env has no WORKER_DATABASE_URL: adding the worker's local database login
  echo.>>".env"
  echo WORKER_DATABASE_URL=postgresql://mondapac_worker_login:mondapac_worker_login@localhost:5432/mondapac>>".env"
)
if not exist "apps\seller\.env.local" (
  echo Creating apps\seller\.env.local from apps\seller\.env.example
  copy /y "apps\seller\.env.example" "apps\seller\.env.local" >nul
)
findstr /b /c:"CLIENT_ADDRESS_SOURCE=" "apps\seller\.env.local" >nul 2>nul || (
  echo apps\seller\.env.local has no CLIENT_ADDRESS_SOURCE: adding CLIENT_ADDRESS_SOURCE=socket
  echo CLIENT_ADDRESS_SOURCE=socket>>"apps\seller\.env.local"
)
findstr /b /c:"PANEL_LOCALE=" "apps\seller\.env.local" >nul 2>nul || (
  echo apps\seller\.env.local has no PANEL_LOCALE: adding PANEL_LOCALE=en-AU, the AU Market's locale
  echo PANEL_LOCALE=en-AU>>"apps\seller\.env.local"
)
if not exist "apps\admin\.env.local" (
  echo Creating apps\admin\.env.local from apps\admin\.env.example
  copy /y "apps\admin\.env.example" "apps\admin\.env.local" >nul
)
findstr /b /c:"CLIENT_ADDRESS_SOURCE=" "apps\admin\.env.local" >nul 2>nul || (
  echo apps\admin\.env.local has no CLIENT_ADDRESS_SOURCE: adding CLIENT_ADDRESS_SOURCE=socket
  echo CLIENT_ADDRESS_SOURCE=socket>>"apps\admin\.env.local"
)
findstr /b /c:"PANEL_LOCALE=" "apps\admin\.env.local" >nul 2>nul || (
  echo apps\admin\.env.local has no PANEL_LOCALE: adding PANEL_LOCALE=en-AU, the AU Market's locale
  echo PANEL_LOCALE=en-AU>>"apps\admin\.env.local"
)

echo [1/5] Checking packages
rem pnpm install runs only when pnpm-lock.yaml changed since the last good install (saves the download on a plain
rem git pull). The Prisma client is regenerated every time: it is local and quick, and a schema change needs it.
set "LOCKHASH="
for /f "tokens=* delims=" %%H in ('certutil -hashfile pnpm-lock.yaml SHA256 ^| findstr /r /x "[0-9a-fA-F ][0-9a-fA-F ]*"') do if not defined LOCKHASH set "LOCKHASH=%%H"
set "SAVEDHASH="
if exist ".local\pnpm-lock.hash" set /p SAVEDHASH=<".local\pnpm-lock.hash"
set "NEEDINSTALL=1"
if defined LOCKHASH if exist "node_modules\.modules.yaml" if "%SAVEDHASH%"=="%LOCKHASH%" set "NEEDINSTALL=0"
if "%NEEDINSTALL%"=="1" (
  call pnpm install || goto :fail
  if defined LOCKHASH if not exist ".local" mkdir ".local"
  if defined LOCKHASH >".local\pnpm-lock.hash" echo %LOCKHASH%
) else (
  echo pnpm-lock.yaml is unchanged since the last install: skipping pnpm install
  call pnpm db:generate || goto :fail
)

echo [2/5] Starting PostgreSQL, Redis and Mailpit
docker compose up -d --wait || goto :fail

echo [3/5] Preparing the database and the local Market configuration
rem The database roles first: a new role must exist before the migration that names it.
call pnpm db:bootstrap || goto :fail
call pnpm db:migrate || goto :fail
if "%OPS%"=="1" (
  set "LOCAL_MAIL_ORIGIN_LIMIT=200"
  set "LOCAL_SIGN_IN_ORIGIN_LIMIT=300"
  rem Refunds move money: switched on only when .env holds a test-mode Stripe key.
  findstr /r /b /c:"STRIPE_SECRET_KEY=[sr]k_test_" ".env" >nul 2>nul && set "LOCAL_REFUND_CREDIT=1"
  rem The stand-in's fixed key (scripts\stripe-test\stand-in\names.mjs), which wins over a key in .env from here on.
  if "%STRIPE_STAND_IN%"=="1" set "LOCAL_REFUND_CREDIT=1"
  if "%STRIPE_STAND_IN%"=="1" set "STRIPE_SECRET_KEY=sk_test_LOCALSTANDIN0000"
  rem Marks only a database that is already marked or holds no tables (not the demo's).
  node scripts\ops-data\ops.mjs check %PILOTFLAG% || goto :fail
  node scripts\ops-data\mark-database.mjs %PILOTFLAG% || goto :fail
)
node scripts\dev-panels-market.mjs "%MARKET%" || goto :fail
rem Card payments (Stripe test mode only): says whether they can be tried and what is missing, and writes
rem what the windows below need to .local\stripe.env (never the secret key;
rem the stand-in of scripts\pilot-stand-in.bat has a fixed key that is worth nothing). Without keys everything else runs.
set "STRIPE_ON=0"
if "%OPS%"=="1" (
  if "%STRIPE_STAND_IN%"=="1" (
    node scripts\stripe-test\local-setup.mjs --stand-in || goto :fail
  ) else (
    node scripts\stripe-test\local-setup.mjs || goto :fail
  )
  if exist ".local\stripe.env" set "STRIPE_ON=1"
)
if "%STRIPE_ON%"=="1" for /f "usebackq tokens=1,* delims==" %%A in (".local\stripe.env") do set "%%A=%%B"
rem The catalog refuses every text until the Market has a claim vocabulary; this writes the demo's.
if "%SEED%"=="1" ( node scripts\demo-seed\claim-vocabulary.mjs || goto :fail )

echo [4/5] Starting the API and the worker in their own windows
set "MARKET_CONFIG_DIR=%CD%\.local\markets"
set "SERVICE_AREA_CONFIG_DIR=%CD%\.local\service-areas"
rem Seals the keys saved in the admin panel (Settings, Connections; ADR-0080). Made once, never printed.
node scripts\connection-key.mjs || goto :fail
set "CONNECTION_KEY_WRAPPER=file"
set "CONNECTION_KEY_FILE=%CD%\.local\connection-key.txt"
rem The loader builds the catalog through the admin API; the worker must not seed the starter tree first.
if "%OPS%"=="1" if "%PILOT%"=="0" set "CATALOG_SEED_JOBS_OFF=catalog.seed-category-tree,catalog.seed-attributes,catalog.seed-cultures"
rem Type-checking the API takes about 2.7 GB of heap, more than Node's default limit on an 8 GB
rem machine ("JavaScript heap out of memory", exit code 134). Raise the limit for the API window and
rem the worker's build only (the API's dev script also passes it to the nest CLI, which type-checks
rem in-process). Not for the panels and the buyer site: a 6 GB ceiling in five processes on an
rem 8 GB machine lets the heaps grow and is the likely cause of the paging under which every
rem transaction timed out (Prisma P2028, BUG-019). dev-worker.mjs runs the built worker without it.
set "BASE_NODE_OPTIONS=%NODE_OPTIONS%"
set "NODE_OPTIONS=%NODE_OPTIONS% --max-old-space-size=6144"
rem With the Stripe stand-in (scripts\pilot-stand-in.bat) the API, the worker and the events window send every
rem Stripe call to the stand-in's window on this computer; none of them can reach Stripe.
if "%STRIPE_STAND_IN%"=="1" start "MondaPac Stripe stand-in" /d "%CD%" cmd /k "node scripts\stripe-test\stand-in\server.mjs"
if "%STRIPE_STAND_IN%"=="1" set "NODE_OPTIONS=%NODE_OPTIONS% --import=%STRIPE_STAND_IN_IMPORT%"
rem With a loader ("ops", "pilot") the API runs without a watcher, from one build the worker shares: the
rem worker's own build would make the watcher restart the API in the middle of the loader's work.
if "%OPS%"=="1" (
  start "MondaPac API" /d "%CD%" cmd /k "node scripts\dev-worker.mjs api"
  start "MondaPac worker" /d "%CD%" cmd /k "node scripts\dev-worker.mjs worker --built"
) else (
  start "MondaPac API" /d "%CD%" cmd /k "pnpm dev"
  rem The worker builds the API once; wait so it does not race the API watcher that cleans dist.
  start "MondaPac worker" /d "%CD%" cmd /k "timeout /t 60 /nobreak && pnpm dev:worker"
)
set "NODE_OPTIONS=%BASE_NODE_OPTIONS%"
if "%STRIPE_STAND_IN%"=="1" set "NODE_OPTIONS=%BASE_NODE_OPTIONS% --import=%STRIPE_STAND_IN_IMPORT%"
rem Stripe cannot reach this computer, so this window brings its test events to the API: without it a paid
rem order waits for ever.
if "%STRIPE_ON%"=="1" start "MondaPac Stripe events" /d "%CD%" cmd /k "node scripts\stripe-test\forward-events.mjs"
set "NODE_OPTIONS=%BASE_NODE_OPTIONS%"
rem The sites below never get the webhook secrets; the loader's window, after them, reads them again.
if "%STRIPE_ON%"=="1" set "STRIPE_WEBHOOK_SECRET="
if "%STRIPE_ON%"=="1" set "STRIPE_CONNECT_WEBHOOK_SECRET="

echo [5/5] Starting the seller and admin panels and the buyer site in their own windows
start "MondaPac seller panel" /d "%CD%" cmd /k "pnpm dev:seller"
start "MondaPac admin panel" /d "%CD%" cmd /k "pnpm dev:admin"
rem The operational test data lives in the database, so the buyer site reads the local API (the panels'
rem .env.example already does). A process variable wins over apps\web\.env and .env.local, where
rem API_BASE_URL is empty by default (sample data). The plain demo keeps its sample data.
rem STOREFRONT_HOSTS is required with it; set here so an older apps\web\.env.local cannot stop start-up.
if "%OPS%"=="1" set "API_BASE_URL=http://localhost:3000"
if "%OPS%"=="1" set "STOREFRONT_HOSTS=%STOREFRONT_ORIGIN%=%MARKET%"
rem The sell page sends a new seller to this panel for the code; without it "Create my seller account" and the
rem "Seller sign in" links go nowhere.
if "%OPS%"=="1" set "SELLER_SIGN_IN_URLS=%MARKET%=http://seller.localhost:3001/sign-in"
start "MondaPac buyer site" /d "%CD%" cmd /k "pnpm dev:web"

if "%STRIPE_ON%"=="1" for /f "usebackq tokens=1,* delims==" %%A in (".local\stripe.env") do set "%%A=%%B"
if "%STRIPE_ON%"=="1" set "STRIPE_CONNECT_WEBHOOK_SECRET="
if "%OPS%"=="1" if not "%OPS_LOADER_ARGS%"=="skip" (
  echo Starting the operational test data in its own window; it waits for the API and the worker.
  start "MondaPac operational data" /d "%CD%" cmd /k "node scripts\ops-data\index.mjs %OPS_LOADER_ARGS%"
)
if "%SEED%"=="1" (
  echo Starting the demo data in its own window; it waits for the API and the worker.
  start "MondaPac demo data" /d "%CD%" cmd /k "node scripts\demo-seed\index.mjs"
)

rem The panels start in seconds but the API needs a minute to build; a sign-in before then fails
rem with "upstream-unreachable". Wait here (up to 5 minutes) so the message below is true.
where curl >nul 2>nul || (echo curl was not found, so this script cannot wait for the API. Check the "MondaPac API" window yourself. & goto :afterwait)
echo Waiting for the API on http://localhost:3000 ...
set /a TRIES=0
:waitapi
curl -s -f -m 3 -o nul http://localhost:3000/health && goto :apiready
set /a TRIES+=1
if %TRIES% geq 60 goto :apislow
ping -n 6 127.0.0.1 >nul
goto :waitapi
:apislow
echo.
echo The API is not answering yet. Look at the "MondaPac API" window: if it shows an error, fix that first;
echo if it is still building, wait until it says the application started, then reload the panel.
goto :afterwait
:apiready
echo The API is ready.
:afterwait
echo.
echo Started. Open:
echo   Seller panel : http://seller.localhost:3001
echo   Admin panel  : http://admin.localhost:3002
echo   Buyer site   : %STOREFRONT_ORIGIN%  (or http://localhost:3003 if that name does not open)
echo   Mail (Mailpit): http://localhost:8025
if "%SEED%"=="1" echo   Sample logins : .local\demo-credentials.txt  (written when the demo data window says Done)
if "%STRIPE_STAND_IN%"=="1" echo   Card payments: STAND-IN, not Stripe. Its payments: http://127.0.0.1:4010
if "%STRIPE_ON%"=="1" if not "%STRIPE_STAND_IN%"=="1" echo   Card payments: on, Stripe test mode. Test cards: scripts\stripe-test\PAY-TEST.md
if "%OPS%"=="1" if "%STRIPE_ON%"=="0" echo   Card payments: off. What is missing is said above; steps: scripts\stripe-test\PAY-TEST.md
if "%PILOT%"=="1" echo   Sign-in      : scripts\ops-data\PILOT.md  (the password link is in Mailpit when the loader window says Done)
if "%OPS%"=="1" if "%PILOT%"=="0" echo   Sample logins : scripts\ops-data\README.md  (the loader window says Done when the data is ready)
echo To stop: close the windows, then run "docker compose down" (add -v to wipe the demo data).
echo (The windows inherit MARKET_CONFIG_DIR and SERVICE_AREA_CONFIG_DIR from this one; the API and the worker build also a larger Node heap.)
pause
endlocal
exit /b 0

:fail
echo.
echo Something failed above. Fix it and run this file again.
pause
endlocal
exit /b 1
