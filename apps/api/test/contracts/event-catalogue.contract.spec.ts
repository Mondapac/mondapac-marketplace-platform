import { readdirSync, readFileSync } from 'node:fs';
import { devNull } from 'node:os';
import path from 'node:path';
import { Inject, Module, type INestApplicationContext, type Provider } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import type { EventDescription } from '@mondapac/shared-kernel';
import pino from 'pino';
import { AppModule } from '../../src/app.module';
import { PAGE_LANGUAGES } from '../../src/modules/identity/domain/page-language';
import { SUPPORTED_LANGUAGE_CODES } from '../../src/modules/languages/domain/supported-languages';
import { CORE_MODULES } from '../../src/modules';
import { compareWithSnapshot, EventCatalogue } from '../../src/platform/events/event-catalogue';
import { SubscriptionRegistry } from '../../src/platform/events/event-subscriptions';
import { OUTBOX_WRITER } from '../../src/platform/events/outbox-writer';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import {
  RAW_READ_PORT,
  type RawReadPort,
} from '../../src/platform/persistence/raw-reads/raw-read-port';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { JobRegistry } from '../../src/platform/scheduler/job-registry';
import { WorkerRuntime } from '../../src/platform/worker/worker-runtime';
import { testAppConfig } from '../support/test-config';

// The contracts test of platform persistence design 5.3 and the "one module graph" of 8: the
// catalogue is built from the booted application, in both roles, and compared with the
// checked-in snapshot of every event type and its fields. A new type fails until the snapshot
// changes (so the security review sees each one); a changed field list of an existing version
// fails with "publish a new version". To accept a new type, add its entry, as the failure
// prints it, to event-catalogue.snapshot.json.

const SNAPSHOT = path.join(__dirname, 'event-catalogue.snapshot.json');
const MODULES_DIR = path.join(__dirname, '../../src/modules');

async function boot(role: 'api' | 'worker'): Promise<INestApplicationContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register({
        config: testAppConfig({ APP_ROLE: role }),
        logDestination: pino.destination(devNull),
      }),
    ],
  }).compile();
  return moduleRef.init();
}

describe('event catalogue and registries of the booted application (P 5.3, 8)', () => {
  const graphs = new Map<'api' | 'worker', INestApplicationContext>();

  beforeAll(async () => {
    for (const role of ['api', 'worker'] as const) graphs.set(role, await boot(role));
  });

  afterAll(async () => {
    for (const graph of graphs.values()) await graph.close();
  });

  it('matches the checked-in snapshot of every event type and its fields', () => {
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as EventDescription[];
    const current = graphs.get('api')!.get(EventCatalogue).snapshot();

    expect({ problems: compareWithSnapshot(current, snapshot), current }).toEqual({
      problems: [],
      current,
    });
  });

  it('names in the mail requests of a visitor exactly the languages of the platform', () => {
    // identity may not import `languages` (ADR-0018 decision 4), so it lists them itself.
    expect([...PAGE_LANGUAGES].sort()).toEqual([...SUPPORTED_LANGUAGE_CODES].sort());
  });

  it('seals the catalogue and the job registry once the application has bootstrapped', () => {
    expect(graphs.get('api')!.get(EventCatalogue).sealed).toBe(true);
    expect(() => graphs.get('api')!.get(JobRegistry).register('identity', [])).toThrow(/sealed/);
  });

  it('builds the same catalogue and the same jobs in both roles', () => {
    const api = graphs.get('api')!;
    const worker = graphs.get('worker')!;

    expect(worker.get(EventCatalogue).snapshot()).toEqual(api.get(EventCatalogue).snapshot());
    expect(worker.get(JobRegistry).names()).toEqual(api.get(JobRegistry).names());
    expect(worker.get(SubscriptionRegistry).names()).toEqual(api.get(SubscriptionRegistry).names());
  });

  it("registers identity's mail subscriptions, inventory's seller inventory, sellers' file creation and seals the registry (P 6.4)", () => {
    const subscriptions = graphs.get('worker')!.get(SubscriptionRegistry);

    expect(subscriptions.names()).toEqual([
      // Blog package 1: a seller's blog access turned off with its live posts to come down.
      'blog.pause-seller-posts',
      // Brands v2 phase 4: the result mail of a seller's brand proposal.
      'catalog.brand-proposal-mail',
      // Categories C9a: SEL-26 switched off cancels the seller's pending category proposals.
      'catalog.cancel-pending-proposals-on-revoked',
      // Diet and allergen DA2: a published revision's food facts meet the Diet review queue.
      'catalog.diet-review-intake',
      // ... and (DA2 part 4) set the "last verified" date of changed food facts.
      'catalog.food-verification-intake',
      // Seller sign-up PR 0.6b: what follows the purge of an abandoned application.
      'catalog.purge-seller-drafts',
      // Catalog slice 12: tag re-evaluation from certification events (design 5.5, 9.5);
      // certification slice 14 adds the type-wide causes, slice 15 the manufacturer endings.
      'catalog.reevaluate-on-claim-policy-changed',
      'catalog.reevaluate-on-product-certification-approved',
      'catalog.reevaluate-on-product-certification-coverage-changed',
      'catalog.reevaluate-on-product-certification-expired',
      'catalog.reevaluate-on-product-certification-revoked',
      'catalog.reevaluate-on-product-certification-suspended',
      'catalog.reevaluate-on-seller-certification-approved',
      'catalog.reevaluate-on-seller-certification-expired',
      'catalog.reevaluate-on-seller-certification-issuer-confirmed',
      'catalog.reevaluate-on-seller-certification-revoked',
      // Categories C4a: catalog reports its moved, merged and archived categories to
      // certification's backstop (C-4).
      'catalog.report-archived-category',
      'catalog.report-merged-category',
      'catalog.report-moved-category',
      'catalog.warn-offer-owners-of-expiry',
      'certification.approved-mail',
      'certification.changes-requested-mail',
      'certification.declined-mail',
      'certification.derecognition-mail',
      'certification.expired-mail',
      'certification.expiry-warning-mail',
      'certification.issuer-request-mail',
      // What follows the purge of an abandoned seller application.
      'certification.purge-seller-certificates',
      'certification.revoked-mail',
      // Phase 5 package 6b: payout holds from identity's seller access.
      // Phase 5 package 6d: payments' transfer events settle the payout they belong to.
      'commission-payouts.apply-transfer-change',
      'commission-payouts.note-seller-reinstated',
      // Lawyer's answer 8: the review of a seller without a payout account holds its payouts.
      'commission-payouts.place-payout-report-hold',
      'commission-payouts.place-payout-review-hold',
      'commission-payouts.place-suspended-hold',
      // Marketing PR 3.6: a cancelled order gives back the reward its commission held.
      'commission-payouts.release-cancelled-rewards',
      // Phase 5 package 8b: dispute effects from payments' dispute events.
      'commission-payouts.sync-dispute',
      // Lawyer 24: the version of the Terms a buyer signs up with, or orders under, is kept.
      'customers.buyer-terms-order-paid',
      'customers.buyer-terms-registered',
      'customers.buyer-terms-signed-up-again',
      // Customers admin email change (Hassan L2): a requested deletion cancels a pending sign-in email change.
      'customers.email-change-on-admin-deletion',
      'customers.email-change-on-deletion',
      // Customers phase 1 (B1): the customer directory and stats follow identity's account events and ordering's paid orders and refunds.
      'customers.read-model-disabled',
      // Customers admin email change: the directory copies the confirmed new sign-in email.
      'customers.read-model-email-changed',
      'customers.read-model-email-verified',
      'customers.read-model-enabled',
      'customers.read-model-name-changed',
      'customers.read-model-order-paid',
      'customers.read-model-refund-succeeded',
      'customers.read-model-registered',
      // Customers phase 3: the per-seller customers, from orders, refunds and store follows
      // (phase 4a: and from the seller a customer joined through).
      'customers.seller-customers-attribution-changed',
      'customers.seller-customers-order-paid',
      'customers.seller-customers-refund-succeeded',
      'customers.seller-customers-store-followed',
      'customers.seller-customers-store-unfollowed',
      // Customers phase 2 (PR 2a): the same events copied onto the customer's activity timeline.
      // Phase 2b, part 4: legal's consent event too (channel only, never the value).
      'customers.timeline-consent-changed',
      'customers.timeline-disabled',
      'customers.timeline-email-verified',
      'customers.timeline-enabled',
      'customers.timeline-name-changed',
      'customers.timeline-order-paid',
      'customers.timeline-refund-succeeded',
      'customers.timeline-registered',
      // Customers phase 2b, part 3: reviews' events on the author's timeline (the author is asked
      // of reviews by the system; the events carry no account).
      'customers.timeline-review-held',
      'customers.timeline-review-hidden',
      'customers.timeline-review-published',
      'customers.timeline-review-restored',
      // Agents phase 2 B1, part 3a: the agent invitation mail, on identity.invitation-issued.v2.
      'identity.agent-invitation-mail',
      // Marketing 3.1e: the buyer's credit confirmation code mail.
      'identity.credit-confirmation-mail',
      // Customers admin email change: the warning to the current address, the notice to the old.
      'identity.email-change-requested-mail',
      'identity.email-changed-mail',
      // Buyer sign-in phase 1: the sign-in code mail.
      'identity.email-sign-in-code-mail',
      // Email texts plan PR 1.4: the v2 requests, which name the language of the page.
      'identity.email-sign-in-code-mail-in-language',
      'identity.existing-account-mail',
      'identity.existing-account-mail-in-language',
      'identity.invitation-mail',
      'identity.link-mail',
      'identity.link-mail-in-language',
      'identity.other-sessions-signed-out-mail',
      'identity.password-changed-mail',
      'identity.second-factor-mail',
      'identity.seller-approved-mail',
      // Sellers design R-7: one more application was allowed.
      'identity.seller-reapply-allowed-mail',
      'identity.seller-reinstated-mail',
      'identity.seller-rejected-mail',
      // Seller sign-up with an emailed code (ADR-0071 decision 6): the code mail.
      'identity.seller-sign-up-code-mail',
      'identity.seller-suspended-mail',
      'identity.welcome-mail',
      'inventory.ensure-seller-inventory',
      'inventory.ensure-seller-inventory-approved',
      'inventory.rekey-on-offer-moved',
      'inventory.retire-on-offer-deleted',
      'inventory.retire-on-variant-removed',
      // Marketing PR 6.1: the points of a purchase, off in AU.
      'loyalty.earn-on-order-paid',
      'loyalty.give-points-for-invite',
      // Marketing PR 6.3: the reward of points a buyer turned in, off in AU.
      'loyalty.make-reward-on-request',
      'loyalty.settle-on-dispute-decided',
      'loyalty.settle-on-refund',
      // Marketing plan PR 3.6: a closed shop referral loses what is left of its rewards.
      'marketing.close-referral-rewards',
      // Membership plan PR 1.1: a buyer's delivered orders are counted for the club, also while off.
      'memberships.count-order-on-delivery',
      'memberships.count-order-on-refund',
      // AI Gateway G6e2: an in-house auto-rollback becomes an admin bell notice.
      'notifications.admin-ai-in-house-rollback-notice',
      'notifications.admin-assistant-spend-cap-notice',
      // Marketing PR 4.1: a campaign near or at its budget.
      'notifications.admin-campaign-budget-notice',
      // Unanswered orders are not cancelled while their sellers cannot answer.
      'notifications.admin-cancels-held-notice',
      // Commission settings PR 8: the same about a category's commission difference.
      'notifications.admin-category-difference-notice',
      'notifications.admin-certificate-notice',
      // Commission settings PR 2: a decision about the Market's commission, and its start.
      'notifications.admin-commission-change-notice',
      // Connections (ADR-0080): the key of an outside service was changed.
      'notifications.admin-connection-changed-notice',
      'notifications.admin-delivery-charged-over-cap',
      'notifications.admin-delivery-fallback-notice',
      // Guest sign-up PR 0.1: the hourly cap of mailed codes fills up.
      'notifications.admin-email-code-cap-notice',
      'notifications.admin-language-turned-off-notice',
      // Law and tax rules (ADR-0076): a rule change that takes something away was scheduled.
      'notifications.admin-law-rule-risk-notice',
      // Email texts plan PR 1.1: the text of an email changed, or every one went back to its default.
      'notifications.admin-mail-text-changed-notice',
      'notifications.admin-mail-texts-returned-notice',
      // Page editor PR 4.1: a page schedule that ran late, failed or skipped its return.
      // Marketing 3.1b: the store credit of a refund or a payment waits for a person.
      'notifications.admin-order-credit-notice',
      'notifications.admin-order-payment-notice',
      'notifications.admin-page-schedule-notice',
      'notifications.admin-payout-account-report-noted-notice',
      'notifications.admin-payout-account-reported-notice',
      'notifications.admin-platform-import-notice',
      'notifications.admin-price-hold-notice',
      'notifications.admin-product-revision-notice',
      'notifications.admin-reinstated-hold-notice',
      'notifications.admin-review-held-notice',
      'notifications.admin-review-reported-notice',
      'notifications.admin-seller-file-notice',
      'notifications.admin-seller-refund-limit-notice',
      'notifications.admin-seller-review-alert-notice',
      // Commission settings PR 3: a decision about one seller's payout terms.
      'notifications.admin-seller-setting-notice',
      // Slider PR 4.2: a slider on the site that needs attention rings the bell.
      'notifications.admin-slider-alert-notice',
      'notifications.admin-system-request-overdue-notice',
      // Marketing 3.1a2: the daily check found wallet books that disagree.
      'notifications.admin-wallet-books-notice',
      'notifications.admin-wallet-limit-notice',
      // Panel sound phase 2 (Web Push): the sellers' phones, for a near deadline and a new order.
      'notifications.answer-soon-push',
      // The email to a customer whose store credit was settled.
      'notifications.credit-settled-mail',
      // The email to a customer from whom an admin took store credit back.
      'notifications.credit-taken-back-mail',
      // The lawyer's answer 15: a review hidden until a shop's dispute of it is checked.
      'notifications.customer-review-disputed-notice',
      'notifications.customer-review-notice',
      'notifications.first-product-live-mail',
      'notifications.item-unavailable-refund-mail',
      'notifications.mail-text-changed-mail',
      'notifications.mail-text-translations',
      'notifications.mail-texts-returned-mail',
      'notifications.new-order-push',
      'notifications.order-accepted-mail',
      'notifications.order-confirmation-mail',
      'notifications.order-ready-mail',
      'notifications.order-shipped-mail',
      'notifications.payout-account-changed-mail',
      'notifications.payout-account-reminder-mail',
      // Whose phones stay after a sign-out, a removal or a change of role, password or access.
      'notifications.push-account-disabled',
      'notifications.push-member-removed',
      'notifications.push-other-sessions-signed-out',
      'notifications.push-password-changed',
      'notifications.push-role-changed',
      'notifications.push-role-deleted',
      'notifications.push-role-updated',
      'notifications.push-second-factor-changed',
      'notifications.push-seller-rejected',
      'notifications.push-seller-suspended',
      'notifications.push-session-signed-out',
      'notifications.record-approved-seller',
      'notifications.review-request',
      'notifications.seller-access-approved-notice',
      'notifications.seller-access-reinstated-notice',
      'notifications.seller-activity-request-notice',
      'notifications.seller-brand-proposal-notice',
      'notifications.seller-brand-proposal-reopened-notice',
      'notifications.seller-certificate-approved-notice',
      'notifications.seller-certificate-changes-notice',
      'notifications.seller-certificate-declined-notice',
      'notifications.seller-certificate-expired-notice',
      'notifications.seller-certificate-expiring-notice',
      'notifications.seller-certificate-revoked-notice',
      'notifications.seller-delivery-problem-notice',
      'notifications.seller-food-facts-confirmation-notice',
      'notifications.seller-image-notice',
      'notifications.seller-import-finished-notice',
      'notifications.seller-issuer-request-notice',
      'notifications.seller-low-stock-notice',
      'notifications.seller-new-order-mail',
      'notifications.seller-offer-changes-notice',
      'notifications.seller-offer-published-notice',
      'notifications.seller-order-answer-soon-notice',
      // Accounting PR 3.1: an admin reminds a seller to help with a dispute.
      'notifications.seller-order-dispute-reminder-notice',
      'notifications.seller-order-disputed-mail',
      'notifications.seller-order-disputed-notice',
      'notifications.seller-order-notice',
      'notifications.seller-payout-terms-notice',
      'notifications.seller-price-hold-notice',
      'notifications.seller-product-changes-notice',
      'notifications.seller-product-changes-v2-notice',
      'notifications.seller-product-published-notice',
      'notifications.seller-review-hidden-notice',
      'notifications.seller-review-posted-notice',
      'notifications.seller-review-restored-notice',
      'notifications.seller-tag-removed-notice',
      'notifications.seller-tag-restored-notice',
      'notifications.seller-tag-suspended-notice',
      // SEO settings phase 3: the senior admins are mailed when the indexing switch changes.
      'notifications.seo-indexing-changed-mail',
      'ordering.book-accepted-carrier-delivery',
      'ordering.book-ready-carrier-delivery',
      'ordering.cancel-carrier-after-refund',
      // Marketing 3.1c: an order store credit pays in full is confirmed.
      'ordering.confirm-credit-order',
      // Tax 3.1: a paid order gets its invoices.
      'ordering.plan-adjustment-notes',
      'ordering.plan-invoices',
      'ordering.record-carrier-progress',
      'ordering.record-charged-over-cap',
      'ordering.record-delivery-anchor',
      'ordering.record-fallback-over-cap',
      // Marketing 3.1b: the store credit of a cancelled order goes back.
      'ordering.settle-cancelled-credit',
      // Net revenue PR 1.3: the Stripe fee of a paid order is queued to be read.
      'payments.enqueue-fee-read',
      // Seller sign-up PR 0.6b: what follows the purge of an abandoned application.
      'pricing.purge-seller-prices',
      // Risk-based Offer approval slice 6: pricing's R4 flag reaches catalog's post-publication list.
      'pricing.refer-offer-for-post-review',
      // ... and the flags of prices set before the seller's approval, when the Offer is published.
      'pricing.refer-published-offer',
      'pricing.retire-series-for-removed-offer',
      'pricing.retire-series-for-removed-variant',
      'promotions.cashback-on-delivery',
      // Marketing PR 3.3: the last look at a held referral an admin wants released.
      'promotions.check-held-referral',
      // Customers phase 4c-2: a refund takes back part of a credited cashback.
      'promotions.claw-back-on-refund',
      // Promotions T2: an order's redemption is confirmed when it is paid, released when cancelled.
      'promotions.confirm-redemptions',
      'promotions.qualify-referral-on-delivery',
      // An admin took back cashback or an invite reward.
      'promotions.record-credit-take-back',
      'promotions.release-cancelled-redemptions',
      // Delivery cost report PR 3.3: reporting records what a courier invoice settled.
      'reporting.courier-invoice-confirmed',
      'reporting.courier-invoice-dispute-settled',
      'reporting.courier-invoice-voided',
      // Delivery cost report PR 1.3: reporting records what each courier delivery cost.
      'reporting.delivery-cost-accepted',
      'reporting.delivery-cost-courier',
      'reporting.delivery-cost-delivered',
      'reporting.delivery-cost-order-cancelled',
      'reporting.delivery-cost-paid',
      'reporting.delivery-cost-ready',
      'reporting.delivery-cost-refunded',
      'reporting.delivery-cost-seller-order-cancelled',
      'reporting.delivery-cost-shipped',
      // Dashboards upgrade phase 3: reporting records the facts of ordering's events.
      // Dashboards v2 phase 1 (PR 4): reporting records the ledger's postings.
      'reporting.ledger-recorded',
      // Net revenue PR 2.2: reporting keeps what each order left the platform right.
      'reporting.net-revenue-admin-credit',
      'reporting.net-revenue-admin-credit-taken-back',
      'reporting.net-revenue-credit',
      'reporting.net-revenue-dispute',
      'reporting.net-revenue-dispute-decided',
      'reporting.net-revenue-fee',
      'reporting.net-revenue-ledger-marked',
      'reporting.net-revenue-paid',
      'reporting.net-revenue-points-credit',
      'reporting.net-revenue-refunded',
      'reporting.order-cancelled',
      'reporting.order-paid',
      'reporting.order-shipped',
      'reporting.refund-succeeded',
      'reporting.seller-order-delivered',
      'search.index-approved-seller',
      'search.index-availability-changed',
      'search.index-buying-gate-changed',
      'search.index-category-archived',
      'search.index-category-merged',
      'search.index-certificate-approved',
      'search.index-certificate-expired',
      'search.index-certificate-revoked',
      'search.index-changed-category',
      'search.index-changed-topic',
      'search.index-culture-mark-changed',
      'search.index-culture-status-changed',
      'search.index-deleted-offer',
      // Diet and allergen DA2 part 3: a decided Diet review re-indexes the product's Offers.
      'search.index-diet-review-decided',
      // DA2 part 4: a buyer's report that opened a Diet review re-indexes them too.
      'search.index-diet-review-reported',
      'search.index-handled-allergens-changed',
      'search.index-handling-changed-offer',
      'search.index-issuer-deactivated',
      'search.index-listing-changed-offer',
      'search.index-moved-category',
      'search.index-moved-offer',
      'search.index-paused-product',
      'search.index-price-changed',
      'search.index-published-offer',
      'search.index-published-revision',
      'search.index-reinstated-seller',
      'search.index-resumed-product',
      'search.index-sell-unit-changed',
      'search.index-seller-culture-changed',
      'search.index-tag-added',
      'search.index-tag-basis-switched',
      'search.index-tag-removed',
      'search.index-tag-restored',
      'search.index-tag-suspended',
      'search.index-type-deactivated',
      'search.unindex-suspended-seller',
      // Business activities v2 phase 3: the seller's mail when a change request is decided.
      'sellers.activity-request-result-mail',
      'sellers.after-submission',
      // Hassan L4: the mail that tells a seller AI was switched on for them.
      'sellers.ai-access-notice',
      // Seller sign-up journey PR 0.1: the receipt of a submitted application.
      'sellers.application-receipt-mail',
      // Seller sign-up journey PR 4.1: the reminder of an unfinished application.
      'sellers.application-reminder-mail',
      // Multi-culture package 2 (ADR-0048): a new seller's default "universal" cultures.
      'sellers.apply-signup-cultures',
      // Seller sign-up journey PR 1.4: the mail that confirms an address of the waiting list.
      'sellers.area-waiting-confirmation',
      // Seller sign-up journey PR 2.3 (ADR-0071 decision 1.7): a reviewer asked for changes.
      'sellers.changes-requested-mail',
      'sellers.close-decision-approved',
      'sellers.close-decision-rejected',
      'sellers.create-file',
      // Multi-culture package 3a: certificate ends (M2) and catalog's approvals-invalidated (N1).
      'sellers.demote-on-culture-approvals-invalidated',
      // Seller sign-up PR 0.6b: what follows the purge of an abandoned application.
      'sellers.erase-purged-acceptances',
      'sellers.erase-purged-access',
      // Lawyer's answer 8: a seller with paid orders has no payout account.
      'sellers.payout-account-mail',
      'sellers.recheck-cultures-on-certificate-expired',
      'sellers.recheck-cultures-on-certificate-revoked',
      'sellers.recheck-cultures-on-issuer-deactivated',
      // Tax section PR 1.2: the business register gives another answer than the seller.
      'sellers.tax-difference-mail',
      // Lawyer's answer 10: a new version of the Seller terms waits for the seller.
      'sellers.terms-mail',
      // Footer management phase 1: the published footer's words go to translation.
      // Brands upgrade PR 2.2: sliders, showcases and brand page menus follow a merge and its Undo.
      'storefront.move-brand-references',
      'storefront.return-brand-references',
      'storefront.sync-footer-texts',
      // Footer pages phase 0, PR 3: a published information page's words go to translation.
      'storefront.sync-info-page-texts',
      // Mega menu PR 1.3: a published menu's texts go to translation.
      'storefront.sync-mega-menu-texts',
      // Popup upgrade PR 4.3: a popup's words go to translation.
      'storefront.sync-popup-texts',
      // Showcases phase 2: a showcase's own titles go to translation.
      'storefront.sync-showcase-texts',
      // Menus PR 2.2: the labels of the left and Browse menus go to translation.
      'storefront.sync-site-menu-texts',
      // Slider PR 4.2: a published slider's words go to translation.
      'storefront.sync-slider-texts',
    ]);
    expect(subscriptions.subscribersOf('ordering.order-paid.v1')).toEqual([
      'customers.buyer-terms-order-paid',
      'customers.read-model-order-paid',
      'customers.seller-customers-order-paid',
      'customers.timeline-order-paid',
      'loyalty.earn-on-order-paid',
      'notifications.new-order-push',
      'notifications.order-confirmation-mail',
      'notifications.seller-new-order-mail',
      'notifications.seller-order-notice',
      'ordering.plan-invoices',
      'payments.enqueue-fee-read',
      'promotions.confirm-redemptions',
      'reporting.delivery-cost-paid',
      'reporting.net-revenue-paid',
      'reporting.order-paid',
    ]);
    expect(subscriptions.subscribersOf('ordering.seller-order-accepted.v1')).toEqual([
      'notifications.order-accepted-mail',
      'ordering.book-accepted-carrier-delivery',
      'reporting.delivery-cost-accepted',
    ]);
    expect(subscriptions.subscribersOf('ordering.seller-order-ready.v1')).toEqual([
      'notifications.order-ready-mail',
      'ordering.book-ready-carrier-delivery',
      'reporting.delivery-cost-ready',
    ]);
    expect(subscriptions.subscribersOf('ordering.seller-order-delivered.v1')).toEqual([
      'memberships.count-order-on-delivery',
      'notifications.review-request',
      'ordering.record-delivery-anchor',
      'promotions.cashback-on-delivery',
      'promotions.qualify-referral-on-delivery',
      'reporting.delivery-cost-delivered',
      'reporting.seller-order-delivered',
    ]);
    expect(subscriptions.subscribersOf('reviews.review-hidden.v1')).toEqual([
      'customers.timeline-review-hidden',
      'notifications.seller-review-hidden-notice',
    ]);
    expect(subscriptions.subscribersOf('legal.marketing-consent-changed.v1')).toEqual([
      'customers.timeline-consent-changed',
    ]);
    expect(subscriptions.subscribersOf('ordering.refund-succeeded.v1')).toEqual([
      'customers.read-model-refund-succeeded',
      'customers.seller-customers-refund-succeeded',
      'customers.timeline-refund-succeeded',
      'loyalty.settle-on-refund',
      'memberships.count-order-on-refund',
      'notifications.item-unavailable-refund-mail',
      'ordering.cancel-carrier-after-refund',
      'ordering.plan-adjustment-notes',
      'promotions.claw-back-on-refund',
      'reporting.delivery-cost-refunded',
      'reporting.net-revenue-refunded',
      'reporting.refund-succeeded',
    ]);
    expect(subscriptions.subscribersOf('shipping.carrier-delivery-progressed.v1')).toEqual([
      'ordering.record-carrier-progress',
      'reporting.delivery-cost-courier',
    ]);
    for (const change of ['confirmed', 'dispute-settled', 'voided']) {
      expect(subscriptions.subscribersOf(`shipping.courier-invoice-${change}.v1`)).toEqual([
        `reporting.courier-invoice-${change}`,
      ]);
    }
    expect(subscriptions.subscribersOf('ordering.order-shipped.v1')).toEqual([
      'notifications.order-shipped-mail',
      'reporting.delivery-cost-shipped',
      'reporting.order-shipped',
    ]);
    expect(subscriptions.subscribersOf('identity.one-time-link-requested.v1')).toEqual([
      'identity.link-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.one-time-link-requested.v2')).toEqual([
      'identity.link-mail-in-language',
    ]);
    expect(subscriptions.subscribersOf('identity.account-email-change-requested.v1')).toEqual([
      'identity.email-change-requested-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.account-email-changed.v1')).toEqual([
      'customers.read-model-email-changed',
      'identity.email-changed-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.credit-confirmation-requested.v1')).toEqual([
      'identity.credit-confirmation-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.email-sign-in-code-requested.v1')).toEqual([
      'identity.email-sign-in-code-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.email-sign-in-code-requested.v2')).toEqual([
      'identity.email-sign-in-code-mail-in-language',
    ]);
    expect(subscriptions.subscribersOf('identity.seller-sign-up-code-requested.v1')).toEqual([
      'identity.seller-sign-up-code-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.sign-up-repeated.v1')).toEqual([
      'customers.buyer-terms-signed-up-again',
      'identity.existing-account-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.sign-up-repeated.v2')).toEqual([
      'identity.existing-account-mail-in-language',
    ]);
    expect(subscriptions.subscribersOf('identity.account-password-changed.v1')).toEqual([
      'identity.password-changed-mail',
      'notifications.push-password-changed',
    ]);
    expect(subscriptions.subscribersOf('identity.account-other-sessions-signed-out.v1')).toEqual([
      'identity.other-sessions-signed-out-mail',
      'notifications.push-other-sessions-signed-out',
    ]);
    expect(subscriptions.subscribersOf('identity.seller-registered.v1')).toEqual([
      'identity.welcome-mail',
      'inventory.ensure-seller-inventory',
      'sellers.apply-signup-cultures',
      'sellers.create-file',
    ]);
    // Inventory retires its items on catalog's retirements (design 3.5).
    // ... and so does pricing, for its price series (pricing design 6.4).
    expect(subscriptions.subscribersOf('catalog.offer-deleted.v1')).toEqual([
      'inventory.retire-on-offer-deleted',
      'pricing.retire-series-for-removed-offer',
      'search.index-deleted-offer',
    ]);
    expect(subscriptions.subscribersOf('catalog.variant-removed.v1')).toEqual([
      'inventory.retire-on-variant-removed',
      'pricing.retire-series-for-removed-variant',
    ]);
    // ... and re-keys the stock of an Offer that moved to a PLATFORM product (design 3.6).
    expect(subscriptions.subscribersOf('catalog.offer-moved.v1')).toEqual([
      'inventory.rekey-on-offer-moved',
      'search.index-moved-offer',
    ]);
    // ... and search follows publication and revisions to keep its read model fresh.
    // Notifications tells the seller (in-app notifications package 4).
    expect(subscriptions.subscribersOf('catalog.offer-published.v1')).toEqual([
      'notifications.first-product-live-mail',
      'notifications.seller-offer-published-notice',
      'pricing.refer-published-offer',
      'search.index-published-offer',
    ]);
    // The admin pause takes a product and its Offers off the index and back (catalog design 4.1a).
    expect(subscriptions.subscribersOf('catalog.product-paused.v1')).toEqual([
      'search.index-paused-product',
    ]);
    expect(subscriptions.subscribersOf('catalog.product-resumed.v1')).toEqual([
      'search.index-resumed-product',
    ]);
    // A decided Diet review changes what diet facets a product's Offers carry (DA2 part 3).
    expect(subscriptions.subscribersOf('catalog.diet-review-decided.v1')).toEqual([
      'search.index-diet-review-decided',
    ]);
    // DA2 part 4: the yearly "Still correct?" reminder becomes the seller's in-app notice only.
    expect(subscriptions.subscribersOf('catalog.food-facts-confirmation-due.v1')).toEqual([
      'notifications.seller-food-facts-confirmation-notice',
    ]);
    // A buyer's report that opens a review hides the product's permissive facets (DA2 part 4).
    expect(subscriptions.subscribersOf('catalog.diet-review-reported.v1')).toEqual([
      'search.index-diet-review-reported',
    ]);
    // ... and so does an Offer's handling change, and a seller's shop-level "may contain" (P2).
    expect(subscriptions.subscribersOf('catalog.offer-handling-changed.v1')).toEqual([
      'search.index-handling-changed-offer',
    ]);
    expect(subscriptions.subscribersOf('sellers.handled-allergens-changed.v1')).toEqual([
      'search.index-handled-allergens-changed',
    ]);
    // ... and a seller that its tax registration closed for buying or opened (tax section PR 0.6).
    expect(subscriptions.subscribersOf('sellers.seller-file-purged.v1')).toEqual([
      'catalog.purge-seller-drafts',
      'certification.purge-seller-certificates',
      'pricing.purge-seller-prices',
      'sellers.erase-purged-acceptances',
      'sellers.erase-purged-access',
    ]);
    expect(subscriptions.subscribersOf('sellers.buying-gate-changed.v1')).toEqual([
      'search.index-buying-gate-changed',
    ]);
    expect(subscriptions.subscribersOf('sellers.tax-registration-differs.v1')).toEqual([
      'sellers.tax-difference-mail',
    ]);
    expect(subscriptions.subscribersOf('catalog.offer-listing-changed.v1')).toEqual([
      'search.index-listing-changed-offer',
    ]);
    // ... and a sell unit switched off or on (V5) re-syncs its Offer's document (V8).
    expect(subscriptions.subscribersOf('catalog.offer-sell-unit-changed.v1')).toEqual([
      'search.index-sell-unit-changed',
    ]);
    // ... and search re-syncs the documents that name a renamed or moved category (search 1a).
    expect(subscriptions.subscribersOf('catalog.platform-category-changed.v1')).toEqual([
      'search.index-changed-category',
    ]);
    // ... and the Offers of a product tag whose names, synonyms or status changed.
    expect(subscriptions.subscribersOf('catalog.topic-changed.v1')).toEqual([
      'search.index-changed-topic',
    ]);
    expect(subscriptions.subscribersOf('catalog.platform-category-moved.v1')).toEqual([
      'catalog.report-moved-category',
      'search.index-moved-category',
    ]);
    expect(subscriptions.subscribersOf('catalog.platform-category-merged.v1')).toEqual([
      'catalog.report-merged-category',
      'search.index-category-merged',
    ]);
    expect(subscriptions.subscribersOf('catalog.platform-category-archived.v1')).toEqual([
      'catalog.report-archived-category',
      'search.index-category-archived',
    ]);
    expect(subscriptions.subscribersOf('catalog.product-revision-published.v1')).toEqual([
      'catalog.diet-review-intake',
      'catalog.food-verification-intake',
      'notifications.seller-product-published-notice',
      'search.index-published-revision',
    ]);
    expect(subscriptions.subscribersOf('identity.invitation-issued.v1')).toEqual([
      'identity.invitation-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.invitation-issued.v2')).toEqual([
      'identity.agent-invitation-mail',
    ]);
    expect(subscriptions.subscribersOf('identity.second-factor-changed.v1')).toEqual([
      'identity.second-factor-mail',
      'notifications.push-second-factor-changed',
    ]);
    expect(subscriptions.subscribersOf('identity.invitation-accepted.v1')).toEqual([]);
    // Slice 9: one result mail per access decision (E4 to E7); re-apply mails no one. Sellers
    // slice 7a-decide: the review settles the revision a decision names (design 7.3).
    // Inventory creates a seller inventory at approval too (design 3.4).
    expect(subscriptions.subscribersOf('identity.seller-access-approved.v1')).toEqual([
      'identity.seller-approved-mail',
      'inventory.ensure-seller-inventory-approved',
      'notifications.record-approved-seller',
      'notifications.seller-access-approved-notice',
      'search.index-approved-seller',
      'sellers.close-decision-approved',
    ]);
    expect(subscriptions.subscribersOf('identity.seller-access-rejected.v1')).toEqual([
      'identity.seller-rejected-mail',
      'notifications.push-seller-rejected',
      'sellers.close-decision-rejected',
    ]);
    expect(subscriptions.subscribersOf('identity.seller-access-suspended.v1')).toEqual([
      'commission-payouts.place-suspended-hold',
      'identity.seller-suspended-mail',
      'notifications.push-seller-suspended',
      'search.unindex-suspended-seller',
    ]);
    expect(subscriptions.subscribersOf('identity.seller-access-reinstated.v1')).toEqual([
      'commission-payouts.note-seller-reinstated',
      'identity.seller-reinstated-mail',
      'notifications.seller-access-reinstated-notice',
      'search.index-reinstated-seller',
    ]);
    expect(subscriptions.subscribersOf('identity.seller-access-reapplied.v1')).toEqual([]);
    expect(subscriptions.subscribersOf('identity.seller-access-reapply-allowed.v1')).toEqual([
      'identity.seller-reapply-allowed-mail',
    ]);
    expect(subscriptions.sealed).toBe(true);
  });

  it('has the worker runtime in both graphs, started by neither', () => {
    for (const graph of graphs.values()) {
      expect(graph.get(WorkerRuntime)).toBeInstanceOf(WorkerRuntime);
    }
  });
});

describe("every module's outbox writer binding names its own folder (P 5.2)", () => {
  const folders = readdirSync(MODULES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  /** The module name each OUTBOX_WRITER provider of a Nest module asks the factory for. */
  function boundNames(module: object): string[] {
    const providers = (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, module) ?? []) as Provider[];
    const names: string[] = [];
    const forModule = jest
      .spyOn(PrismaOutboxWriterFactory.prototype, 'forModule')
      .mockImplementation((name) => {
        names.push(name);
        return { append: () => Promise.resolve() };
      });
    try {
      for (const provider of providers) {
        if (
          typeof provider === 'object' &&
          'provide' in provider &&
          provider.provide === OUTBOX_WRITER
        ) {
          // The dependencies are not used until append; the spy records the name.
          (provider as { useFactory: (...deps: never[]) => unknown }).useFactory();
        }
      }
    } finally {
      forModule.mockRestore();
    }
    return names;
  }

  it('has one Nest module per folder, in CORE_MODULES', () => {
    expect(CORE_MODULES).toHaveLength(folders.length);
  });

  it.each(folders)('%s binds no writer, or one for itself', (folder) => {
    const module = CORE_MODULES.find(
      (candidate) => candidate.name.toLowerCase() === `${folder.replaceAll('-', '')}module`,
    );
    expect(module).toBeDefined();

    expect(boundNames(module!).every((name) => name === folder)).toBe(true);
  });

  it('identity binds its writer (PN6)', () => {
    const identity = CORE_MODULES.find((module) => module.name === 'IdentityModule')!;

    expect(boundNames(identity)).toEqual(['identity']);
  });

  // The provider walk above sees only `provide: OUTBOX_WRITER` on each root Nest module; a
  // renamed token, a wrapping factory or a submodule would slip past it (security re-review of
  // slice 1b, NEW-L1). So the source is scanned too: outside persistence.module.ts, the only
  // allowed use is `PersistenceModule.outboxWriterFor('<m>')`, once, in modules/<m>/<m>.module.ts.
  it('calls outboxWriterFor only once per module, in its own <m>.module.ts, with its folder name', () => {
    const SRC = path.join(__dirname, '../../src');
    const DEFINITION = path.join('platform', 'persistence', 'persistence.module.ts');
    const offenders: string[] = [];

    for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
        continue;
      }
      const file = path.relative(SRC, path.join(entry.parentPath, entry.name));
      if (file === DEFINITION) continue;
      // Comments may name the helper (its own documentation does); code may not.
      const code = readFileSync(path.join(SRC, file), 'utf8')
        .replaceAll(/\/\*[\s\S]*?\*\//g, '')
        .replaceAll(/\/\/.*$/gm, '');
      const count = code.split('outboxWriterFor').length - 1;
      if (count === 0) continue;

      const [top, folder, name] = file.split(path.sep);
      const allowed =
        top === 'modules' &&
        name === `${folder}.module.ts` &&
        count === 1 &&
        new RegExp(`(?<![.\\w])PersistenceModule\\.outboxWriterFor\\('${folder}'\\),`).test(code);
      if (!allowed) offenders.push(file);
    }

    expect(offenders).toEqual([]);
  });
});

describe('a module binds only its own raw read port (ADR-0030; Hassan R-1)', () => {
  it('calls rawReadFor only once per module, in its own <m>.module.ts, with its folder name', () => {
    const SRC = path.join(__dirname, '../../src');
    const DEFINITION = path.join('platform', 'persistence', 'persistence.module.ts');
    const offenders: string[] = [];

    for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
        continue;
      }
      const file = path.relative(SRC, path.join(entry.parentPath, entry.name));
      if (file === DEFINITION) continue;
      const code = readFileSync(path.join(SRC, file), 'utf8')
        .replaceAll(/\/\*[\s\S]*?\*\//g, '')
        .replaceAll(/\/\/.*$/gm, '');
      const count = code.split('rawReadFor').length - 1;
      if (count === 0) continue;

      const [top, folder, name] = file.split(path.sep);
      const allowed =
        top === 'modules' &&
        name === `${folder}.module.ts` &&
        count === 1 &&
        new RegExp(`(?<![.\\w])PersistenceModule\\.rawReadFor\\('${folder}'\\),`).test(code);
      if (!allowed) offenders.push(file);
    }

    expect(offenders).toEqual([]);
  });

  it('boots in the real graph: a module that binds rawReadFor gets its own port', async () => {
    @Module({ providers: [PersistenceModule.rawReadFor('certification')] })
    class BoundModule {
      constructor(@Inject(RAW_READ_PORT) readonly port: RawReadPort) {}
    }
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ APP_ROLE: 'api' }),
          logDestination: pino.destination(devNull),
        }),
        BoundModule,
      ],
    }).compile();
    expect(typeof moduleRef.get(BoundModule).port.rawRead).toBe('function');
    await moduleRef.close();
  });
});

describe('a module reaches only its own outbox writer (P 5.2; security review of slice 1b, M1)', () => {
  /** Compiles the application graph plus one module whose provider injects `token`. */
  function compileWith(token: unknown): Promise<unknown> {
    @Module({ providers: [{ provide: 'ROGUE', inject: [token as symbol], useFactory: () => 1 }] })
    class RogueModule {}
    return Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ APP_ROLE: 'api' }),
          logDestination: pino.destination(devNull),
        }),
        RogueModule,
      ],
    }).compile();
  }

  it('cannot resolve the outbox writer factory: it is not a provider', async () => {
    await expect(compileWith(PrismaOutboxWriterFactory)).rejects.toThrow(
      /can't resolve dependencies/i,
    );
  });

  it("cannot resolve another module's writer (identity's OUTBOX_WRITER is not exported)", async () => {
    await expect(compileWith(OUTBOX_WRITER)).rejects.toThrow(/can't resolve dependencies/i);
  });

  it('exports, from no module of the graph, anything that hands out a writer by module name', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ APP_ROLE: 'api' }),
          logDestination: pino.destination(devNull),
        }),
      ],
    }).compile();
    const container = (
      moduleRef as unknown as {
        container: { getModules(): Map<string, { metatype: object; exports: Set<unknown> }> };
      }
    ).container;
    const offenders: string[] = [];
    for (const nestModule of container.getModules().values()) {
      for (const token of nestModule.exports) {
        let instance: unknown;
        try {
          instance = moduleRef.get(token as symbol, { strict: false });
        } catch {
          continue; // A re-exported module, not a provider.
        }
        if (
          instance instanceof PrismaOutboxWriterFactory ||
          (typeof instance === 'object' && instance !== null && 'forModule' in instance)
        ) {
          offenders.push(`${(nestModule.metatype as { name: string }).name}:${String(token)}`);
        }
      }
    }
    await moduleRef.close();

    expect(offenders).toEqual([]);
  });

  it('identity resolves its own writer inside its module', async () => {
    const identity = CORE_MODULES.find((module) => module.name === 'IdentityModule')!;
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ APP_ROLE: 'api' }),
          logDestination: pino.destination(devNull),
        }),
      ],
    }).compile();

    expect(moduleRef.select(identity).get(OUTBOX_WRITER)).toHaveProperty('append');
    await moduleRef.close();
  });
});
