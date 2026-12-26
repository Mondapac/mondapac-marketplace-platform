import { Client } from 'pg';
import { migrationDatabaseUrl } from './test-database';

export default async function globalTeardown(): Promise<void> {
  const names = [
    process.env.TEST_LOCKING_DATABASE_NAME,
    process.env.TEST_RELAY_DATABASE_NAME,
    process.env.TEST_DELIVERY_DATABASE_NAME,
    process.env.TEST_MAIL_DATABASE_NAME,
    process.env.TEST_SELLER_DATABASE_NAME,
    process.env.TEST_SELLER_FILES_DATABASE_NAME,
    process.env.TEST_SELLER_SUBMIT_DATABASE_NAME,
    process.env.TEST_PASSWORD_DATABASE_NAME,
    process.env.TEST_INVENTORY_DATABASE_NAME,
    process.env.TEST_AUDIT_DATABASE_NAME,
    process.env.TEST_ADMIN_TEAM_DATABASE_NAME,
    process.env.TEST_PEOPLE_REVIEW_DATABASE_NAME,
    process.env.TEST_ROLE_EDITOR_DATABASE_NAME,
    process.env.TEST_CERTIFICATION_DATABASE_NAME,
    process.env.TEST_CATALOG_CLAIMS_DATABASE_NAME,
    process.env.TEST_CLAIM_FACTS_DATABASE_NAME,
    process.env.TEST_CERT_SEED_DATABASE_NAME,
    process.env.TEST_CATALOG_REVISIONS_DATABASE_NAME,
    process.env.TEST_CATALOG_ATTRIBUTES_DATABASE_NAME,
    process.env.TEST_PRICING_CONSTRAINTS_DATABASE_NAME,
    process.env.TEST_CERT_CLAIMS_CORE_DATABASE_NAME,
    process.env.TEST_STORE_PROFILE_DATABASE_NAME,
    process.env.TEST_CERTIFIED_CATEGORIES_DATABASE_NAME,
    process.env.TEST_DASHBOARD_SELLER_TASKS_DATABASE_NAME,
    process.env.TEST_REVIEWS_CORE_DATABASE_NAME,
    process.env.TEST_WALLET_SWITCH_DATABASE_NAME,
    process.env.TEST_CHECKOUT_CREDIT_DATABASE_NAME,
    process.env.TEST_WALLET_CREDIT_DATABASE_NAME,
    process.env.TEST_ORDERING_REFUNDS_DATABASE_NAME,
    process.env.TEST_PAYOUT_HOLDS_DATABASE_NAME,
    process.env.TEST_DISPUTES_DATABASE_NAME,
    process.env.TEST_PAYOUT_RUN_DATABASE_NAME,
    process.env.TEST_SELLERS_LIST_DATABASE_NAME,
    process.env.TEST_ORDERING_ORDERS_DATABASE_NAME,
    process.env.TEST_ORDERING_REPORTING_READS_DATABASE_NAME,
    process.env.TEST_ORDERING_SHIPMENTS_DATABASE_NAME,
    process.env.TEST_DASHBOARD_PAYMENTS_QUEUE_DATABASE_NAME,
    process.env.TEST_SEARCH_DOCUMENTS_DATABASE_NAME,
    process.env.TEST_SEARCH_FILTERS_DATABASE_NAME,
    process.env.TEST_SEARCH_RATINGS_DATABASE_NAME,
    process.env.TEST_REPORTING_FACTS_DATABASE_NAME,
    process.env.TEST_REPORTING_LEDGER_DATABASE_NAME,
    process.env.TEST_REPORTING_WORKER_DATABASE_NAME,
    process.env.TEST_REPORTING_ADMIN_KPI_DATABASE_NAME,
    process.env.TEST_REPORTING_SELLER_KPIS_DATABASE_NAME,
    process.env.TEST_CATALOG_TREE_DATABASE_NAME,
    process.env.TEST_BUYER_FIRST_DATABASE_NAME,
    process.env.TEST_ABANDONED_CARTS_DATABASE_NAME,
    process.env.TEST_FEATURE_SET_CREATE_DATABASE_NAME,
    process.env.TEST_PRODUCT_PAIRS_DATABASE_NAME,
    process.env.TEST_NET_REVENUE_SYNC_DATABASE_NAME,
    process.env.TEST_PROMOTIONS_CORE_DATABASE_NAME,
    process.env.TEST_PROMOTIONS_REDEMPTIONS_DATABASE_NAME,
    process.env.TEST_REFERRAL_PROGRAM_DATABASE_NAME,
    process.env.TEST_CUSTOMER_RULE_GROUPS_DATABASE_NAME,
    process.env.TEST_ACCOUNT_DELETION_DATABASE_NAME,
    process.env.TEST_SELLER_PURGE_DATABASE_NAME,
    process.env.TEST_DATABASE_NAME,
  ].filter((name): name is string => name !== undefined && name !== '');
  if (names.length === 0) return;

  const admin = new Client({ connectionString: migrationDatabaseUrl() });
  await admin.connect();
  try {
    for (const name of names) {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
  } finally {
    await admin.end();
  }
}
