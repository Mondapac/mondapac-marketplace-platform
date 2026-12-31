#!/usr/bin/env bash
# Starts the platform for the pictures of the guides, on this machine only: the operational sample
# data, every feature switched on (switches.mjs) and a stand-in for Stripe, so no payment, mail or
# courier booking leaves the machine. For a cloud container or a throwaway machine: it fills the
# database of `docker compose`, and refuses one that already holds other data.
#
#   bash apps/docs/pictures/stack.sh up      about half an hour the first time
#   bash apps/docs/pictures/stack.sh apps    only the API, worker, panels and buyer site, on data already there
#   bash apps/docs/pictures/stack.sh down    stops the apps; the data stays
#
# Needs Docker, and `pnpm install` and `pnpm build` done. How the pictures are taken:
# apps/docs/src/content/docs/developers/working/take-pictures.md.
set -euo pipefail

cd "$(dirname "$0")/../../.."
RUN=.local/docs-pictures
mkdir -p "$RUN"

export NODE_ENV=test HOSTED_MARKETS=AU
export DATABASE_URL=postgresql://mondapac_api:mondapac_api@localhost:5432/mondapac
export REDIS_URL=redis://127.0.0.1:6379 MAIL_CATCHER_URL=http://localhost:8025
export OBJECT_STORE_DRIVER=disk OBJECT_STORE_DIR=./.object-store
export STOREFRONT_ORIGIN=http://storefront.localhost:3003 MAPBOX_SEARCH_TOKEN=
# The migration role and the superuser, for the loader only; the apps never get them.
MIGRATION=postgresql://mondapac_migrator:mondapac_migrator@localhost:5432/mondapac
SUPERUSER=postgresql://postgres:postgres@localhost:5432/mondapac
# The stand-in's public, worthless keys (scripts/stripe-test/stand-in/names.mjs).
export STRIPE_SECRET_KEY=sk_test_LOCALSTANDIN0000 STRIPE_PAYMENT_METHOD_CONFIGURATION=pmc_LOCALSTANDIN0000
export STRIPE_WEBHOOK_SECRET=whsec_LOCALSTANDINLOCALSTANDINLOCALSTANDIN00
export FAKE_TEST_FLEET_WEBHOOK_SECRET=fake_LOCALSTANDINLOCALSTANDIN
# Worthless too: without it no buyer has a code to invite friends with.
export PROMOTIONS_CODE_PEPPER=local-pictures-only-local-pictures-only
STAND_IN="--import=file://$PWD/scripts/stripe-test/stand-in/redirect.mjs"

start() { # name command...
  local name=$1
  shift
  setsid nohup "$@" > "$RUN/$name.log" 2>&1 &
  echo $! > "$RUN/$name.pid"
}

wait_ready() { # url name
  for _ in $(seq 1 90); do
    curl --silent --fail --output /dev/null "$1" && return 0
    sleep 1
  done
  echo "$2 did not become ready; see $RUN/$2.log" >&2
  return 1
}

services() {
  start stripe node scripts/stripe-test/stand-in/server.mjs
  export MARKET_CONFIG_DIR=.local/markets SERVICE_AREA_CONFIG_DIR=.local/service-areas
  export CATALOG_SEED_JOBS_OFF=catalog.seed-category-tree,catalog.seed-attributes,catalog.seed-cultures
  start api env APP_ROLE=api PORT=3000 NODE_OPTIONS="$STAND_IN" node apps/api/dist/main
  start worker env APP_ROLE=worker PORT=3100 DATABASE_URL="${DATABASE_URL//mondapac_api/mondapac_worker_login}" \
    NODE_OPTIONS="$STAND_IN" node apps/api/dist/main
  wait_ready http://localhost:3000/health/ready api
}

front_end() { # name folder port env...
  local name=$1 folder=$2 port=$3
  shift 3
  start "$name" env -u STRIPE_SECRET_KEY -u STRIPE_WEBHOOK_SECRET -u FAKE_TEST_FLEET_WEBHOOK_SECRET \
    -u DATABASE_URL -C "$folder" NODE_ENV=production PORT="$port" API_BASE_URL=http://localhost:3000 \
    CLIENT_ADDRESS_SOURCE=socket "$@" node server.mjs
  wait_ready "http://localhost:$port/" "$name"
}

front_ends() {
  local panel=(PANEL_PASSWORD_LENGTH=15-128 PANEL_MARKET_NAME=Australia PANEL_LOCALE=en-AU
    PANEL_SUPPORT_EMAIL=support@example.com PANEL_STOREFRONT_ORIGIN="$STOREFRONT_ORIGIN")
  front_end seller apps/seller 3001 "${panel[@]}" PANEL_HOSTS=http://seller.localhost:3001=AU \
    PANEL_STOREFRONT_ADDRESS=mondapac.com.au/shop/
  front_end admin apps/admin 3002 "${panel[@]}" PANEL_HOSTS=http://admin.localhost:3002=AU
  front_end web apps/web 3003 STOREFRONT_HOSTS="$STOREFRONT_ORIGIN=AU" \
    STOREFRONT_IMAGE_ORIGIN=http://localhost:3000 \
    SELLER_SIGN_IN_URLS=AU=http://seller.localhost:3001/sign-in \
    PAGE_PREVIEW_FRAME_ORIGINS=AU=http://admin.localhost:3002 \
    STRIPE_TEST_PUBLISHABLE_KEY=pk_test_LOCALSTANDIN0000
}

down() {
  for file in "$RUN"/*.pid; do
    [ -e "$file" ] || continue
    kill -- "-$(cat "$file")" 2> /dev/null || true
    rm -f "$file"
  done
}

case "${1:-}" in
  up)
    docker compose up -d --wait postgres redis mailpit
    MIGRATION_DATABASE_URL=$MIGRATION node apps/docs/pictures/database.mjs --new
    MIGRATION_DATABASE_URL=$MIGRATION OPS_SUPERUSER_DATABASE_URL=$SUPERUSER \
      node scripts/ops-data/mark-database.mjs
    MIGRATION_DATABASE_URL=$MIGRATION pnpm db:migrate
    # High limits: the loader and the camera all come from 127.0.0.1.
    LOCAL_MAIL_ORIGIN_LIMIT=1000 LOCAL_SIGN_IN_ORIGIN_LIMIT=1000 LOCAL_REQUEST_ORIGIN_LIMIT=100000 \
      LOCAL_REFUND_CREDIT=1 LOCAL_FAKE_TEST_FLEET=1 node scripts/dev-panels-market.mjs AU
    MIGRATION_DATABASE_URL=$MIGRATION node apps/docs/pictures/switches.mjs config
    down
    services
    # Without the languages pack: the guides show the English panels and site.
    MIGRATION_DATABASE_URL=$MIGRATION NODE_OPTIONS="$STAND_IN" node scripts/ops-data/index.mjs \
      --only admin,catalog,sellers,products,content,orders,reviews
    NODE_OPTIONS="$STAND_IN" node apps/docs/pictures/busy-store.mjs
    NODE_OPTIONS="$STAND_IN" node apps/docs/pictures/courier-day.mjs
    MIGRATION_DATABASE_URL=$MIGRATION node apps/docs/pictures/switches.mjs settings
    NODE_OPTIONS="$STAND_IN" node apps/docs/pictures/admin-queues.mjs
    front_ends
    echo "Ready. Take the pictures with: node apps/docs/pictures/shoot.mjs"
    ;;
  apps)
    MIGRATION_DATABASE_URL=$MIGRATION node apps/docs/pictures/database.mjs
    down
    services
    front_ends
    ;;
  down) down ;;
  *)
    echo "Say up, apps or down" >&2
    exit 2
    ;;
esac
