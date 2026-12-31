#!/usr/bin/env bash
# Storefront end-to-end tests (packages/storefront-e2e): starts the whole local stack the tests drive,
# on a machine that already runs PostgreSQL (roles from scripts/db/bootstrap-dev.sql, migrations
# applied), Redis and the Mailpit mail catcher, after `pnpm build`. Used by the storefront-e2e job
# of .github/workflows/storefront-e2e.yml and by a developer on Linux or WSL.
#
# What it does, in order (the ops-data-smoke job of ci.yml does the first half the same way):
#   1. the operational test marker on the database and the local Market file (buyer site origin,
#      refunds on for test mode, the per-address limits raised as for the loader, and the test
#      fleet `fake_test` as the Market's only courier fleet);
#   2. the cards-only Stripe payment method configuration (pmc_), made or found in test mode;
#   3. the API and the worker, with a Stripe test key, a Stripe webhook signing secret and the test
#      fleet's webhook signing secret, both made for this run;
#   4. the operational test data loader, ci profile (admin, catalog, two selling stores);
#   5. the buyer site as a production build on http://storefront.localhost:3003;
#   6. the admin panel as a production build on http://admin.localhost:3002 (the courier, Fleet
#      board, Delivery costs and order page tests);
#   7. the seller panel as a production build on http://seller.localhost:3001 (seller sign-up).
#
# The buyer site and the seller panel reach the API on this machine's own address, not on localhost,
# and sign the client address there with keys made for this run (ADR-0037): the API takes a seller
# sign-up from the buyer site only that way. The loader, the tests and the admin panel stay on
# localhost, which is outside TRUSTED_BFF_CIDRS, so they sign nothing.
#
# Needs: STRIPE_SECRET_KEY (sk_test_ or rk_test_), STRIPE_TEST_PUBLISHABLE_KEY (pk_test_),
# MIGRATION_DATABASE_URL and OPS_SUPERUSER_DATABASE_URL (both local). Writes the run's values the
# tests need (the webhook secrets and the configuration id) to .local/e2e/run.env, mode 600, and
# appends STRIPE_WEBHOOK_SECRET, FAKE_TEST_FLEET_WEBHOOK_SECRET and
# STRIPE_PAYMENT_METHOD_CONFIGURATION to $GITHUB_ENV in CI (the secrets masked first). Never prints a key or a secret. Logs go to .local/e2e/*.log.
set -euo pipefail

cd "$(dirname "$0")/../.."
mkdir -p .local/e2e
LOGS=.local/e2e

case "${STRIPE_SECRET_KEY:-}" in
  sk_test_*|rk_test_*) ;;
  *) echo "STRIPE_SECRET_KEY must be a Stripe test-mode key (sk_test_ or rk_test_)." >&2; exit 1 ;;
esac
case "${STRIPE_TEST_PUBLISHABLE_KEY:-}" in
  pk_test_*) ;;
  *) echo "STRIPE_TEST_PUBLISHABLE_KEY must be a Stripe test-mode publishable key (pk_test_)." >&2; exit 1 ;;
esac

export NODE_ENV=test HOSTED_MARKETS=AU
export DATABASE_URL="${DATABASE_URL:-postgresql://mondapac_api:mondapac_api@localhost:5432/mondapac}"
WORKER_URL="${WORKER_DATABASE_URL:-postgresql://mondapac_worker_login:mondapac_worker_login@localhost:5432/mondapac}"
unset WORKER_DATABASE_URL OPERATOR_DATABASE_URL # the application refuses them; the worker below gets its own as DATABASE_URL
export REDIS_URL="${REDIS_URL:-redis://127.0.0.1:6379}"
export MAIL_CATCHER_URL="${MAIL_CATCHER_URL:-http://localhost:8025}"
export OBJECT_STORE_DRIVER=disk OBJECT_STORE_DIR=./.object-store
export STOREFRONT_ORIGIN=http://storefront.localhost:3003
# No address search in the tests: the address step works without Mapbox (typed address).
export MAPBOX_SEARCH_TOKEN=

wait_ready() { # url label seconds log
  for _ in $(seq 1 "$3"); do
    curl --silent --fail "$1" > /dev/null && return 0
    sleep 1
  done
  echo "$2 did not become ready" >&2
  tail -n 80 "$4" >&2 || true
  return 1
}

echo "[1/7] Operational test marker and the local Market file"
node scripts/ops-data/mark-database.mjs
LOCAL_MAIL_ORIGIN_LIMIT=200 LOCAL_SIGN_IN_ORIGIN_LIMIT=300 LOCAL_REQUEST_ORIGIN_LIMIT=3000 \
  LOCAL_REFUND_CREDIT=1 LOCAL_FAKE_TEST_FLEET=1 node scripts/dev-panels-market.mjs AU

echo "[2/7] Cards-only payment method configuration (Stripe test mode)"
STRIPE_PAYMENT_METHOD_CONFIGURATION="$(GITHUB_ENV= node scripts/stripe-test/ensure-card-only-config.mjs \
  | sed -n 's/^STRIPE_PAYMENT_METHOD_CONFIGURATION=//p' | tail -n 1)"
case "$STRIPE_PAYMENT_METHOD_CONFIGURATION" in
  pmc_*) ;;
  *) echo "No payment method configuration id came back." >&2; exit 1 ;;
esac
export STRIPE_PAYMENT_METHOD_CONFIGURATION

# A signing secret for this run only: the tests sign Stripe's real test events with it, as Stripe
# signs a delivery (Stripe cannot reach this machine).
STRIPE_WEBHOOK_SECRET="whsec_$(openssl rand -hex 24)"
export STRIPE_WEBHOOK_SECRET
# The same for the test fleet's status webhook: the tests sign each status they report with it.
FAKE_TEST_FLEET_WEBHOOK_SECRET="fake_$(openssl rand -hex 24)"
export FAKE_TEST_FLEET_WEBHOOK_SECRET
# Discount codes are looked up only with a pepper (.env.example), made for this run.
PROMOTIONS_CODE_PEPPER="$(openssl rand -hex 24)"
export PROMOTIONS_CODE_PEPPER
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "::add-mask::$STRIPE_WEBHOOK_SECRET"
  echo "::add-mask::$FAKE_TEST_FLEET_WEBHOOK_SECRET"
  echo "::add-mask::$PROMOTIONS_CODE_PEPPER"
  {
    echo "STRIPE_WEBHOOK_SECRET=$STRIPE_WEBHOOK_SECRET"
    echo "FAKE_TEST_FLEET_WEBHOOK_SECRET=$FAKE_TEST_FLEET_WEBHOOK_SECRET"
    echo "STRIPE_PAYMENT_METHOD_CONFIGURATION=$STRIPE_PAYMENT_METHOD_CONFIGURATION"
  } >> "$GITHUB_ENV"
fi
# The signed client address of the two apps (header comment above).
BFF_IP="$(hostname -I | awk '{print $1}')"
STOREFRONT_ADDRESS_SECRET="$(openssl rand -base64 32)"
SELLER_ADDRESS_SECRET="$(openssl rand -base64 32)"
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "::add-mask::$STOREFRONT_ADDRESS_SECRET"
  echo "::add-mask::$SELLER_ADDRESS_SECRET"
fi
umask 077
rm -f "$LOGS/run.env"
printf 'STRIPE_WEBHOOK_SECRET=%s\nFAKE_TEST_FLEET_WEBHOOK_SECRET=%s\nSTRIPE_PAYMENT_METHOD_CONFIGURATION=%s\n' \
  "$STRIPE_WEBHOOK_SECRET" "$FAKE_TEST_FLEET_WEBHOOK_SECRET" "$STRIPE_PAYMENT_METHOD_CONFIGURATION" \
  > "$LOGS/run.env"
umask 022

echo "[3/7] API and worker"
(
  export MARKET_CONFIG_DIR=.local/markets SERVICE_AREA_CONFIG_DIR=.local/service-areas
  export CATALOG_SEED_JOBS_OFF=catalog.seed-category-tree,catalog.seed-attributes,catalog.seed-cultures
  export TRUSTED_BFF_CIDRS="$BFF_IP/32"
  export CLIENT_ADDRESS_KEYS="storefront:$BFF_IP/32:$STOREFRONT_ADDRESS_SECRET;panel-seller:$BFF_IP/32:$SELLER_ADDRESS_SECRET"
  unset MIGRATION_DATABASE_URL OPS_SUPERUSER_DATABASE_URL STRIPE_TEST_PUBLISHABLE_KEY
  APP_ROLE=api PORT=3000 nohup node apps/api/dist/main > "$LOGS/api.log" 2>&1 &
  APP_ROLE=worker PORT=3100 DATABASE_URL="$WORKER_URL" nohup node apps/api/dist/main > "$LOGS/worker.log" 2>&1 &
)
wait_ready http://localhost:3000/health/ready API 90 "$LOGS/api.log"

echo "[4/7] Operational test data (ci profile)"
node scripts/ops-data/index.mjs --profile ci

SELLER_ORIGIN=http://seller.localhost:3001
echo "[5/7] Buyer site (production build) on $STOREFRONT_ORIGIN"
(
  cd apps/web
  unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET FAKE_TEST_FLEET_WEBHOOK_SECRET PROMOTIONS_CODE_PEPPER MIGRATION_DATABASE_URL \
    OPS_SUPERUSER_DATABASE_URL DATABASE_URL
  export NODE_ENV=production PORT=3003 API_BASE_URL="http://$BFF_IP:3000"
  export BFF_CLIENT_ADDRESS_KEY_ID=storefront BFF_CLIENT_ADDRESS_SECRET="$STOREFRONT_ADDRESS_SECRET"
  export SELLER_SIGN_IN_URLS="AU=$SELLER_ORIGIN/sign-in"
  export STOREFRONT_HOSTS="$STOREFRONT_ORIGIN=AU" CLIENT_ADDRESS_SOURCE=socket
  nohup node server.mjs > "../../$LOGS/web.log" 2>&1 &
)
wait_ready http://localhost:3003/ "Buyer site" 90 "$LOGS/web.log"

ADMIN_ORIGIN=http://admin.localhost:3002
echo "[6/7] Admin panel (production build) on $ADMIN_ORIGIN"
(
  cd apps/admin
  unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET FAKE_TEST_FLEET_WEBHOOK_SECRET PROMOTIONS_CODE_PEPPER MIGRATION_DATABASE_URL \
    OPS_SUPERUSER_DATABASE_URL DATABASE_URL
  export NODE_ENV=production PORT=3002 API_BASE_URL=http://localhost:3000
  export PANEL_HOSTS="$ADMIN_ORIGIN=AU" PANEL_PASSWORD_LENGTH=15-128 PANEL_MARKET_NAME=Australia
  export PANEL_LOCALE=en-AU PANEL_SUPPORT_EMAIL=support@example.com CLIENT_ADDRESS_SOURCE=socket
  nohup node server.mjs > "../../$LOGS/admin.log" 2>&1 &
)
wait_ready "$ADMIN_ORIGIN/sign-in" "Admin panel" 90 "$LOGS/admin.log"

echo "[7/7] Seller panel (production build) on $SELLER_ORIGIN"
(
  cd apps/seller
  unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET FAKE_TEST_FLEET_WEBHOOK_SECRET PROMOTIONS_CODE_PEPPER MIGRATION_DATABASE_URL \
    OPS_SUPERUSER_DATABASE_URL DATABASE_URL
  export NODE_ENV=production PORT=3001 API_BASE_URL="http://$BFF_IP:3000"
  export BFF_CLIENT_ADDRESS_KEY_ID=panel-seller BFF_CLIENT_ADDRESS_SECRET="$SELLER_ADDRESS_SECRET"
  export PANEL_HOSTS="$SELLER_ORIGIN=AU" PANEL_PASSWORD_LENGTH=15-128 PANEL_MARKET_NAME=Australia
  export PANEL_LOCALE=en-AU PANEL_SUPPORT_EMAIL=support@example.com CLIENT_ADDRESS_SOURCE=socket
  nohup node server.mjs > "../../$LOGS/seller.log" 2>&1 &
)
wait_ready "$SELLER_ORIGIN/sign-in" "Seller panel" 90 "$LOGS/seller.log"
echo "Stack ready."
