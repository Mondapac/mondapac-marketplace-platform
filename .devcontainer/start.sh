#!/usr/bin/env bash
# Starts the API, the worker, the photo studio worker, the seller and admin panels and the buyer
# site in the background, like scripts/ops-local.bat (dev-local.bat ops). Runs on every codespace
# start; safe to run again (a process that is already running is left alone).
# Logs: .local/logs/<name>.log. Stop everything: bash .devcontainer/stop.sh
#
# The database is the operational test environment (scripts/ops-data/README.md): on the first
# start the loader builds the whole marketplace through the API in the background
# (.local/logs/ops-data.log). With a Stripe test key in the codespace's secrets it also builds the
# paid orders and the reviews. A database that holds the older demo data (seed.sh) is left alone.
set -euo pipefail
umask 022
cd "$(dirname "$0")/.."

LOGS=.local/logs
mkdir -p "$LOGS"
export MARKET_CONFIG_DIR="$PWD/.local/markets"
export SERVICE_AREA_CONFIG_DIR="$PWD/.local/service-areas"

# A pid file from before the container last started names a process that is gone; its number may
# now belong to another process. Drop them all once per container start (boot id + start of PID 1).
# share.sh does the same for its tunnels (.local/share/container-start).
container_start="$(cat /proc/sys/kernel/random/boot_id)-$(sed 's/.*) //' /proc/1/stat | awk '{print $20}')"
if [ "$(cat "$LOGS/container-start" 2>/dev/null)" != "$container_start" ]; then
  rm -f "$LOGS"/*.pid
  echo "$container_start" >"$LOGS/container-start"
fi

# Running: the process exists and has not exited (a zombie, state Z, has exited).
alive() {
  local pid
  pid="$(cat "$1" 2>/dev/null)" || return 1
  [ -n "$pid" ] && [ -r "/proc/$pid/stat" ] && [ "$(awk '{print $3}' "/proc/$pid/stat" 2>/dev/null)" != Z ]
}

if [ ! -d node_modules ] || [ ! -f "$MARKET_CONFIG_DIR/AU.json" ]; then
  echo "Setup has not finished; running .devcontainer/setup.sh first"
  bash .devcontainer/setup.sh
fi

# While sharing is on (share.sh), every start opens new tunnels, whose addresses are new.
if [ -f .local/share/enabled ] && [ -z "${SHARE_TUNNELS_OPEN:-}" ]; then
  exec bash .devcontainer/share.sh on
fi

STOREFRONT_ORIGIN="${STOREFRONT_ORIGIN:-http://storefront.localhost:3003}"
MARKET="${MARKET:-AU}"
STATE=.local/codespace
mkdir -p "$STATE"

# Stripe test mode, only from the codespace's secrets (STRIPE_SECRET_KEY, and for the buyer site's
# card fields STRIPE_TEST_PUBLISHABLE_KEY); never written to the repository. The cards-only payment
# method configuration (an id, not a secret) and a webhook signing secret of this codespace are
# made once and kept in .local/codespace/stripe.env (mode 600): Stripe cannot reach the codespace,
# so scripts/stripe-test/forward-events.mjs brings Stripe's test events of the orders people pay for to
# the local webhook, signed with it; the loader posts those of its own orders the same way, as in CI.
STRIPE_ON=0
# Says in plain words whether a person can pay here and what is missing; it changes nothing.
node scripts/stripe-test/local-setup.mjs --check || true
case "${STRIPE_SECRET_KEY:-}" in
  sk_test_* | rk_test_*)
    if [ ! -f "$STATE/stripe.env" ]; then
      pmc="${STRIPE_PAYMENT_METHOD_CONFIGURATION:-}"
      if [ -z "$pmc" ]; then
        pmc="$(GITHUB_ENV='' node scripts/stripe-test/ensure-card-only-config.mjs |
          sed -n 's/^STRIPE_PAYMENT_METHOD_CONFIGURATION=//p' | tail -n 1 || true)"
      fi
      case "$pmc" in
        pmc_*)
          (
            umask 077
            printf 'STRIPE_PAYMENT_METHOD_CONFIGURATION=%s\nSTRIPE_WEBHOOK_SECRET=%s\n' \
              "$pmc" "${STRIPE_WEBHOOK_SECRET:-whsec_$(openssl rand -hex 24)}" >"$STATE/stripe.env"
          )
          ;;
        *) echo "!! Stripe: no payment method configuration came back; payments stay off" ;;
      esac
    fi
    if [ -f "$STATE/stripe.env" ]; then
      # A codespace from before the payout accounts' events were forwarded has no Connect secret yet.
      grep -q '^STRIPE_CONNECT_WEBHOOK_SECRET=' "$STATE/stripe.env" ||
        printf 'STRIPE_CONNECT_WEBHOOK_SECRET=%s\n' "whsec_$(openssl rand -hex 24)" >>"$STATE/stripe.env"
      set -a
      # shellcheck disable=SC1091
      . "$STATE/stripe.env"
      set +a
      STRIPE_ON=1
    fi
    ;;
  "") ;;
  *) echo "!! STRIPE_SECRET_KEY is not a Stripe test-mode key (sk_test_ or rk_test_); payments stay off" ;;
esac
if [ "$STRIPE_ON" = 0 ]; then
  # A key that is not a test key must reach no process (the loader and the API refuse it anyway).
  unset STRIPE_SECRET_KEY STRIPE_TEST_PUBLISHABLE_KEY
fi

# The operational test database: marked once (the loader works only on a marked one). A codespace
# that holds the older demo data (seed.sh wrote .local/demo-credentials.txt) keeps it: the apps run
# on that data and the loader does not run. (scripts/ops-data/ops.mjs needs the docker CLI, which
# this container does not have; mark-database.mjs reaches PostgreSQL's superuser directly.)
OPS=0
if [ -f .local/demo-credentials.txt ]; then
  echo "!! This codespace holds the demo data (seed.sh); the operational test data loader does not run"
# The Compose PostgreSQL's superuser, for the marker only (no docker CLI in here); no app gets it.
elif OPS_SUPERUSER_DATABASE_URL="${OPS_SUPERUSER_DATABASE_URL:-postgresql://postgres:postgres@localhost:5432/mondapac}" \
  node scripts/ops-data/mark-database.mjs >"$LOGS/ops-marker.log" 2>&1; then
  OPS=1
  touch "$STATE/ops-marked"
else
  echo "!! The database could not be marked for the operational test data (see $LOGS/ops-marker.log)"
fi

# The local Market file, as ops-local.bat writes it: the buyer site's origin, the per-address
# limits raised (every local client is 127.0.0.1) and refunds on with a Stripe test key. While
# sharing is on, share.sh writes it for the tunnels instead.
if [ ! -f .local/share/enabled ]; then
  if [ "$STRIPE_ON" = 1 ]; then export LOCAL_REFUND_CREDIT=1; fi
  STOREFRONT_ORIGIN="$STOREFRONT_ORIGIN" LOCAL_MAIL_ORIGIN_LIMIT=200 LOCAL_SIGN_IN_ORIGIN_LIMIT=300 \
    node scripts/dev-panels-market.mjs "$MARKET" >/dev/null
  unset LOCAL_REFUND_CREDIT
fi

# The loader builds the catalogue through the admin API; the worker must not seed the starter tree.
if [ "$OPS" = 1 ]; then
  export CATALOG_SEED_JOBS_OFF=catalog.seed-category-tree,catalog.seed-attributes,catalog.seed-cultures
fi

launch() {
  local name="$1"
  shift
  # Sharing on: the app's settings for the public addresses (share.sh), ahead of its .env files.
  local settings=".local/share/${name/worker/api}.env"
  if [ -f "$settings" ]; then
    set -- bash -c 'set -a; . "$0"; set +a; exec "$@"' "$settings" "$@"
  fi
  local pidfile="$LOGS/$name.pid"
  if alive "$pidfile"; then
    echo "$name is already running (pid $(cat "$pidfile"))"
    return
  fi
  setsid nohup "$@" >"$LOGS/$name.log" 2>&1 </dev/null &
  echo $! >"$pidfile"
  echo "started $name (log: $LOGS/$name.log)"
}

# The API's type-check needs about 2.7 GB of heap (dev-local.bat); the worker's build too
# (dev-worker.mjs drops the ceiling for the running worker). Not for the panels and the buyer site.
BASE_NODE_OPTIONS="${NODE_OPTIONS:-}"
export NODE_OPTIONS="$BASE_NODE_OPTIONS --max-old-space-size=6144"
launch api pnpm dev
# The worker builds the API once; start it after the API is up so it does not race the API
# watcher that cleans dist (as dev-local.bat does). The photo studio worker after it (no cutout
# engine here: PHOTO_CUTOUT_ENGINE stays unset, as in .env.example).
wait_api='for i in $(seq 1 120); do curl -sf -m 3 -o /dev/null http://localhost:3000/health && break; sleep 5; done'
# Waits (up to 10 minutes) until the worker runs, that is until its build of the API is done: the
# photo studio worker runs that build, and the loader needs the worker.
wait_worker='for i in $(seq 1 120); do for p in $(pgrep -f "apps/api/dist/main" || true); do { tr "\\0" "\\n" </proc/$p/environ; } 2>/dev/null | grep -qx APP_ROLE=worker && break 2; done; sleep 5; done'
launch worker bash -c "$wait_api; exec pnpm dev:worker"
# The photo studio worker runs the dist the worker built (as `pnpm dev:photo-worker` does after its
# own build, which here would rebuild dist under the running worker).
launch photo-worker bash -c "$wait_api; $wait_worker; APP_ROLE=photo-worker NODE_OPTIONS='$BASE_NODE_OPTIONS' exec env -u STRIPE_SECRET_KEY -u STRIPE_WEBHOOK_SECRET -u STRIPE_CONNECT_WEBHOOK_SECRET node apps/api/dist/main"
export NODE_OPTIONS="$BASE_NODE_OPTIONS"
# It waits for the API itself. Without it an order somebody pays for in the browser waits for ever.
if [ "$STRIPE_ON" = 1 ]; then
  launch stripe-events node scripts/stripe-test/forward-events.mjs
fi

# The panels and the buyer site never get the Stripe secret key or the webhook secret; the loader,
# started after them, gets both back (the orders pack pays and replays the webhook with them).
LOADER_STRIPE_SECRET_KEY="${STRIPE_SECRET_KEY:-}"
LOADER_STRIPE_WEBHOOK_SECRET="${STRIPE_WEBHOOK_SECRET:-}"
unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET STRIPE_CONNECT_WEBHOOK_SECRET
# The operational test data lives in the database, so the buyer site reads the local API (a process
# variable wins over apps/web/.env.local, where API_BASE_URL is empty: sample data). Its card
# fields need the publishable test key and the same payment method configuration as the API.
if [ "$OPS" = 1 ]; then
  export API_BASE_URL=http://localhost:3000 STOREFRONT_HOSTS="$STOREFRONT_ORIGIN=$MARKET"
fi
if [ "$STRIPE_ON" = 0 ]; then unset STRIPE_PAYMENT_METHOD_CONFIGURATION; fi

if [ -f .local/share/enabled ]; then
  # Shared: production builds. The Next.js dev server serves its scripts only to localhost
  # (allowedDevOrigins), so a page opened through a tunnel would not run. No hot reload here.
  for app in seller admin web; do
    launch "$app" bash -c 'pnpm --filter "@mondapac/$0" build && exec pnpm --filter "@mondapac/$0" start' "$app"
  done
else
  launch seller pnpm dev:seller
  launch admin pnpm dev:admin
  launch web pnpm dev:web
fi

# The operational test data, in the background: it waits for the API and the worker. Each pack
# creates only what is missing; once it has finished it runs again only when a Stripe test key
# was added since (the orders and reviews packs). Without a key: the packs ops-local.bat runs.
if [ "$OPS" = 1 ]; then
  want=full
  only=()
  if [ "$STRIPE_ON" = 0 ]; then
    want=no-orders
    only=(--only admin,catalog,sellers,products,content)
  fi
  done_as="$(cat "$STATE/ops-data.done" 2>/dev/null || true)"
  if [ "$done_as" != full ] && [ "$done_as" != "$want" ]; then
    pidfile="$LOGS/ops-data.pid"
    if alive "$pidfile"; then
      echo "ops-data is already running (pid $(cat "$pidfile"))"
    else
      loader_env=()
      if [ "$STRIPE_ON" = 1 ]; then
        loader_env=(STRIPE_SECRET_KEY="$LOADER_STRIPE_SECRET_KEY" STRIPE_WEBHOOK_SECRET="$LOADER_STRIPE_WEBHOOK_SECRET")
      fi
      env "${loader_env[@]}" setsid nohup bash -c "$wait_api; $wait_worker; node scripts/ops-data/index.mjs ${only[*]} && echo $want >$STATE/ops-data.done" \
        >"$LOGS/ops-data.log" 2>&1 </dev/null &
      echo $! >"$pidfile"
      echo "started the operational test data loader (log: $LOGS/ops-data.log, about 10 to 20 minutes)"
    fi
  fi
fi

if [ -f .local/share/enabled ]; then
  echo
  cat .local/share/urls.txt
  exit 0
fi

cat <<'TEXT'

The apps are starting (the API needs about a minute to build).
Open them through the forwarded ports, see .devcontainer/README.md. Sign-in names and the
password of the operational test data: scripts/ops-data/README.md (codes arrive in Mailpit).
  Seller panel : http://seller.localhost:3001
  Admin panel  : http://admin.localhost:3002
  Buyer site   : http://storefront.localhost:3003  (or http://localhost:3003)
  API          : http://localhost:3000/health   (Swagger: /docs)
  Mailpit      : http://localhost:8025
TEXT
