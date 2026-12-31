import { existsSync } from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../../..');

/**
 * A variable from the environment or, for local development, from the repository's `.env`.
 * The tests read the database URLs here only; the application under test gets its
 * configuration from an explicit object (docs/design/data/platform.md 10.7, AppConfig).
 */
function fromEnvironment(
  name: 'DATABASE_URL' | 'MIGRATION_DATABASE_URL' | 'WORKER_DATABASE_URL',
  role: string,
): string {
  const envFile = path.join(REPO_ROOT, '.env');
  if (!process.env[name] && existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env[name];
  if (!url) {
    throw new Error(
      `${name} (${role}) is required for database tests. Start the services with ` +
        '`docker compose up -d` and copy .env.example to .env.',
    );
  }
  return url;
}

/** The migration role's URL: it creates, migrates and drops the throwaway database. */
export function migrationDatabaseUrl(): string {
  return fromEnvironment('MIGRATION_DATABASE_URL', 'the migration role');
}

/** The application login's URL; setup keeps its credentials and swaps the database name. */
export function applicationDatabaseUrl(): string {
  return fromEnvironment('DATABASE_URL', 'the application login');
}

/** The worker's login (`mondapac_worker_login`), which alone may insert audit seals (11.6). */
export function workerDatabaseUrl(): string {
  return fromEnvironment('WORKER_DATABASE_URL', "the worker's login");
}

/** `url`, one of the application's test databases, opened with the worker's login instead. */
export function asWorkerLogin(url: string): string {
  const worker = new URL(workerDatabaseUrl());
  const result = new URL(url);
  result.username = worker.username;
  result.password = worker.password;
  return result.toString();
}

/** The login of the operator commands, as `scripts/db/bootstrap-dev.sql` makes it. */
export function asOperatorLogin(url: string): string {
  const result = new URL(url);
  result.username = 'mondapac_operator_login';
  result.password = 'mondapac_operator_login';
  return result.toString();
}

function exported(
  name:
    | 'TEST_DATABASE_URL'
    | 'TEST_OWNER_DATABASE_URL'
    | 'TEST_LOCKING_DATABASE_URL'
    | 'TEST_LOCKING_OWNER_DATABASE_URL'
    | 'TEST_RELAY_DATABASE_URL'
    | 'TEST_DELIVERY_DATABASE_URL'
    | 'TEST_MAIL_DATABASE_URL'
    | 'TEST_SELLER_DATABASE_URL'
    | 'TEST_SELLER_FILES_DATABASE_URL'
    | 'TEST_SELLER_FILES_OWNER_DATABASE_URL'
    | 'TEST_SELLER_SUBMIT_DATABASE_URL'
    | 'TEST_SELLER_SUBMIT_OWNER_DATABASE_URL'
    | 'TEST_PASSWORD_DATABASE_URL'
    | 'TEST_INVENTORY_DATABASE_URL'
    | 'TEST_INVENTORY_OWNER_DATABASE_URL'
    | 'TEST_AUDIT_DATABASE_URL'
    | 'TEST_AUDIT_OWNER_DATABASE_URL'
    | 'TEST_ADMIN_TEAM_DATABASE_URL'
    | 'TEST_PEOPLE_REVIEW_DATABASE_URL'
    | 'TEST_ROLE_EDITOR_DATABASE_URL'
    | 'TEST_CERTIFICATION_DATABASE_URL'
    | 'TEST_CERTIFICATION_OWNER_DATABASE_URL'
    | 'TEST_CATALOG_CLAIMS_DATABASE_URL'
    | 'TEST_CATALOG_CLAIMS_OWNER_DATABASE_URL'
    | 'TEST_CLAIM_FACTS_DATABASE_URL'
    | 'TEST_CLAIM_FACTS_OWNER_DATABASE_URL'
    | 'TEST_CERT_SEED_DATABASE_URL'
    | 'TEST_CERT_SEED_OWNER_DATABASE_URL'
    | 'TEST_CATALOG_REVISIONS_DATABASE_URL'
    | 'TEST_CATALOG_REVISIONS_OWNER_DATABASE_URL'
    | 'TEST_CATALOG_ATTRIBUTES_DATABASE_URL'
    | 'TEST_CATALOG_ATTRIBUTES_OWNER_DATABASE_URL'
    | 'TEST_PRICING_CONSTRAINTS_DATABASE_URL'
    | 'TEST_PRICING_CONSTRAINTS_OWNER_DATABASE_URL'
    | 'TEST_CERT_CLAIMS_CORE_DATABASE_URL'
    | 'TEST_CERT_CLAIMS_CORE_OWNER_DATABASE_URL'
    | 'TEST_STORE_PROFILE_DATABASE_URL'
    | 'TEST_STORE_PROFILE_OWNER_DATABASE_URL'
    | 'TEST_CERTIFIED_CATEGORIES_DATABASE_URL'
    | 'TEST_CERTIFIED_CATEGORIES_OWNER_DATABASE_URL'
    | 'TEST_DASHBOARD_SELLER_TASKS_DATABASE_URL'
    | 'TEST_REVIEWS_CORE_DATABASE_URL'
    | 'TEST_REVIEWS_CORE_OWNER_DATABASE_URL'
    | 'TEST_WALLET_SWITCH_DATABASE_URL'
    | 'TEST_CHECKOUT_CREDIT_DATABASE_URL'
    | 'TEST_WALLET_SWITCH_OWNER_DATABASE_URL'
    | 'TEST_WALLET_CREDIT_DATABASE_URL'
    | 'TEST_WALLET_CREDIT_OWNER_DATABASE_URL'
    | 'TEST_ORDERING_REFUNDS_DATABASE_URL'
    | 'TEST_PAYOUT_HOLDS_DATABASE_URL'
    | 'TEST_PAYOUT_HOLDS_OWNER_DATABASE_URL'
    | 'TEST_PAYOUT_RUN_DATABASE_URL'
    | 'TEST_PAYOUT_RUN_OWNER_DATABASE_URL'
    | 'TEST_DISPUTES_DATABASE_URL'
    | 'TEST_DISPUTES_OWNER_DATABASE_URL'
    | 'TEST_SELLERS_LIST_DATABASE_URL'
    | 'TEST_SELLERS_LIST_OWNER_DATABASE_URL'
    | 'TEST_ORDERING_ORDERS_DATABASE_URL'
    | 'TEST_ORDERING_ORDERS_OWNER_DATABASE_URL'
    | 'TEST_ORDERING_REPORTING_READS_DATABASE_URL'
    | 'TEST_ORDERING_SHIPMENTS_DATABASE_URL'
    | 'TEST_DASHBOARD_PAYMENTS_QUEUE_DATABASE_URL'
    | 'TEST_SEARCH_DOCUMENTS_DATABASE_URL'
    | 'TEST_SEARCH_FILTERS_DATABASE_URL'
    | 'TEST_SEARCH_RATINGS_DATABASE_URL'
    | 'TEST_REPORTING_FACTS_DATABASE_URL'
    | 'TEST_REPORTING_FACTS_OWNER_DATABASE_URL'
    | 'TEST_REPORTING_LEDGER_DATABASE_URL'
    | 'TEST_REPORTING_LEDGER_OWNER_DATABASE_URL'
    | 'TEST_REPORTING_WORKER_DATABASE_URL'
    | 'TEST_REPORTING_WORKER_OWNER_DATABASE_URL'
    | 'TEST_REPORTING_ADMIN_KPI_DATABASE_URL'
    | 'TEST_REPORTING_SELLER_KPIS_DATABASE_URL'
    | 'TEST_CATALOG_TREE_DATABASE_URL'
    | 'TEST_CATALOG_TREE_OWNER_DATABASE_URL'
    | 'TEST_BUYER_FIRST_DATABASE_URL'
    | 'TEST_BUYER_FIRST_OWNER_DATABASE_URL'
    | 'TEST_ABANDONED_CARTS_DATABASE_URL'
    | 'TEST_ABANDONED_CARTS_OWNER_DATABASE_URL'
    | 'TEST_FEATURE_SET_CREATE_DATABASE_URL'
    | 'TEST_CUSTOMER_RULE_GROUPS_DATABASE_URL'
    | 'TEST_ACCOUNT_DELETION_DATABASE_URL'
    | 'TEST_SELLER_PURGE_DATABASE_URL'
    | 'TEST_SELLER_PURGE_OWNER_DATABASE_URL'
    | 'TEST_NET_REVENUE_SYNC_DATABASE_URL'
    | 'TEST_PRODUCT_PAIRS_DATABASE_URL'
    | 'TEST_PRODUCT_PAIRS_OWNER_DATABASE_URL'
    | 'TEST_PROMOTIONS_CORE_DATABASE_URL'
    | 'TEST_PROMOTIONS_CORE_OWNER_DATABASE_URL'
    | 'TEST_PROMOTIONS_REDEMPTIONS_DATABASE_URL'
    | 'TEST_PROMOTIONS_REDEMPTIONS_OWNER_DATABASE_URL'
    | 'TEST_REFERRAL_PROGRAM_DATABASE_URL'
    | 'TEST_REFERRAL_PROGRAM_OWNER_DATABASE_URL',
): string {
  const url = process.env[name];
  if (!url) {
    throw new Error(`${name} is not set: database tests must run via jest.db.config.cjs`);
  }
  return url;
}

/** The throwaway database of this run, as the application login (`mondapac_app`). */
export function testDatabaseUrl(): string {
  return exported('TEST_DATABASE_URL');
}

/** The throwaway database of this run, as its owner (the migration role). */
export function ownerTestDatabaseUrl(): string {
  return exported('TEST_OWNER_DATABASE_URL');
}

/**
 * The copy of the run database that unit-of-work.db-spec.ts locks and adds test-only
 * triggers to (global-setup.ts), as the application login and as its owner.
 */
export function lockingTestDatabaseUrl(): string {
  return exported('TEST_LOCKING_DATABASE_URL');
}

export function lockingOwnerTestDatabaseUrl(): string {
  return exported('TEST_LOCKING_OWNER_DATABASE_URL');
}

/**
 * The copy of the run database that relay.db-spec.ts relays and starts a worker on
 * (global-setup.ts), as the application login: no other file's outbox rows live there.
 */
export function relayTestDatabaseUrl(): string {
  return exported('TEST_RELAY_DATABASE_URL');
}

/**
 * The copy of the run database that event-delivery.db-spec.ts relays and dispatches on
 * (global-setup.ts), as the application login: no other file's outbox or delivery rows live there.
 */
export function deliveryTestDatabaseUrl(): string {
  return exported('TEST_DELIVERY_DATABASE_URL');
}

/** The copy that email-verification.db-spec.ts relays and dispatches on, likewise. */
export function mailTestDatabaseUrl(): string {
  return exported('TEST_MAIL_DATABASE_URL');
}

/** The copy that seller-account.db-spec.ts relays and dispatches on, likewise. */
export function sellerTestDatabaseUrl(): string {
  return exported('TEST_SELLER_DATABASE_URL');
}

/**
 * The copy that sellers-files.db-spec.ts relays and dispatches on, likewise, as the application
 * login and as its owner (the owner removes a file to rehearse the backfill).
 */
export function sellerFilesTestDatabaseUrl(): string {
  return exported('TEST_SELLER_FILES_DATABASE_URL');
}

export function sellerFilesOwnerTestDatabaseUrl(): string {
  return exported('TEST_SELLER_FILES_OWNER_DATABASE_URL');
}

/**
 * The copy that sellers-submit.db-spec.ts relays and dispatches on, likewise, as the application
 * login and as its owner (the owner writes an approved revision and sets identity's state).
 */
export function sellerSubmitTestDatabaseUrl(): string {
  return exported('TEST_SELLER_SUBMIT_DATABASE_URL');
}

export function sellerSubmitOwnerTestDatabaseUrl(): string {
  return exported('TEST_SELLER_SUBMIT_OWNER_DATABASE_URL');
}

/** The copy that password-reset.db-spec.ts relays and dispatches on, likewise. */
export function passwordTestDatabaseUrl(): string {
  return exported('TEST_PASSWORD_DATABASE_URL');
}

/**
 * The copy that inventory-sources.db-spec.ts relays and dispatches on, likewise, as the
 * application login and as its owner (the owner writes the identity event under test).
 */
export function inventoryTestDatabaseUrl(): string {
  return exported('TEST_INVENTORY_DATABASE_URL');
}

export function inventoryOwnerTestDatabaseUrl(): string {
  return exported('TEST_INVENTORY_OWNER_DATABASE_URL');
}

/**
 * The copy that platform-audit-chain.db-spec.ts seals, tampers with and resets, as the
 * application login and as its owner (the owner tampers and resets with the triggers off).
 */
export function auditTestDatabaseUrl(): string {
  return exported('TEST_AUDIT_DATABASE_URL');
}

export function auditOwnerTestDatabaseUrl(): string {
  return exported('TEST_AUDIT_OWNER_DATABASE_URL');
}

/**
 * The copy that admin-roles.db-spec.ts changes admin roles and statuses on, as the application
 * login: the HF8 count of active Platform Administrators sees no other file's admins.
 */
export function adminTeamTestDatabaseUrl(): string {
  return exported('TEST_ADMIN_TEAM_DATABASE_URL');
}

/**
 * The copy that people-review.db-spec.ts runs its SERIALIZABLE role and account changes on
 * (global-setup.ts): no other file's unit conflicts with them there.
 */
export function peopleReviewTestDatabaseUrl(): string {
  return exported('TEST_PEOPLE_REVIEW_DATABASE_URL');
}

/** The same for role-editor.db-spec.ts (global-setup.ts). */
export function roleEditorTestDatabaseUrl(): string {
  return exported('TEST_ROLE_EDITOR_DATABASE_URL');
}

export { REPO_ROOT };

/**
 * The copy that certification-published-types-reader.db-spec.ts reads whole Markets on, as the
 * application login and as its owner.
 */
export function certificationTestDatabaseUrl(): string {
  return exported('TEST_CERTIFICATION_DATABASE_URL');
}

export function certificationOwnerTestDatabaseUrl(): string {
  return exported('TEST_CERTIFICATION_OWNER_DATABASE_URL');
}

/**
 * The copy that catalog-claim-text-real-facade.db-spec.ts seeds a claim vocabulary on (the real
 * certification reader reads whole Markets), as the application login and as its owner.
 */
export function catalogClaimsTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_CLAIMS_DATABASE_URL');
}

export function catalogClaimsOwnerTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_CLAIMS_OWNER_DATABASE_URL');
}

/**
 * The copy that certification-claim-facts-reader.db-spec.ts seeds types, certificates and faults
 * on, as the application login and as its owner.
 */
export function claimFactsTestDatabaseUrl(): string {
  return exported('TEST_CLAIM_FACTS_DATABASE_URL');
}

export function claimFactsOwnerTestDatabaseUrl(): string {
  return exported('TEST_CLAIM_FACTS_OWNER_DATABASE_URL');
}

/** The copy that certification-seed.db-spec.ts runs the type seed on, as the application login. */
export function certSeedTestDatabaseUrl(): string {
  return exported('TEST_CERT_SEED_DATABASE_URL');
}

export function certSeedOwnerTestDatabaseUrl(): string {
  return exported('TEST_CERT_SEED_OWNER_DATABASE_URL');
}

/**
 * The copy that catalog-revisions.db-spec.ts probes the owner's TRUNCATE ... CASCADE on (global-setup.ts), as the
 * application login and as its owner: no other file writes the tables those probes lock.
 */
export function catalogRevisionsTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_REVISIONS_DATABASE_URL');
}

export function catalogRevisionsOwnerTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_REVISIONS_OWNER_DATABASE_URL');
}

/**
 * The copy that catalog-attributes.db-spec.ts probes the owner's TRUNCATE ... CASCADE on (global-setup.ts), as the
 * application login and as its owner: no other file writes the tables those probes lock.
 */
export function catalogAttributesTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_ATTRIBUTES_DATABASE_URL');
}

export function catalogAttributesOwnerTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_ATTRIBUTES_OWNER_DATABASE_URL');
}

/**
 * The copy that pricing-constraints.db-spec.ts probes the owner's TRUNCATE ... CASCADE on (global-setup.ts), as the
 * application login and as its owner: no other file writes the tables those probes lock.
 */
export function pricingConstraintsTestDatabaseUrl(): string {
  return exported('TEST_PRICING_CONSTRAINTS_DATABASE_URL');
}

export function pricingConstraintsOwnerTestDatabaseUrl(): string {
  return exported('TEST_PRICING_CONSTRAINTS_OWNER_DATABASE_URL');
}

/**
 * The copy that certification-claims-core.db-spec.ts (and the types registry suite it runs) probes
 * the owner's TRUNCATE ... CASCADE on (global-setup.ts), as the application login and as its owner:
 * no other file writes the certification tables those probes lock.
 */
export function certClaimsCoreTestDatabaseUrl(): string {
  return exported('TEST_CERT_CLAIMS_CORE_DATABASE_URL');
}

export function certClaimsCoreOwnerTestDatabaseUrl(): string {
  return exported('TEST_CERT_CLAIMS_CORE_OWNER_DATABASE_URL');
}

/**
 * The copy that sellers-store-profile-http.db-spec.ts runs the whole application on (a published
 * claim-term vocabulary per Market, relayed events), as the application login and as its owner.
 */
export function storeProfileTestDatabaseUrl(): string {
  return exported('TEST_STORE_PROFILE_DATABASE_URL');
}

export function storeProfileOwnerTestDatabaseUrl(): string {
  return exported('TEST_STORE_PROFILE_OWNER_DATABASE_URL');
}

/**
 * The copy that certification-certified-categories.db-spec.ts reads whole Markets of policy rows
 * in (global-setup.ts), as the application login and as its owner.
 */
export function certifiedCategoriesTestDatabaseUrl(): string {
  return exported('TEST_CERTIFIED_CATEGORIES_DATABASE_URL');
}

export function certifiedCategoriesOwnerTestDatabaseUrl(): string {
  return exported('TEST_CERTIFIED_CATEGORIES_OWNER_DATABASE_URL');
}

/**
 * The copy that dashboard-seller-tasks.db-spec.ts compares the review queue counts of whole Markets
 * on (global-setup.ts): no other file's review lives there.
 */
export function dashboardSellerTasksTestDatabaseUrl(): string {
  return exported('TEST_DASHBOARD_SELLER_TASKS_DATABASE_URL');
}

/**
 * The copy that reviews-core.db-spec.ts compares the published review counts of whole Markets on
 * (global-setup.ts), as the application login and as its owner.
 */
export function reviewsCoreTestDatabaseUrl(): string {
  return exported('TEST_REVIEWS_CORE_DATABASE_URL');
}

export function reviewsCoreOwnerTestDatabaseUrl(): string {
  return exported('TEST_REVIEWS_CORE_OWNER_DATABASE_URL');
}

/**
 * The copy that admin-step-up.db-spec.ts moves each Market's wallet switch on, as the application
 * login and as its owner (the owner resets the switch between cases): wallet-ledger.db-spec.ts
 * never meets a switch it did not set.
 */
export function walletSwitchTestDatabaseUrl(): string {
  return exported('TEST_WALLET_SWITCH_DATABASE_URL');
}

export function walletSwitchOwnerTestDatabaseUrl(): string {
  return exported('TEST_WALLET_SWITCH_OWNER_DATABASE_URL');
}

/**
 * The copy that wallet-admin-credit.db-spec.ts issues admin credit on and moves each Market's
 * wallet switch on, as the application login and as its owner.
 */
export function walletCreditTestDatabaseUrl(): string {
  return exported('TEST_WALLET_CREDIT_DATABASE_URL');
}

export function walletCreditOwnerTestDatabaseUrl(): string {
  return exported('TEST_WALLET_CREDIT_OWNER_DATABASE_URL');
}

/**
 * The copy that ordering-refunds.db-spec.ts writes its orders and runs the Market-wide ledger
 * steps on (global-setup.ts), as the application login: no other file's orders live there.
 */
export function orderingRefundsTestDatabaseUrl(): string {
  return exported('TEST_ORDERING_REFUNDS_DATABASE_URL');
}

/**
 * The copy that commission-payouts-terms-holds.db-spec.ts runs on (global-setup.ts), as the
 * application login: it relays and dispatches identity's seller-access events there.
 */
export function payoutHoldsTestDatabaseUrl(): string {
  return exported('TEST_PAYOUT_HOLDS_DATABASE_URL');
}

export function payoutHoldsOwnerTestDatabaseUrl(): string {
  return exported('TEST_PAYOUT_HOLDS_OWNER_DATABASE_URL');
}

/**
 * The copy that commission-payouts-payouts.db-spec.ts runs on (global-setup.ts), as the
 * application login and as its owner: the payout run reads every due cursor of a Market there.
 */
export function payoutRunTestDatabaseUrl(): string {
  return exported('TEST_PAYOUT_RUN_DATABASE_URL');
}

export function payoutRunOwnerTestDatabaseUrl(): string {
  return exported('TEST_PAYOUT_RUN_OWNER_DATABASE_URL');
}

/**
 * The copy that commission-payouts-disputes.db-spec.ts runs on (global-setup.ts), as the
 * application login and as its owner: it relays and dispatches payments' dispute events there.
 */
export function disputesTestDatabaseUrl(): string {
  return exported('TEST_DISPUTES_DATABASE_URL');
}

export function disputesOwnerTestDatabaseUrl(): string {
  return exported('TEST_DISPUTES_OWNER_DATABASE_URL');
}

/**
 * The copy that sellers-list.db-spec.ts makes seller files and counts the tabs of whole Markets
 * on (global-setup.ts), as the application login and as its owner (the owner patches the files).
 */
export function sellersListTestDatabaseUrl(): string {
  return exported('TEST_SELLERS_LIST_DATABASE_URL');
}

export function sellersListOwnerTestDatabaseUrl(): string {
  return exported('TEST_SELLERS_LIST_OWNER_DATABASE_URL');
}

/**
 * The copy that ordering-order-repository.db-spec.ts writes orders and counts the orders of whole
 * Markets on (global-setup.ts), as the application login and as its owner (the CHECK probes).
 */
export function orderingOrdersTestDatabaseUrl(): string {
  return exported('TEST_ORDERING_ORDERS_DATABASE_URL');
}

/**
 * The copy of the run database that dashboard-payments-queue-counts.db-spec.ts counts in
 * (global-setup.ts): the work-queue readers count the whole Market, so no other file's rows
 * may be there.
 */
export function dashboardPaymentsQueueTestDatabaseUrl(): string {
  return exported('TEST_DASHBOARD_PAYMENTS_QUEUE_DATABASE_URL');
}

export function orderingOrdersOwnerTestDatabaseUrl(): string {
  return exported('TEST_ORDERING_ORDERS_OWNER_DATABASE_URL');
}

/**
 * The copy that ordering-reporting-reads.db-spec.ts pages the captured payments of whole Markets on
 * (global-setup.ts): no other file's order lives there.
 */
export function orderingReportingReadsTestDatabaseUrl(): string {
  return exported('TEST_ORDERING_REPORTING_READS_DATABASE_URL');
}

/**
 * The copy that ordering-shipment-list.db-spec.ts compares the stage counts of whole Markets on
 * (global-setup.ts): no other file's order lives there.
 */
export function orderingShipmentsTestDatabaseUrl(): string {
  return exported('TEST_ORDERING_SHIPMENTS_DATABASE_URL');
}

/**
 * The copy that search-offer-documents.db-spec.ts runs on (global-setup.ts): it empties whole search tables, so no other file's
 * search documents live there.
 */
export function searchDocumentsTestDatabaseUrl(): string {
  return exported('TEST_SEARCH_DOCUMENTS_DATABASE_URL');
}

/**
 * The copy that search-attribute-filters.db-spec.ts runs on (global-setup.ts): it empties whole search tables, so no other file's
 * search documents live there.
 */
export function searchFiltersTestDatabaseUrl(): string {
  return exported('TEST_SEARCH_FILTERS_DATABASE_URL');
}

/**
 * The copy that search-product-ratings.db-spec.ts runs on (global-setup.ts): it empties whole search tables, so no other file's
 * search documents live there.
 */
export function searchRatingsTestDatabaseUrl(): string {
  return exported('TEST_SEARCH_RATINGS_DATABASE_URL');
}

/**
 * The copy that reporting-facts.db-spec.ts records reporting facts and rollups on in SERIALIZABLE units
 * (global-setup.ts), as the application login and as its owner: no other file's unit meets its
 * predicate locks on the reporting tables.
 */
export function reportingFactsTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_FACTS_DATABASE_URL');
}

export function reportingFactsOwnerTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_FACTS_OWNER_DATABASE_URL');
}

/**
 * The copy that reporting-ledger.db-spec.ts records reporting facts and rollups on in SERIALIZABLE units
 * (global-setup.ts), as the application login and as its owner: no other file's unit meets its
 * predicate locks on the reporting tables.
 */
export function reportingLedgerTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_LEDGER_DATABASE_URL');
}

export function reportingLedgerOwnerTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_LEDGER_OWNER_DATABASE_URL');
}

/**
 * The copy that reporting-worker.db-spec.ts records reporting facts and rollups on in SERIALIZABLE units
 * (global-setup.ts), as the application login and as its owner: no other file's unit meets its
 * predicate locks on the reporting tables.
 */
export function reportingWorkerTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_WORKER_DATABASE_URL');
}

export function reportingWorkerOwnerTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_WORKER_OWNER_DATABASE_URL');
}

/**
 * The copy that reporting-admin-kpi.db-spec.ts records reporting facts and rollups on in SERIALIZABLE units
 * (global-setup.ts), as the application login: no other file's unit meets its
 * predicate locks on the reporting tables.
 */
export function reportingAdminKpiTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_ADMIN_KPI_DATABASE_URL');
}

/**
 * The copy that reporting-seller-kpis.db-spec.ts records reporting facts and rollups on in SERIALIZABLE units
 * (global-setup.ts), as the application login: no other file's unit meets its
 * predicate locks on the reporting tables.
 */
export function reportingSellerKpisTestDatabaseUrl(): string {
  return exported('TEST_REPORTING_SELLER_KPIS_DATABASE_URL');
}

/**
 * The copy that catalog-category-tree.db-spec.ts seeds the Market tree on and counts the categories
 * and events of whole Markets on (global-setup.ts), as the application login and as its owner.
 */
export function catalogTreeTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_TREE_DATABASE_URL');
}

export function catalogTreeOwnerTestDatabaseUrl(): string {
  return exported('TEST_CATALOG_TREE_OWNER_DATABASE_URL');
}

/**
 * The copy that ordering-buyer-first.db-spec.ts confirms payments on and runs the buyer-first
 * history backfill again on (global-setup.ts), as the application login and as its owner.
 */
export function buyerFirstTestDatabaseUrl(): string {
  return exported('TEST_BUYER_FIRST_DATABASE_URL');
}

export function buyerFirstOwnerTestDatabaseUrl(): string {
  return exported('TEST_BUYER_FIRST_OWNER_DATABASE_URL');
}

/**
 * The copy that reporting-abandoned-carts.db-spec.ts counts the abandoned carts of whole Markets on
 * (global-setup.ts), as the application login and as its owner.
 */
export function abandonedCartsTestDatabaseUrl(): string {
  return exported('TEST_ABANDONED_CARTS_DATABASE_URL');
}

export function abandonedCartsOwnerTestDatabaseUrl(): string {
  return exported('TEST_ABANDONED_CARTS_OWNER_DATABASE_URL');
}

/**
 * The copy that catalog-feature-set-create-http.db-spec.ts turns the review of area catalogue off
 * and on in (global-setup.ts), as the application login.
 */
export function featureSetCreateTestDatabaseUrl(): string {
  return exported('TEST_FEATURE_SET_CREATE_DATABASE_URL');
}

/**
 * The copy that reporting-net-revenue-sync.db-spec.ts checks and backfills the net revenue of whole
 * Markets on (global-setup.ts), as the application login: the check reads every order that does not
 * count yet, and the backfill's progress is one row per Market.
 */
export function netRevenueSyncTestDatabaseUrl(): string {
  return exported('TEST_NET_REVENUE_SYNC_DATABASE_URL');
}

/**
 * The copy that ordering-product-pairs.db-spec.ts rebuilds a Market's product pairs on
 * (global-setup.ts), as the application login and as its owner: the rebuild reads every paid order
 * of the Market, so no other file's orders may be there.
 */
export function productPairsTestDatabaseUrl(): string {
  return exported('TEST_PRODUCT_PAIRS_DATABASE_URL');
}

export function productPairsOwnerTestDatabaseUrl(): string {
  return exported('TEST_PRODUCT_PAIRS_OWNER_DATABASE_URL');
}

/**
 * The copy that promotions-core.db-spec.ts starts automatic discounts and probes the owner's
 * TRUNCATE ... CASCADE on (global-setup.ts), as the application login and as its owner.
 */
export function promotionsCoreTestDatabaseUrl(): string {
  return exported('TEST_PROMOTIONS_CORE_DATABASE_URL');
}

export function promotionsCoreOwnerTestDatabaseUrl(): string {
  return exported('TEST_PROMOTIONS_CORE_OWNER_DATABASE_URL');
}

/**
 * The copy that promotions-redemptions.db-spec.ts prices and redeems its orders on (global-setup.ts),
 * as the application login and as its owner: no other file's discount goes live between the two.
 */
export function promotionsRedemptionsTestDatabaseUrl(): string {
  return exported('TEST_PROMOTIONS_REDEMPTIONS_DATABASE_URL');
}

export function promotionsRedemptionsOwnerTestDatabaseUrl(): string {
  return exported('TEST_PROMOTIONS_REDEMPTIONS_OWNER_DATABASE_URL');
}

/** Its own copy: publishing the Market's referral program changes what every referral is paid. */
export function referralProgramTestDatabaseUrl(): string {
  return exported('TEST_REFERRAL_PROGRAM_DATABASE_URL');
}

export function referralProgramOwnerTestDatabaseUrl(): string {
  return exported('TEST_REFERRAL_PROGRAM_OWNER_DATABASE_URL');
}

/**
 * The copy that ordering-checkout-credit.db-spec.ts pays its orders on (global-setup.ts), as the
 * application login: no other file moves its wallet switch.
 */
export function checkoutCreditTestDatabaseUrl(): string {
  return exported('TEST_CHECKOUT_CREDIT_DATABASE_URL');
}

/**
 * The copy that customers-rule-groups.db-spec.ts lists and then counts the customers of whole
 * Markets on (global-setup.ts), as the application login: no other file adds one between the two.
 */
export function customerRuleGroupsTestDatabaseUrl(): string {
  return exported('TEST_CUSTOMER_RULE_GROUPS_DATABASE_URL');
}

/**
 * The copy that customers-account-deletion.db-spec.ts lists and counts the deletion requests of
 * whole Markets on (global-setup.ts), as the application login, for the same reason.
 */
export function accountDeletionTestDatabaseUrl(): string {
  return exported('TEST_ACCOUNT_DELETION_DATABASE_URL');
}

/**
 * The copy that sellers-purge-abandoned.db-spec.ts purges whole Markets on (global-setup.ts), as the
 * application login and as its owner (the owner sets identity's state and ages rows).
 */
export function sellerPurgeTestDatabaseUrl(): string {
  return exported('TEST_SELLER_PURGE_DATABASE_URL');
}

export function sellerPurgeOwnerTestDatabaseUrl(): string {
  return exported('TEST_SELLER_PURGE_OWNER_DATABASE_URL');
}
