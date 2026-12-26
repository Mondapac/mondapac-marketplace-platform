import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { applicationDatabaseUrl, migrationDatabaseUrl, REPO_ROOT } from './test-database';

/**
 * Creates a fresh database for this run as the migration role and applies all migrations to
 * it. Tests never clean tables (the audit log is append-only by design); the whole database
 * is dropped in global teardown instead. Two URLs of it are exported: the application login
 * and the owner (docs/design/data/platform.md 10.4).
 */
export default async function globalSetup(): Promise<void> {
  const name = `mondapac_test_${randomBytes(6).toString('hex')}`;
  const ownerUrl = new URL(migrationDatabaseUrl());
  ownerUrl.pathname = `/${name}`;
  const applicationUrl = new URL(applicationDatabaseUrl());
  applicationUrl.pathname = `/${name}`;

  const admin = new Client({ connectionString: migrationDatabaseUrl() });
  await admin.connect();
  try {
    // A migration that needs a superuser must fail here, not in production (10.1).
    const { rows } = await admin.query<{ rolsuper: boolean }>(
      'SELECT rolsuper FROM pg_roles WHERE rolname = current_user',
    );
    if (rows[0]?.rolsuper !== false) {
      throw new Error(
        'MIGRATION_DATABASE_URL connects as a superuser; it must name the migration role ' +
          '(see .env.example and scripts/db/bootstrap-dev.sql).',
      );
    }
    await admin.query(`CREATE DATABASE "${name}"`);
    // Recorded at once, so that the teardown drops it even if a statement below fails.
    process.env.TEST_DATABASE_NAME = name;
    // A new database gets the default ACL, not its template's (10.7).
    await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO "mondapac_app"`);
    await commitWithoutDiskWait(admin, name);
  } finally {
    await admin.end();
  }

  process.env.TEST_DATABASE_URL = applicationUrl.toString();
  process.env.TEST_OWNER_DATABASE_URL = ownerUrl.toString();

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: REPO_ROOT,
    env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl.toString() },
    stdio: ['ignore', 'ignore', 'inherit'],
    shell: process.platform === 'win32',
  });

  await createCopy(name, 'LOCKING');
  await createCopy(name, 'RELAY');
  await createCopy(name, 'DELIVERY');
  await createCopy(name, 'MAIL');
  await createCopy(name, 'SELLER');
  await createCopy(name, 'SELLER_FILES');
  await createCopy(name, 'SELLER_SUBMIT');
  await createCopy(name, 'PASSWORD');
  await createCopy(name, 'INVENTORY');
  await createCopy(name, 'AUDIT');
  await createCopy(name, 'ADMIN_TEAM');
  await createCopy(name, 'PEOPLE_REVIEW');
  await createCopy(name, 'ROLE_EDITOR');
  await createCopy(name, 'CERTIFICATION');
  await createCopy(name, 'CATALOG_CLAIMS');
  await createCopy(name, 'CLAIM_FACTS');
  await createCopy(name, 'CERT_SEED');
  await createCopy(name, 'CATALOG_REVISIONS');
  await createCopy(name, 'CATALOG_ATTRIBUTES');
  await createCopy(name, 'PRICING_CONSTRAINTS');
  await createCopy(name, 'CERT_CLAIMS_CORE');
  await createCopy(name, 'STORE_PROFILE');
  await createCopy(name, 'CERTIFIED_CATEGORIES');
  await createCopy(name, 'DASHBOARD_SELLER_TASKS');
  await createCopy(name, 'REVIEWS_CORE');
  await createCopy(name, 'WALLET_SWITCH');
  await createCopy(name, 'CHECKOUT_CREDIT');
  await createCopy(name, 'WALLET_CREDIT');
  await createCopy(name, 'ORDERING_REFUNDS');
  await createCopy(name, 'PAYOUT_HOLDS');
  await createCopy(name, 'DISPUTES');
  await createCopy(name, 'PAYOUT_RUN');
  await createCopy(name, 'SELLERS_LIST');
  await createCopy(name, 'ORDERING_ORDERS');
  await createCopy(name, 'ORDERING_REPORTING_READS');
  await createCopy(name, 'ORDERING_SHIPMENTS');
  await createCopy(name, 'DASHBOARD_PAYMENTS_QUEUE');
  await createCopy(name, 'SEARCH_DOCUMENTS');
  await createCopy(name, 'SEARCH_FILTERS');
  await createCopy(name, 'SEARCH_RATINGS');
  await createCopy(name, 'REPORTING_FACTS');
  await createCopy(name, 'REPORTING_LEDGER');
  await createCopy(name, 'REPORTING_WORKER');
  await createCopy(name, 'REPORTING_ADMIN_KPI');
  await createCopy(name, 'REPORTING_SELLER_KPIS');
  await createCopy(name, 'CATALOG_TREE');
  await createCopy(name, 'BUYER_FIRST');
  await createCopy(name, 'ABANDONED_CARTS');
  await createCopy(name, 'FEATURE_SET_CREATE');
  await createCopy(name, 'PRODUCT_PAIRS');
  await createCopy(name, 'PROMOTIONS_CORE');
  await createCopy(name, 'PROMOTIONS_REDEMPTIONS');
  await createCopy(name, 'REFERRAL_PROGRAM');
  await createCopy(name, 'NET_REVENUE_SYNC');
  await createCopy(name, 'CUSTOMER_RULE_GROUPS');
  await createCopy(name, 'ACCOUNT_DELETION');
  await createCopy(name, 'SELLER_PURGE');
}

/**
 * An ordinary commit in the databases of this run returns without waiting for the disk. A race test
 * has units that wait for a row another unit holds until its commit ends, under the role's 3 s
 * lock_timeout. The whole cluster shares one WAL, so when a flush takes longer than that, waiters of
 * unrelated spec files end with 55P03 together. That is the likely cause of two such failures within
 * 85 ms on CI (25 Dec 2026): no worker had paused, and a held flush gives the same errors.
 *
 * Locks, isolation and visibility are the same as with the default; only a crash of the server
 * could lose the last commits, and no test crashes it. A database's settings are not copied from
 * its template, so each copy sets it too. A database a spec creates itself keeps the default.
 */
async function commitWithoutDiskWait(admin: Client, name: string): Promise<void> {
  await admin.query(`ALTER DATABASE "${name}" SET synchronous_commit = off`);
}

/**
 * A copy of the migrated run database for one spec file that must not meet the others:
 * - `locking`: unit-of-work.db-spec.ts takes table locks and changes triggers on
 *   `platform.audit_log`, so no other file meets those locks, whatever the role's lock_timeout;
 * - `relay`: relay.db-spec.ts claims and marks every unpublished outbox row and starts a worker,
 *   so it never publishes a row another file wrote and still reads as unpublished;
 * - `delivery`: event-delivery.db-spec.ts relays and dispatches every pending row of a Market
 *   with test subscriptions, so it never claims a row another file wrote;
 * - `mail`: email-verification.db-spec.ts relays and dispatches identity's own events to its
 *   mail handlers, for the same reason;
 * - `seller`: seller-account.db-spec.ts relays and dispatches identity's seller events to the
 *   link and welcome mail handlers, for the same reason;
 * - `seller_files`: sellers-files.db-spec.ts relays and dispatches identity's seller events to
 *   `sellers.create-file`, for the same reason;
 * - `seller_submit`: sellers-submit.db-spec.ts relays and dispatches sellers' own submission events
 *   to `sellers.after-submission` (and identity's seller events to `sellers.create-file`), for
 *   the same reason;
 * - `password`: password-reset.db-spec.ts relays and dispatches identity's reset and change
 *   events to their mail handlers, for the same reason;
 * - `inventory`: inventory-sources.db-spec.ts relays and dispatches seller-registered events to
 *   `inventory.ensure-seller-inventory`, for the same reason;
 * - `audit`: platform-audit-chain.db-spec.ts seals every row of a Market, tampers with the chain
 *   as the owner and resets it between cases, so no other file's audit rows live there;
 * - `admin_team`: admin-roles.db-spec.ts counts every active Platform Administrator of a Market
 *   (HF8), so no other file's admin accounts live there;
 * - `people_review`, `role_editor`: the db-spec of that name changes roles and accounts in SERIALIZABLE
 *   units. On these small tables the predicate locks cover whole relations or pages, so the units of
 *   other identity files met them as false conflicts and used up the four attempts (40001, which a
 *   caller sees as 409 `conflict.retry`). Each keeps its own copy, so only its own units meet.
 * - `certification`: certification-published-types-reader.db-spec.ts reads every type of a
 *   Market, so no other file's types (drafts without terms or pointer) live there;
 * - `claim_facts`: certification-claim-facts-reader.db-spec.ts seeds types without a published
 *   revision (a fault for any read that asks for them), so it keeps its own copy;
 * - `catalog_revisions`, `catalog_attributes`, `pricing_constraints`: the spec of that name
 *   probes the owner's TRUNCATE ... CASCADE, which takes ACCESS EXCLUSIVE on every table that
 *   references the probed one, transitively (for catalog.product_revisions and
 *   catalog.attribute_family_revisions: products, variants, offers, working copies and more), one
 *   by one before the refusing trigger runs; holding some while waiting for the next deadlocked
 *   (40P01) the writers of other files, so each of these files keeps its own copy;
 *   `cert_seed`: certification-seed.db-spec.ts runs the type seed and reads whole Markets (the
 *   vocabulary), so no other file's types live there.
 * - `cert_claims_core`: certification-claims-core.db-spec.ts (with the types registry suite it
 *   runs) probes the owner's TRUNCATE ... CASCADE on the insert-only certification tables; from
 *   certification_type_revisions that reaches every table under certification_types (issuers,
 *   seller certificates, uploaded documents, issuer requests and their links), so it deadlocked
 *   (40P01) the certification writers of other files and keeps its own copy.
 * - `store_profile`: sellers-store-profile-http.db-spec.ts runs the whole application over HTTP, seeds
 *   a published claim-term vocabulary per Market and relays and dispatches sellers' and identity's
 *   events, so no other file's vocabulary or outbox rows live there.
 * - `certified_categories`: certification-certified-categories.db-spec.ts reads the policy rows of
 *   whole Markets, so no other file's policies live there;
 * - `dashboard_seller_tasks`: dashboard-seller-tasks.db-spec.ts compares the held and reported review
 *   counts of a whole Market before and after making its own reviews, while the reviews db-specs hold
 *   and report reviews in the same Market, so none of theirs lives there.
 * - `reviews_core`: reviews-core.db-spec.ts compares the published review counts of a whole Market
 *   around the real time before and after its own reviews, while the other reviews db-specs publish
 *   reviews at the real time too, so none of theirs lives there.
 * - `checkout_credit`: ordering-checkout-credit.db-spec.ts needs each Market's wallet switch active from
 *   the hold to the capture, while the wallet files move it.
 * - `wallet_switch`: admin-step-up.db-spec.ts moves each Market's wallet switch through the admin
 *   step-up, so the switch of wallet-ledger.db-spec.ts never changes under it.
 * - `wallet_credit`: wallet-admin-credit.db-spec.ts moves each Market's wallet switch (active,
 *   paused) and counts each admin's day of admin credit, so no other file's switch or credit
 *   lives there.
 * - `ordering_refunds`: ordering-refunds.db-spec.ts writes many paid orders and runs the
 *   Market-wide ledger steps (`RecordLedger`, `RecordRefundLedger`, `SettleRefunds`), so it never
 *   records another file's queued seller order or refund, and never moves the Market-wide order
 *   counts another file reads (ordering-order-repository.db-spec.ts compares them).
 * - `payout_holds`: commission-payouts-terms-holds.db-spec.ts relays and dispatches identity's
 *   seller-access events to the commission-payouts handlers, and the relay and the dispatcher claim
 *   every due row of a Market.
 * - `payout_run`: commission-payouts-payouts.db-spec.ts runs the payout run over a whole Market
 *   (it reads every due cursor and every payout in a state of it), so no other file's cursors or
 *   payouts live there.
 * - `sellers_list`: sellers-list.db-spec.ts compares the tab counts of a whole Market before and
 *   after making its own seller files, so no other file makes or submits a seller file in that
 *   Market between the two reads.
 * - `ordering_orders`: ordering-order-repository.db-spec.ts compares the order counts of whole
 *   Markets (its own and the other fixture) before and after inserting its own orders, and other
 *   files (pickup codes, paid outbox, offer pairs, storefront reads) insert and confirm orders in
 *   both Markets in parallel, so no other file's order lives there.
 * - `ordering_reporting_reads`: ordering-reporting-reads.db-spec.ts pages every captured payment of a
 *   Market in a window by order id and expects exact pages. The document, refund and shipment list
 *   specs start from the same fixed time and move their own clocks on, so their paid orders fell in
 *   the window with a later id and joined the last page. No other file's order lives there.
 * - `ordering_shipments`: ordering-shipment-list.db-spec.ts compares the Needs action count of a whole
 *   Market before and after one cancellation, so no other file flags a seller order between the two.
 * - `dashboard_payments_queue`: dashboard-payments-queue-counts.db-spec.ts counts whole-Market work
 *   queues (restricted accounts, holds, disputes, failed webhooks and payouts) and expects exact
 *   overdue numbers, while other files seed old rows in the same tables, so none live there.
 * - `search_documents`, `search_filters`, `search_ratings`: search-offer-documents, search-attribute-filters
 *   and search-product-ratings db-specs each empty whole search tables (`DELETE FROM search.offer_documents`,
 *   `search.product_ratings`) in `beforeAll`/`beforeEach` and then expect only their own rows, so one file's
 *   cleanup removed another's seeded documents (searches returned []). Each keeps its own copy.
 * - `reporting_facts`, `reporting_ledger`, `reporting_worker`, `reporting_admin_kpi`,
 *   `reporting_seller_kpis`: the reporting db-spec of that name records facts and replaces seller
 *   days in SERIALIZABLE units (the projector's isolation). Each unit reads and rewrites whole
 *   seller days of `reporting.daily_seller_sales`, `reporting.daily_category_sales` and the fact
 *   tables. On these near-empty test tables the predicate (SIREAD) locks are relation-level (a
 *   sequential scan) or cover the single index page that holds every key, so under parallel files
 *   units of different files on different sellers and days met as rw-conflicts and failed with
 *   40001 at random (each file passed alone). Each file keeps its own copy, so only its own units
 *   meet; the isolation level stays SERIALIZABLE.
 * - `catalog_tree`: catalog-category-tree.db-spec.ts runs the Market seed use case and then counts the
 *   categories and `platform-category-created` outbox events of whole Markets (AU must stay empty),
 *   while other files seed or insert categories in both Markets in parallel, so none of them lives there.
 * - `buyer_first`: ordering-buyer-first.db-spec.ts runs the history backfill of migration
 *   20261124020000 again, which reads and writes every paid order of the database, so no other
 *   file's orders live there.
 * - `abandoned_carts`: reporting-abandoned-carts.db-spec.ts counts every abandoned cart of a Market
 *   (no lower bound on the last change), while other files insert and purge carts in both Markets in
 *   parallel, so none of them lives there.
 * - `feature_set_create`: catalog-feature-set-create-http.db-spec.ts turns the review of area
 *   catalogue off for a whole Market, while other files rely on it being on (the default).
 * - `product_pairs`: ordering-product-pairs.db-spec.ts rebuilds the pairs from every paid order of a
 *   Market in the last 90 days and answers for catalog with a stand-in that takes 200 Offers at
 *   most, so no other file's orders live there.
 * - `promotions_core`: promotions-core.db-spec.ts starts automatic platform discounts for every cart
 *   of a Market, and probes the owner's TRUNCATE ... CASCADE on promotions.promotions, which locks
 *   nearly every promotions table (40P01 for the writers of other files), so it keeps its own copy;
 * - `referral_program`: promotions-referral-program.db-spec.ts publishes the referral program of the
 *   Market, which every other spec with a referral would then follow.
 * - `promotions_redemptions`: promotions-redemptions.db-spec.ts prices an order and then redeems it at
 *   that price. An automatic discount another file started between the two changed the price, so both
 *   of two racing orders were answered `promotions.quote-changed` and none took the single-use code
 *   (the right answer to a buyer). No other file's promotion is live there.
 * - `net_revenue_sync`: reporting-net-revenue-sync.db-spec.ts checks every unsettled order of a Market
 *   and moves the Market's one backfill progress row per kind, so no other file's live there.
 * - `customer_rule_groups`: customers-rule-groups.db-spec.ts lists every customer of a Market who meets
 *   a rule and then counts them, two statements that must agree, while other files add (and one
 *   deletes) customers who meet the same rules, so none of theirs lives there.
 * - `account_deletion`: customers-account-deletion.db-spec.ts compares the export ids and the status
 *   counts of every deletion request of a Market, read one after the other, while
 *   customers-read-models.db-spec.ts inserts requests in the same Market, so none of its live there.
 * - `seller_purge`: sellers-purge-abandoned.db-spec.ts purges every abandoned application of a Market
 *   half a year ahead and delivers the events of it, so no other file's sellers live there.
 * Copied before any test connects, since a template must have no other session.
 */
async function createCopy(
  template: string,
  kind:
    | 'LOCKING'
    | 'RELAY'
    | 'DELIVERY'
    | 'MAIL'
    | 'SELLER'
    | 'SELLER_FILES'
    | 'SELLER_SUBMIT'
    | 'PASSWORD'
    | 'INVENTORY'
    | 'AUDIT'
    | 'ADMIN_TEAM'
    | 'PEOPLE_REVIEW'
    | 'ROLE_EDITOR'
    | 'CERTIFICATION'
    | 'CATALOG_CLAIMS'
    | 'CLAIM_FACTS'
    | 'CERT_SEED'
    | 'CATALOG_REVISIONS'
    | 'CATALOG_ATTRIBUTES'
    | 'PRICING_CONSTRAINTS'
    | 'CERT_CLAIMS_CORE'
    | 'STORE_PROFILE'
    | 'CERTIFIED_CATEGORIES'
    | 'DASHBOARD_SELLER_TASKS'
    | 'REVIEWS_CORE'
    | 'WALLET_SWITCH'
    | 'CHECKOUT_CREDIT'
    | 'WALLET_CREDIT'
    | 'ORDERING_REFUNDS'
    | 'PAYOUT_HOLDS'
    | 'DISPUTES'
    | 'PAYOUT_RUN'
    | 'SELLERS_LIST'
    | 'ORDERING_ORDERS'
    | 'ORDERING_REPORTING_READS'
    | 'ORDERING_SHIPMENTS'
    | 'DASHBOARD_PAYMENTS_QUEUE'
    | 'SEARCH_DOCUMENTS'
    | 'SEARCH_FILTERS'
    | 'SEARCH_RATINGS'
    | 'REPORTING_FACTS'
    | 'REPORTING_LEDGER'
    | 'REPORTING_WORKER'
    | 'REPORTING_ADMIN_KPI'
    | 'REPORTING_SELLER_KPIS'
    | 'CATALOG_TREE'
    | 'BUYER_FIRST'
    | 'ABANDONED_CARTS'
    | 'FEATURE_SET_CREATE'
    | 'PRODUCT_PAIRS'
    | 'PROMOTIONS_CORE'
    | 'PROMOTIONS_REDEMPTIONS'
    | 'REFERRAL_PROGRAM'
    | 'NET_REVENUE_SYNC'
    | 'CUSTOMER_RULE_GROUPS'
    | 'ACCOUNT_DELETION'
    | 'SELLER_PURGE',
): Promise<void> {
  const name = `${template}_${kind.toLowerCase()}`;
  const admin = new Client({ connectionString: migrationDatabaseUrl() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
    // Recorded at once, so that the teardown drops the copy even if a statement below fails.
    process.env[`TEST_${kind}_DATABASE_NAME`] = name;
    await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO "mondapac_app"`);
    await commitWithoutDiskWait(admin, name);
  } finally {
    await admin.end();
  }
  const ownerUrl = new URL(migrationDatabaseUrl());
  ownerUrl.pathname = `/${name}`;
  const applicationUrl = new URL(applicationDatabaseUrl());
  applicationUrl.pathname = `/${name}`;
  process.env[`TEST_${kind}_DATABASE_URL`] = applicationUrl.toString();
  process.env[`TEST_${kind}_OWNER_DATABASE_URL`] = ownerUrl.toString();
}
