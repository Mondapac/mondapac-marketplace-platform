import { readdirSync, readFileSync } from 'node:fs';
import { devNull } from 'node:os';
import path from 'node:path';
import { Module, type INestApplicationContext, type Provider } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import type {
  AuditActionDefinition,
  AuditActionDescription,
  AuditFieldKind,
} from '@mondapac/shared-kernel';
import pino from 'pino';
import { AppModule } from '../../src/app.module';
import { CORE_MODULES } from '../../src/modules';
import {
  AuditActionCatalogue,
  compareAuditCatalogueWithSnapshot,
} from '../../src/platform/audit/audit-action-catalogue';
import { AuditTargetNames } from '../../src/platform/audit/audit-target-names';
import {
  auditValueKeysOf,
  hasGuardedValue,
  isGuardedField,
} from '../../src/modules/security/domain/audit-log-fields';
import { AUDIT_WRITER } from '../../src/platform/audit/audit-writer';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { testAppConfig } from '../support/test-config';
import plainNumbers from './audit-plain-numbers.json';

// The contracts tests of docs/design/domain/platform-audit.md 16 (identity slices 6a and 6b):
// - the audit action catalogue of the booted application, in both roles, equals the checked-in
//   snapshot, so every new or changed action is read by the security-tester in the diff (3.2);
// - Ali's condition 1 on the 6a/6b split, as 6b changes it: only the modules of AUDITING_MODULES
//   bind an AUDIT_WRITER provider, each its own (identity since 6b; pricing since its slice 1
//   part 3b, whose audited actions are design 8 of its approved G2; sellers since slice 7a-read,
//   design 9);
// - Hassan L4 (carried from 6a): each registration of actions and each writer binding names the
//   folder it is declared in: `<m>` only in src/modules/<m>/<m>.module.ts, and
//   `platform.<component>` only in src/platform/<component>/. Checked in the source and in the
//   booted graph, for `registerAuditActions` and `auditWriterFor` alike;
// - a module can reach neither another module's writer nor a writer factory (PA 2);
// - Cost never enters the audit log (ADR-0024; pricing design 21, condition (h); Hassan H2, M1):
//   a `money` field must be on a checked-in allow-list; no `money` or `integer` field (bare,
//   optional or listOf, before or after) on a `pricing.` action with a `cost` name segment; no
//   `money` or `integer` field named like a cost (`/cost/i`) in any module.

const SNAPSHOT = path.join(__dirname, 'audit-action-catalogue.snapshot.json');

/**
 * The Nest modules that bind their own audit writer and register their actions. A module joins
 * this list only with the audited actions its approved design names (certification: the admin review of seller certificates, slice 7; pricing: design 8; shipping: the flat-fee change, Phase 5 package 4; commission-payouts: a seller's commission rate
 * set or removed, Phase 5 package 5; storefront: page and navigation content changes, publishing
 * and archiving; tax: the rate versions of a Market (and the
 * strategies before them); payments: the payout-account
 * change and pause rows, Phase 5 package 3 leftovers; assistant: the buyer assistant settings
 * change, plan section 11; wallet: the Market wallet switch, customer wallet package 1; reviews: the Market
 * reviews switch, reviews package 1; promotions: the Market switch, the promotion changes, reviews and
 * settings, promotions package T1; customers: the account deletion setting change, package 5a;
 * settings: the change of an admin-editable Market setting, ADR-0026 and ADR-0042; system-requests:
 * the review requests and the review policy, Admin Inbox › System requests; lists: the sharing,
 * changing and deleting of a saved filter shared with everyone, super list B0-1b; reporting: the
 * daily exports of the dashboards, dashboards v2 PR 5; marketing: the campaign changes and the
 * confirmed occasion dates, marketing plan PR 4.1; loyalty: the published points program and its
 * name, marketing plan PR 6.2, and the stop of redemptions, PR 6.3; inventory: a stock location added
 * or edited, Audit log upgrade PR 4.1).
 */
const AUDITING_MODULES = [
  'AgentsModule',
  'AssistantModule',
  'AuditModule',
  'BlogModule',
  'CatalogModule',
  'CertificationModule',
  'CommissionPayoutsModule',
  'CustomersModule',
  'IdentityModule',
  'InventoryModule',
  'LanguagesModule',
  'ListsModule',
  'LoyaltyModule',
  'MarketingModule',
  'MembershipsModule',
  'NotificationsModule',
  'OrderingModule',
  'PaymentsModule',
  'PricingModule',
  'PromotionsModule',
  'ReportingModule',
  'ReviewsModule',
  'SecurityModule',
  'SellersModule',
  'SettingsModule',
  'ShippingModule',
  'StorefrontModule',
  'SystemRequestsModule',
  'TaxModule',
  'WalletModule',
] as const;
const SRC = path.join(__dirname, '../../src');

const foldersOf = (dir: string) =>
  readdirSync(path.join(SRC, dir), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
const MODULE_FOLDERS = foldersOf('modules');
const PLATFORM_FOLDERS = foldersOf('platform');

/**
 * The owner a Nest module may register actions and bind a writer for: its module folder
 * (`IdentityModule` is `identity`), or `platform.<component>` for the Nest module of
 * src/platform/<component>/ (`AuditModule` is `platform.audit`); null for any other.
 */
function ownerOfNestModule(name: string): string | null {
  const lower = name.toLowerCase();
  const named = (folder: string) => `${folder.replaceAll('-', '')}module` === lower;
  const module = MODULE_FOLDERS.find(named);
  if (module !== undefined) return module;
  const component = PLATFORM_FOLDERS.find(named);
  return component === undefined ? null : `platform.${component}`;
}

/** The owner a source file may name: `<m>` in modules/<m>/<m>.module.ts, `platform.<c>` in platform/<c>/. */
function ownerOfFile(file: string): string | null {
  const [top, folder, name] = file.split(path.sep);
  if (top === 'modules' && folder !== undefined && name === `${folder}.module.ts`) return folder;
  if (top === 'platform' && folder !== undefined && name !== undefined) return `platform.${folder}`;
  return null;
}

function apiGraph() {
  return Test.createTestingModule({
    imports: [
      AppModule.register({
        config: testAppConfig({ APP_ROLE: 'api' }),
        logDestination: pino.destination(devNull),
      }),
    ],
  }).compile();
}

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

interface NestModuleView {
  readonly metatype: { readonly name: string };
  readonly providers: Map<unknown, { readonly instance: unknown }>;
  readonly exports: Set<unknown>;
}

/** The Nest modules of a compiled graph, with their provider wrappers. */
function nestModulesOf(moduleRef: unknown): NestModuleView[] {
  const container = (moduleRef as { container: { getModules(): Map<string, NestModuleView> } })
    .container;
  return [...container.getModules().values()];
}

/** The kind a `listOf` or `optional` wraps, or the kind itself. */
const plainKindOf = (kind: AuditFieldKind): AuditFieldKind['kind'] =>
  kind.kind === 'listOf' || kind.kind === 'optional' ? kind.of.kind : kind.kind;

/** True for a `money` kind, or a `listOf` or `optional` of one. */
const isMoneyKind = (kind: AuditFieldKind): boolean => plainKindOf(kind) === 'money';

/** True for a number-carrying kind: `money` or `integer`, bare or wrapped. */
const isAmountKind = (kind: AuditFieldKind): boolean =>
  isMoneyKind(kind) || plainKindOf(kind) === 'integer';

/**
 * The (action, field) pairs that may declare `money`, as `<action>.<side>.<field>`. A new money
 * field anywhere fails the contract until it is added here in a reviewed change (Hassan M1;
 * platform-audit 3.2). Wallet's admin credit rows carry the promo credit issued. Pricing's regular-price and special-price rows carry the seller's own amounts, and sellers' minimum-order change the seller's own public minimum; Cost
 * never enters an audit row (ADR-0024), which `costLeakProblems` checks apart from this list.
 */
const MONEY_FIELD_ALLOW_LIST: readonly string[] = [
  // Marketing PR 3.6: the most a commission reward may take off a seller's commission; never Cost.
  'commission-payouts.commission-reward.grant.after.cap',
  // Dispute effects package 8b: an admin's decision on who bears a lost chargeback records the
  // amount the seller repays and the most it could repay (the seller's own share, never Cost).
  'commission-payouts.dispute.decide.after.amount',
  'commission-payouts.dispute.decide.before.capAmount',
  // Seller payout run package 6d: an approval records the transfer amount the admin saw and bound.
  'commission-payouts.payout.approve.after.transfer',
  // Accounting 0.4: the transfer limit the approval was given under, and the amount of each part
  // of a payout made in parts. They add up to the total the admin approved; never Cost.
  'commission-payouts.payout.approve.after.limit',
  'commission-payouts.payout.approve.after.partAmounts',
  // Order detail decision 1: an admin's cancellation records the sum of the refunds it wrote.
  'ordering.order.cancel-requested.after.amount',
  // Seller refund caps (owner decision 2026-11-11): an admin's cap on the amount a seller may
  // refund in 24 hours, before and after a change (Market currency, never Cost).
  'ordering.refund-limit.removed.before.maxAmount',
  'ordering.refund-limit.set.after.maxAmount',
  'ordering.refund-limit.set.before.maxAmount',
  'ordering.refund.requested.after.amount',
  // Marketing 3.1b: the part of that amount that goes back as store credit.
  'ordering.refund.requested.after.credit',
  'ordering.refund.requested.after.tax',
  // Accounting 0.4: the one transfer above the limit that an admin permitted, by its amount.
  'payments.transfer-permit.granted.after.amount',
  'pricing.price-hold.approved.after.amount',
  'pricing.price-hold.approved.after.anchorAmount',
  // R4 (ADR-0051): the median a first price was measured against; regular prices only, never Cost.
  'pricing.price-hold.approved.after.referenceAmount',
  'pricing.first-price.checked.after.amount',
  'pricing.first-price.checked.after.referenceAmount',
  'pricing.first-price.rechecked.after.amount',
  'pricing.first-price.rechecked.after.referenceAmount',
  'pricing.price-hold.rejected.after.amount',
  'pricing.regular-price.accepted.after.amount',
  'pricing.regular-price.accepted.after.anchorAmount',
  'pricing.regular-price.held.after.amount',
  'pricing.regular-price.held.after.anchorAmount',
  'pricing.special-price.accepted.after.amount',
  'pricing.special-price.held.after.amount',
  'pricing.special-price.held.after.referenceAmount',
  // Dashboards v2 phase 2: a seller's own monthly sales goal, before and after a change (the
  // Market's currency, a goal, never Cost).
  'reporting.seller-goal.changed.after.goal',
  'reporting.seller-goal.changed.before.goal',
  // Promotions package T1: the terms an owner or an admin sets on a discount (a fixed amount, a
  // budget, a minimum spend, a free-shipping threshold). Customer-facing and marketing amounts,
  // never Cost.
  'marketing.campaign.created.after.budget',
  'marketing.campaign.deleted.before.budget',
  'marketing.campaign.edited.after.budget',
  'marketing.campaign.edited.before.budget',
  'marketing.campaign.scheduled.after.budget',
  // Marketing PR 3.5: the published terms of the shop referral (what a new shop must sell, and the
  // most each side saves on its commission). Every shop reads them; never Cost.
  'marketing.seller-referral-terms.published.after.goal',
  'marketing.seller-referral-terms.published.after.referrerAmount',
  'marketing.seller-referral-terms.published.after.referrerRateCap',
  'marketing.seller-referral-terms.published.after.shopAmount',
  'marketing.seller-referral-terms.published.after.shopRateCap',
  'promotions.apology-coupon.approved.after.amount',
  'promotions.apology-coupon.declined.after.amount',
  'promotions.apology-coupon.given.after.amount',
  'promotions.apology-coupon.requested.after.amount',
  'promotions.coupon.granted.after.amount',
  'promotions.coupon.granted.after.cap',
  'promotions.coupon.granted.after.minSpend',
  'promotions.first-order-settings.changed.after.amount',
  'promotions.first-order-settings.changed.after.cap',
  'promotions.first-order-settings.changed.after.minSpend',
  'promotions.first-order-settings.changed.after.monthlyBudget',
  'promotions.first-order-settings.changed.before.amount',
  'promotions.first-order-settings.changed.before.cap',
  'promotions.first-order-settings.changed.before.minSpend',
  'promotions.first-order-settings.changed.before.monthlyBudget',
  'promotions.free-shipping-mode.changed.after.default',
  'promotions.free-shipping-mode.changed.after.sellerDefault',
  'promotions.free-shipping-mode.changed.before.default',
  'promotions.free-shipping-mode.changed.before.sellerDefault',
  'promotions.free-shipping-threshold.changed.after.effective',
  'promotions.free-shipping-threshold.changed.after.threshold',
  'promotions.free-shipping-threshold.changed.before.effective',
  'promotions.free-shipping-threshold.changed.before.threshold',
  'promotions.gift-coupon.approved.after.value',
  'promotions.gift-coupon.declined.after.value',
  'promotions.gift-coupon.given.after.value',
  'promotions.gift-coupon.requested.after.value',
  'promotions.promotion.approval-requested.after.limit',
  'promotions.promotion.approval-requested.after.limitTogether',
  'promotions.promotion.approval-requested.after.raisedBudget',
  'promotions.promotion.approval-requested.after.worthForOneBuyer',
  'promotions.promotion.approval-requested.after.worthTogether',
  'promotions.promotion.approved.after.worthForOneBuyer',
  'promotions.promotion.budget-changed.after.budget',
  'promotions.promotion.budget-changed.before.budget',
  'promotions.promotion.created.after.budget',
  'promotions.promotion.created.after.giftMinSpend',
  'promotions.promotion.created.after.rewardAmount',
  'promotions.promotion.edited.after.budget',
  'promotions.promotion.edited.after.giftMinSpend',
  'promotions.promotion.edited.after.rewardAmount',
  'promotions.promotion.edited.before.budget',
  'promotions.promotion.edited.before.giftMinSpend',
  'promotions.promotion.edited.before.rewardAmount',
  // Marketing PR 3.3: the terms of the buyer referral reward and what one rewarded referral costs.
  'promotions.referral-program.published.after.minFirstOrder',
  'promotions.referral-program.published.after.monthlyBudget',
  'promotions.referral-program.published.after.refereeCoupon',
  'promotions.referral-program.published.after.refereeCredit',
  'promotions.referral-program.published.after.refereePointsWorth',
  'promotions.referral-program.published.after.referrerCoupon',
  'promotions.referral-program.published.after.referrerCredit',
  'promotions.referral-program.published.after.referrerPointsWorth',
  'promotions.referral.released.after.total',
  'promotions.seller-free-shipping-threshold.changed.after.effective',
  'promotions.seller-free-shipping-threshold.changed.after.threshold',
  'loyalty.points-limit.approve.after.money',
  'loyalty.points-limit.approve.before.money',
  'loyalty.points-limit.cancel.after.money',
  'loyalty.points-limit.cancel.before.money',
  'loyalty.points-limit.change.after.money',
  'loyalty.points-limit.change.before.money',
  'promotions.promotion-limit.approve.after.money',
  'promotions.promotion-limit.approve.before.money',
  'promotions.promotion-limit.cancel.after.money',
  'promotions.promotion-limit.cancel.before.money',
  'promotions.promotion-limit.change.after.money',
  'promotions.promotion-limit.change.before.money',
  'promotions.seller-free-shipping-threshold.changed.before.effective',
  'promotions.seller-free-shipping-threshold.changed.before.threshold',
  // The highest minimum order and the delivery limits an admin sets: limits, never Cost.
  'sellers.minimum-order-limit.cancel.after.amount',
  'sellers.minimum-order-limit.cancel.before.amount',
  'sellers.minimum-order-limit.change.after.amount',
  'sellers.minimum-order-limit.change.before.amount',
  'sellers.minimum-order.changed.after.minimumOrder',
  'sellers.minimum-order.changed.before.minimumOrder',
  // Dashboards v2 phase 2: the Market's monthly revenue target an admin sets or clears (a GMV
  // target, never Cost).
  'settings.monthly-revenue-target.changed.after.target',
  'settings.monthly-revenue-target.changed.before.target',
  // Tax section PR 1.1: the turnover a seller is warned at, an amount of the Market's law and never of
  // one seller.
  'settings.tax-seller-threshold.changed.after.threshold',
  'settings.tax-seller-threshold.changed.before.threshold',
  // Customer wallet package 2a: the amount of promo credit an admin issued, asked for or approved
  // (platform-issued store credit, never Cost).
  'wallet.admin-credit.approved.after.amount',
  'wallet.admin-credit.issued.after.amount',
  'wallet.admin-credit.requested.after.amount',
  // Accounting PR 2.6: what was taken back of it.
  'wallet.admin-credit.taken-back.after.amount',
  'wallet.promotion-credit.taken-back.after.amount',
  // Marketing 3.1a: the credit an order gave back to its customer, and the part that had expired.
  'wallet.order-credit.returned.after.amount',
  'wallet.order-credit.returned.after.expired',
  // The credit a customer had left, settled before the account is deleted.
  'wallet.credit-settlement.approved.after.promo',
  'wallet.credit-settlement.approved.after.refund',
  'wallet.credit-settlement.requested.after.promo',
  'wallet.credit-settlement.requested.after.refund',
  'wallet.customer-credit.settled.after.promo',
  'wallet.customer-credit.settled.after.refund',
  'shipping.delivery-limit.cancel.after.amount',
  'shipping.delivery-limit.cancel.before.amount',
  'shipping.delivery-limit.change.after.amount',
  'shipping.delivery-limit.change.before.amount',
];

/** Every field of every action, as `<action>.<side>.<field>` with its kind. */
function auditFieldsOf(definitions: readonly AuditActionDefinition[]) {
  return definitions.flatMap((definition) =>
    (['before', 'after'] as const).flatMap((side) =>
      Object.entries(definition[side] ?? {}).map(([name, kind]) => ({
        action: definition.action,
        path: `${definition.action}.${side}.${name}`,
        name,
        kind,
      })),
    ),
  );
}

/**
 * The breaches of the Cost-leak contract (ADR-0024; Hassan H2, M1):
 * 1. a `money` field that is not on the allow-list;
 * 2. a `money` or `integer` field (bare, optional or listOf, before or after) on a `pricing.`
 *    action with a name segment starting `cost`;
 * 3. a `money` or `integer` field whose name contains `cost`, in any module.
 */
function costLeakProblems(
  definitions: readonly AuditActionDefinition[],
  allowList: readonly string[],
): string[] {
  return auditFieldsOf(definitions).flatMap((field) => {
    const problems: string[] = [];
    if (isMoneyKind(field.kind) && !allowList.includes(field.path)) {
      problems.push(`${field.path}: money field not on the allow-list`);
    }
    const segments = field.action.split(/[.-]/);
    if (
      field.action.startsWith('pricing.') &&
      segments.some((segment) => /^cost/.test(segment)) &&
      isAmountKind(field.kind)
    ) {
      problems.push(`${field.path}: amount field on a cost action`);
    }
    if (/cost/i.test(field.name) && isAmountKind(field.kind)) {
      problems.push(`${field.path}: amount field named like a cost`);
    }
    return problems;
  });
}

/** The owner a bound writer was built for (the writer keeps it to check each entry). */
const ownerOfWriter = (writer: unknown) => (writer as { owner?: unknown }).owner;

describe('audit action catalogue of the booted application (PA 3.2)', () => {
  const graphs = new Map<'api' | 'worker', INestApplicationContext>();

  beforeAll(async () => {
    for (const role of ['api', 'worker'] as const) graphs.set(role, await boot(role));
  });

  afterAll(async () => {
    for (const graph of graphs.values()) await graph.close();
  });

  // The admin Activity page (PA 10, D3): an amount, a rate, points or a postcode is shown with the
  // key of the module that wrote it. These have none, and stay closed to everybody on purpose.
  it('has a key for every action with a guarded value, or keeps it closed on purpose', () => {
    const catalogue = graphs.get('api')!.get(AuditActionCatalogue);
    const closed = catalogue
      .snapshot()
      .map(({ action }) => action)
      .filter((action) => hasGuardedValue(catalogue.get(action), null))
      .filter((action) => auditValueKeysOf(action) === null);
    expect(closed).toEqual([
      // The admin page of the join codes is paused with the agents hub.
      'agents.join-code.issued',
      // The plan page has no key of its own for the AI budget of a plan.
      'memberships.override.granted',
      'memberships.plan-entitlement.changed',
      // A seller's own sales goal: no admin page shows it.
      'reporting.seller-goal.changed',
    ]);
  });

  // Fails closed for a new field: a whole number is either guarded (audit-log-fields.ts) or on this
  // reviewed list, `<module>.<field>`. An amount, a rate or points never goes on the list.
  it('knows every whole number that is shown without a key of its module', () => {
    const catalogue = graphs.get('api')!.get(AuditActionCatalogue);
    const isInteger = (kind: { kind: string; of?: unknown }): boolean =>
      kind.of === undefined
        ? kind.kind === 'integer'
        : isInteger(kind.of as { kind: string; of?: unknown });
    const plain = new Set<string>();
    for (const { action } of catalogue.snapshot()) {
      const definition = catalogue.get(action)!;
      for (const side of [definition.before, definition.after]) {
        for (const [name, kind] of Object.entries(side ?? {})) {
          if (isInteger(kind) && !isGuardedField(action, name, kind, null)) {
            plain.add(`${action.split('.')[0]}.${name}`);
          }
        }
      }
    }
    expect([...plain].sort()).toEqual(plainNumbers);
  });

  it('guards the numeric settings that are a rate or an amount, and those are of agents', () => {
    const catalogue = graphs.get('api')!.get(AuditActionCatalogue);
    const definition = catalogue.get('settings.market-setting.number-changed')!;
    const { targetId } = catalogue
      .snapshot()
      .find(({ action }) => action === 'settings.market-setting.number-changed')!;
    const settings = targetId.replace(/^enumOf\(|\)$/g, '').split('|');
    expect(settings.filter((setting) => hasGuardedValue(definition, setting))).toEqual([
      'agents-default-rate-bps',
      'agents-max-rate-bps',
      'agents-statement-min-amount',
    ]);
    // The others that sound like it, each a percentage or a count that no key protects. A new one is
    // decided on here.
    expect(
      settings.filter(
        (setting) =>
          /rate|amount|price|fee|bps|minor|percent|cap$|points/.test(setting) &&
          !hasGuardedValue(definition, setting),
      ),
    ).toEqual([
      'ai-saver-percent',
      'offer-review-price-band',
      'reviews-daily-cap',
      'food-free-from-coverage-percent',
      'tax-seller-warning-percent',
    ]);
  });

  it('names shops, orders and the team only: a buyer has no namer (PA 10, D4)', () => {
    expect(graphs.get('api')!.get(AuditTargetNames).targetTypes).toEqual([
      'identity.account',
      'ordering.order',
      'ordering.seller-order',
      'sellers.seller',
    ]);
  });

  it('matches the checked-in snapshot of every action and its shape', () => {
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as AuditActionDescription[];
    const current = graphs.get('api')!.get(AuditActionCatalogue).snapshot();

    expect({ problems: compareAuditCatalogueWithSnapshot(current, snapshot), current }).toEqual({
      problems: [],
      current,
    });
  });

  it('is sealed once the application has bootstrapped, and the same in both roles', () => {
    const api = graphs.get('api')!.get(AuditActionCatalogue);
    const worker = graphs.get('worker')!.get(AuditActionCatalogue);

    expect(api.sealed).toBe(true);
    expect(worker.sealed).toBe(true);
    expect(worker.snapshot()).toEqual(api.snapshot());
  });

  it("holds identity's actions of slices 6b, 8a-1, 7b, 8a-2, 8b, 9, 10 and 12 (PA 5)", () => {
    const actions = graphs
      .get('api')!
      .get(AuditActionCatalogue)
      .snapshot()
      .map((entry) => entry.action)
      .filter((action) => action.startsWith('identity.'));

    expect(actions).toEqual([
      'identity.account-role.assigned',
      'identity.account-role.changed',
      'identity.account-role.reverted',
      'identity.account-status.reverted',
      'identity.account.disabled',
      'identity.account.email-change-cancelled',
      'identity.account.email-change-requested',
      'identity.account.email-changed',
      'identity.account.enabled',
      'identity.account.erased',
      'identity.account.other-sessions-signed-out',
      'identity.account.password-changed',
      'identity.account.password-reset-sent-by-admin',
      'identity.account.renamed',
      'identity.account.renamed-by-admin',
      'identity.account.sessions-ended-by-admin',
      'identity.account.sessions-ended-for-erasure',
      'identity.account.sign-in-address-revealed',
      'identity.admin-session.opened',
      'identity.admin-step-up.refused',
      'identity.admin-step-up.verified',
      'identity.agent-invitation.accepted',
      'identity.agent-invitation.issued',
      'identity.agent-invitation.revoked',
      'identity.agent-session.opened',
      'identity.invitation.accepted',
      'identity.invitation.approved',
      'identity.invitation.issued',
      'identity.invitation.proposed',
      'identity.invitation.reissued',
      'identity.invitation.reverted',
      'identity.invitation.revoked',
      'identity.role.additions-seeded',
      'identity.role.created',
      'identity.role.creation-reverted',
      'identity.role.deleted',
      'identity.role.deletion-approved',
      'identity.role.reverted',
      'identity.role.seed-applied',
      'identity.role.seeded',
      'identity.role.updated',
      'identity.second-factor.activated',
      'identity.second-factor.recovery-codes-regenerated',
      'identity.second-factor.replaced',
      'identity.second-factor.reset',
      'identity.seller-access.approved',
      'identity.seller-access.erased',
      'identity.seller-access.founded',
      'identity.seller-access.reapplied',
      'identity.seller-access.reapply-allowed',
      'identity.seller-access.reinstated',
      'identity.seller-access.rejected',
      'identity.seller-access.suspended',
      'identity.seller-member.added',
      'identity.seller-member.removed',
      'identity.seller-member.signed-out',
      'identity.seller-owner.email-revealed',
      'identity.seller-panel.closed',
      'identity.seller-panel.opened',
      'identity.seller-panel.viewed',
      'identity.seller-second-factor-reset.confirmed',
      'identity.seller-second-factor-reset.requested',
      'identity.seller-step-up-policy.changed',
      'identity.team-access.confirmed',
    ]);
  });

  it('declares no money field off the allow-list, and no amount on a cost action or field (ADR-0024, H2, M1)', () => {
    const catalogue = graphs.get('api')!.get(AuditActionCatalogue);
    const definitions = catalogue.snapshot().map((entry) => catalogue.get(entry.action)!);

    expect(definitions.length).toBeGreaterThan(0);
    expect(costLeakProblems(definitions, MONEY_FIELD_ALLOW_LIST)).toEqual([]);
  });

  it('would catch each rule: allow-list, cost-named action, cost-named field, in every wrapping', () => {
    const define = (action: string, targetType: string, after: Record<string, AuditFieldKind>) =>
      defineAuditAction({ action, targetType, actors: ['authenticated'], after });
    const money = auditField.money();
    const integer = auditField.integer();
    const wrapped = (kind: typeof money | typeof integer) => ({
      bare: kind,
      maybe: auditField.optional(kind),
      many: auditField.listOf(kind, 4),
    });
    const costChanged = (after: Record<string, AuditFieldKind>) =>
      define('pricing.cost.changed', 'pricing.cost-record', after);

    // Rule 2: money and integer on a pricing action with a cost segment, before or after.
    expect(
      costLeakProblems(
        [costChanged(wrapped(money))],
        [
          'pricing.cost.changed.after.bare',
          'pricing.cost.changed.after.maybe',
          'pricing.cost.changed.after.many',
        ],
      ),
    ).toEqual([
      'pricing.cost.changed.after.bare: amount field on a cost action',
      'pricing.cost.changed.after.maybe: amount field on a cost action',
      'pricing.cost.changed.after.many: amount field on a cost action',
    ]);
    expect(costLeakProblems([costChanged(wrapped(integer))], [])).toEqual([
      'pricing.cost.changed.after.bare: amount field on a cost action',
      'pricing.cost.changed.after.maybe: amount field on a cost action',
      'pricing.cost.changed.after.many: amount field on a cost action',
    ]);
    expect(
      costLeakProblems(
        [
          defineAuditAction({
            action: 'pricing.margin.cost-updated',
            targetType: 'pricing.margin',
            actors: ['authenticated'],
            before: { steps: auditField.listOf(integer, 2) },
          }),
        ],
        [],
      ),
    ).toEqual(['pricing.margin.cost-updated.before.steps: amount field on a cost action']);

    // Rule 1: any money field outside the allow-list, until it is listed.
    const price = define('pricing.regular-price.accepted', 'pricing.price-record', {
      amount: money,
    });
    expect(costLeakProblems([price], [])).toEqual([
      'pricing.regular-price.accepted.after.amount: money field not on the allow-list',
    ]);
    expect(costLeakProblems([price], ['pricing.regular-price.accepted.after.amount'])).toEqual([]);

    // Rule 3: a field named like a cost, in any module, money or integer.
    const elsewhere = define('catalog.product.priced', 'catalog.product', {
      unitCost: integer,
      costBasis: auditField.optional(integer),
      total: integer,
    });
    expect(costLeakProblems([elsewhere], [])).toEqual([
      'catalog.product.priced.after.unitCost: amount field named like a cost',
      'catalog.product.priced.after.costBasis: amount field named like a cost',
    ]);
    const elsewhereMoney = define('catalog.product.repriced', 'catalog.product', {
      landedCostAmount: auditField.listOf(money, 2),
    });
    expect(
      costLeakProblems([elsewhereMoney], ['catalog.product.repriced.after.landedCostAmount']),
    ).toEqual(['catalog.product.repriced.after.landedCostAmount: amount field named like a cost']);

    // Fields that are not amounts, and ordinary integers, pass.
    expect(
      costLeakProblems(
        [costChanged({ recordId: auditField.id(), seen: auditField.boolean() })],
        [],
      ),
    ).toEqual([]);
  });

  it('names, for every action, an owner whose folder exists (Hassan L4)', () => {
    const catalogue = graphs.get('api')!.get(AuditActionCatalogue);
    const unknown = catalogue
      .snapshot()
      .map((entry) => catalogue.get(entry.action)!)
      .filter((definition) => {
        const platform = /^platform\.(.+)$/.exec(definition.owner);
        return platform === null
          ? !MODULE_FOLDERS.includes(definition.owner)
          : !PLATFORM_FOLDERS.includes(platform[1]!);
      })
      .map((definition) => definition.action);

    expect(unknown).toEqual([]);
  });
});

describe('only the auditing modules bind an audit writer, each its own (Ali, condition 1, as 6b changes it)', () => {
  /**
   * Every provider token of a Nest module and of the submodules it imports, depth first. An
   * imported bounded-context module (`sellers` imports `identity` for its facade) is its own
   * case, not a submodule, so the walk does not enter it.
   */
  function providerTokens(module: object, seen = new Set<object>()): unknown[] {
    if (seen.has(module)) return [];
    seen.add(module);
    const providers = (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, module) ?? []) as Provider[];
    const imports = (Reflect.getMetadata(MODULE_METADATA.IMPORTS, module) ?? []) as unknown[];
    return [
      ...providers.map((provider) =>
        typeof provider === 'object' && 'provide' in provider ? provider.provide : provider,
      ),
      ...imports
        .filter((imported): imported is object => typeof imported === 'function')
        .filter((imported) => !(CORE_MODULES as readonly object[]).includes(imported))
        .flatMap((imported) => providerTokens(imported, seen)),
    ];
  }

  it('sees a binding when there is one, also in an imported submodule', () => {
    @Module({ providers: [PersistenceModule.auditWriterFor('alpha')] })
    class AlphaInfrastructureModule {}
    @Module({ imports: [AlphaInfrastructureModule] })
    class AlphaModule {}

    expect(providerTokens(AlphaModule)).toContain(AUDIT_WRITER);
  });

  it.each(CORE_MODULES.map((module) => [module.name, module] as const))(
    '%s provides an AUDIT_WRITER only if it is an auditing module',
    (name, module) => {
      expect(providerTokens(module).includes(AUDIT_WRITER)).toBe(
        (AUDITING_MODULES as readonly string[]).includes(name),
      );
    },
  );

  it('in the booted graph, only the auditing modules resolve an AUDIT_WRITER, each bound to its own folder', async () => {
    const moduleRef = await apiGraph();
    const binders = nestModulesOf(moduleRef)
      .filter((nestModule) => nestModule.providers.has(AUDIT_WRITER))
      .map((nestModule) => [
        nestModule.metatype.name,
        ownerOfWriter(nestModule.providers.get(AUDIT_WRITER)!.instance),
      ]);
    await moduleRef.close();

    expect(binders.sort()).toEqual([
      ['AgentsModule', 'agents'],
      ['AssistantModule', 'assistant'],
      // The audit's own rows: an operator opened an epoch of the chain (PA 9.1).
      ['AuditModule', 'platform.audit'],
      ['BlogModule', 'blog'],
      ['CatalogModule', 'catalog'],
      ['CertificationModule', 'certification'],
      ['CommissionPayoutsModule', 'commission-payouts'],
      ['CustomersModule', 'customers'],
      ['IdentityModule', 'identity'],
      ['InventoryModule', 'inventory'],
      ['LanguagesModule', 'languages'],
      ['ListsModule', 'lists'],
      ['LoyaltyModule', 'loyalty'],
      ['MarketingModule', 'marketing'],
      ['MembershipsModule', 'memberships'],
      ['NotificationsModule', 'notifications'],
      ['OrderingModule', 'ordering'],
      ['PaymentsModule', 'payments'],
      ['PricingModule', 'pricing'],
      ['PromotionsModule', 'promotions'],
      ['ReportingModule', 'reporting'],
      ['ReviewsModule', 'reviews'],
      ['SecurityModule', 'security'],
      ['SellersModule', 'sellers'],
      ['SettingsModule', 'settings'],
      ['ShippingModule', 'shipping'],
      ['StorefrontModule', 'storefront'],
      ['SystemRequestsModule', 'system-requests'],
      ['TaxModule', 'tax'],
      ['WalletModule', 'wallet'],
    ]);
  });

  it('binds every writer and registers every action list in the Nest module of its owner (Hassan L4)', async () => {
    const moduleRef = await apiGraph();
    const found: { module: string; kind: string; owner: unknown; allowed: string | null }[] = [];
    for (const nestModule of nestModulesOf(moduleRef)) {
      const module = nestModule.metatype.name;
      const allowed = ownerOfNestModule(module);
      for (const [token, wrapper] of nestModule.providers) {
        if (typeof token === 'symbol' && token.description?.startsWith('audit-actions:') === true) {
          // registerAuditActions' provider answers the owner it registered.
          found.push({ module, kind: 'actions', owner: wrapper.instance, allowed });
        } else if (token === AUDIT_WRITER) {
          found.push({ module, kind: 'writer', owner: ownerOfWriter(wrapper.instance), allowed });
        }
      }
    }
    await moduleRef.close();

    expect(found.map((entry) => [entry.module, entry.kind]).sort()).toEqual([
      ['AgentsModule', 'actions'],
      ['AgentsModule', 'writer'],
      ['AssistantModule', 'actions'],
      ['AssistantModule', 'writer'],
      ['AuditModule', 'actions'],
      ['AuditModule', 'writer'],
      ['BlogModule', 'actions'],
      ['BlogModule', 'writer'],
      ['CatalogModule', 'actions'],
      ['CatalogModule', 'writer'],
      ['CertificationModule', 'actions'],
      ['CertificationModule', 'writer'],
      ['CommissionPayoutsModule', 'actions'],
      ['CommissionPayoutsModule', 'writer'],
      ['CustomersModule', 'actions'],
      ['CustomersModule', 'writer'],
      ['IdentityModule', 'actions'],
      ['IdentityModule', 'writer'],
      ['InventoryModule', 'actions'],
      ['InventoryModule', 'writer'],
      ['LanguagesModule', 'actions'],
      ['LanguagesModule', 'writer'],
      ['ListsModule', 'actions'],
      ['ListsModule', 'writer'],
      ['LoyaltyModule', 'actions'],
      ['LoyaltyModule', 'writer'],
      ['MarketingModule', 'actions'],
      ['MarketingModule', 'writer'],
      ['MembershipsModule', 'actions'],
      ['MembershipsModule', 'writer'],
      ['NotificationsModule', 'actions'],
      ['NotificationsModule', 'writer'],
      ['OrderingModule', 'actions'],
      ['OrderingModule', 'writer'],
      ['PaymentsModule', 'actions'],
      ['PaymentsModule', 'writer'],
      ['PricingModule', 'actions'],
      ['PricingModule', 'writer'],
      ['PromotionsModule', 'actions'],
      ['PromotionsModule', 'writer'],
      ['ReportingModule', 'actions'],
      ['ReportingModule', 'writer'],
      ['ReviewsModule', 'actions'],
      ['ReviewsModule', 'writer'],
      ['SecurityModule', 'actions'],
      ['SecurityModule', 'writer'],
      ['SellersModule', 'actions'],
      ['SellersModule', 'writer'],
      ['SettingsModule', 'actions'],
      ['SettingsModule', 'writer'],
      ['ShippingModule', 'actions'],
      ['ShippingModule', 'writer'],
      ['StorefrontModule', 'actions'],
      ['StorefrontModule', 'writer'],
      ['SystemRequestsModule', 'actions'],
      ['SystemRequestsModule', 'writer'],
      ['TaxModule', 'actions'],
      ['TaxModule', 'writer'],
      ['WalletModule', 'actions'],
      ['WalletModule', 'writer'],
    ]);
    expect(found.filter((entry) => entry.owner !== entry.allowed)).toEqual([]);
  });

  it('maps Nest modules to the owners they may name', () => {
    expect(ownerOfNestModule('IdentityModule')).toBe('identity');
    expect(ownerOfNestModule('CommissionPayoutsModule')).toBe('commission-payouts');
    expect(ownerOfNestModule('AuditModule')).toBe('platform.audit');
    expect(ownerOfNestModule('AppModule')).toBeNull();
    expect(ownerOfFile(path.join('modules', 'identity', 'identity.module.ts'))).toBe('identity');
    expect(ownerOfFile(path.join('modules', 'identity', 'domain', 'audit', 'index.ts'))).toBeNull();
    expect(ownerOfFile(path.join('platform', 'ai', 'ai.module.ts'))).toBe('platform.ai');
    expect(ownerOfFile('app.module.ts')).toBeNull();
  });

  // The provider walks see only the tokens; a wrapping factory or a renamed token would slip
  // past them. So the source is scanned too (Hassan L4): outside their definitions,
  // `registerAuditActions('<owner>', ...)` and `PersistenceModule.auditWriterFor('<owner>')`
  // appear at most once per file, as a call with a literal owner that is the file's own
  // folder's, besides an import of the name. Nothing else names the writer's implementation.
  it('calls registerAuditActions and auditWriterFor only with the owner of the folder they are in (Hassan L4)', () => {
    const WRITER_DEFINITION = path.join('platform', 'persistence', 'persistence.module.ts');
    const ACTIONS_DEFINITION = path.join('platform', 'audit', 'audit-action-catalogue.ts');
    const IMPLEMENTATION = path.join('platform', 'persistence', 'audit', 'prisma-audit-writer.ts');
    const HELPERS = [
      {
        name: 'auditWriterFor',
        definition: WRITER_DEFINITION,
        call: /(?<![.\w])PersistenceModule\.auditWriterFor\('([^']*)'\)/g,
      },
      {
        name: 'registerAuditActions',
        definition: ACTIONS_DEFINITION,
        call: /(?<![.\w])registerAuditActions\('([^']*)',/g,
      },
    ];
    const offenders: string[] = [];
    const calls: string[] = [];

    for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
        continue;
      }
      const file = path.relative(SRC, path.join(entry.parentPath, entry.name));
      if (file === IMPLEMENTATION) continue;
      // Comments may name the helpers (their own documentation does); code may not.
      const code = readFileSync(path.join(SRC, file), 'utf8')
        .replaceAll(/\/\*[\s\S]*?\*\//g, '')
        .replaceAll(/\/\/.*$/gm, '');
      if (file !== WRITER_DEFINITION && /prisma-audit-writer|createAuditWriter/.test(code)) {
        offenders.push(`${file}: names the writer's implementation`);
      }
      for (const helper of HELPERS) {
        if (file === helper.definition) continue;
        const uses = code.split(helper.name).length - 1;
        if (uses === 0) continue;
        const called = [...code.matchAll(helper.call)];
        const imported = new RegExp(`import\\s*\\{[^}]*\\b${helper.name}\\b[^}]*\\}\\s*from`).test(
          code,
        )
          ? 1
          : 0;
        if (called.length > 1 || called.length + imported !== uses) {
          offenders.push(
            `${file}: ${helper.name} is used other than as one call with a literal owner`,
          );
          continue;
        }
        for (const [, owner] of called) {
          calls.push(`${file}: ${helper.name}('${owner}')`);
          if (owner !== ownerOfFile(file)) {
            offenders.push(`${file}: ${helper.name}('${owner}') does not name its own folder`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
    expect(calls.sort()).toEqual([
      `${path.join('modules', 'agents', 'agents.module.ts')}: auditWriterFor('agents')`,
      `${path.join('modules', 'agents', 'agents.module.ts')}: registerAuditActions('agents')`,
      `${path.join('modules', 'assistant', 'assistant.module.ts')}: auditWriterFor('assistant')`,
      `${path.join('modules', 'assistant', 'assistant.module.ts')}: registerAuditActions('assistant')`,
      `${path.join('modules', 'blog', 'blog.module.ts')}: auditWriterFor('blog')`,
      `${path.join('modules', 'blog', 'blog.module.ts')}: registerAuditActions('blog')`,
      `${path.join('modules', 'catalog', 'catalog.module.ts')}: auditWriterFor('catalog')`,
      `${path.join('modules', 'catalog', 'catalog.module.ts')}: registerAuditActions('catalog')`,
      `${path.join('modules', 'certification', 'certification.module.ts')}: auditWriterFor('certification')`,
      `${path.join('modules', 'certification', 'certification.module.ts')}: registerAuditActions('certification')`,
      `${path.join('modules', 'commission-payouts', 'commission-payouts.module.ts')}: auditWriterFor('commission-payouts')`,
      `${path.join('modules', 'commission-payouts', 'commission-payouts.module.ts')}: registerAuditActions('commission-payouts')`,
      `${path.join('modules', 'customers', 'customers.module.ts')}: auditWriterFor('customers')`,
      `${path.join('modules', 'customers', 'customers.module.ts')}: registerAuditActions('customers')`,
      `${path.join('modules', 'identity', 'identity.module.ts')}: auditWriterFor('identity')`,
      `${path.join('modules', 'identity', 'identity.module.ts')}: registerAuditActions('identity')`,
      `${path.join('modules', 'inventory', 'inventory.module.ts')}: auditWriterFor('inventory')`,
      `${path.join('modules', 'inventory', 'inventory.module.ts')}: registerAuditActions('inventory')`,
      `${path.join('modules', 'languages', 'languages.module.ts')}: auditWriterFor('languages')`,
      `${path.join('modules', 'languages', 'languages.module.ts')}: registerAuditActions('languages')`,
      `${path.join('modules', 'lists', 'lists.module.ts')}: auditWriterFor('lists')`,
      `${path.join('modules', 'lists', 'lists.module.ts')}: registerAuditActions('lists')`,
      `${path.join('modules', 'loyalty', 'loyalty.module.ts')}: auditWriterFor('loyalty')`,
      `${path.join('modules', 'loyalty', 'loyalty.module.ts')}: registerAuditActions('loyalty')`,
      `${path.join('modules', 'marketing', 'marketing.module.ts')}: auditWriterFor('marketing')`,
      `${path.join('modules', 'marketing', 'marketing.module.ts')}: registerAuditActions('marketing')`,
      `${path.join('modules', 'memberships', 'memberships.module.ts')}: auditWriterFor('memberships')`,
      `${path.join('modules', 'memberships', 'memberships.module.ts')}: registerAuditActions('memberships')`,
      `${path.join('modules', 'notifications', 'notifications.module.ts')}: auditWriterFor('notifications')`,
      `${path.join('modules', 'notifications', 'notifications.module.ts')}: registerAuditActions('notifications')`,
      `${path.join('modules', 'ordering', 'ordering.module.ts')}: auditWriterFor('ordering')`,
      `${path.join('modules', 'ordering', 'ordering.module.ts')}: registerAuditActions('ordering')`,
      `${path.join('modules', 'payments', 'payments.module.ts')}: auditWriterFor('payments')`,
      `${path.join('modules', 'payments', 'payments.module.ts')}: registerAuditActions('payments')`,
      `${path.join('modules', 'pricing', 'pricing.module.ts')}: auditWriterFor('pricing')`,
      `${path.join('modules', 'pricing', 'pricing.module.ts')}: registerAuditActions('pricing')`,
      `${path.join('modules', 'promotions', 'promotions.module.ts')}: auditWriterFor('promotions')`,
      `${path.join('modules', 'promotions', 'promotions.module.ts')}: registerAuditActions('promotions')`,
      `${path.join('modules', 'reporting', 'reporting.module.ts')}: auditWriterFor('reporting')`,
      `${path.join('modules', 'reporting', 'reporting.module.ts')}: registerAuditActions('reporting')`,
      `${path.join('modules', 'reviews', 'reviews.module.ts')}: auditWriterFor('reviews')`,
      `${path.join('modules', 'reviews', 'reviews.module.ts')}: registerAuditActions('reviews')`,
      `${path.join('modules', 'security', 'security.module.ts')}: auditWriterFor('security')`,
      `${path.join('modules', 'security', 'security.module.ts')}: registerAuditActions('security')`,
      `${path.join('modules', 'sellers', 'sellers.module.ts')}: auditWriterFor('sellers')`,
      `${path.join('modules', 'sellers', 'sellers.module.ts')}: registerAuditActions('sellers')`,
      `${path.join('modules', 'settings', 'settings.module.ts')}: auditWriterFor('settings')`,
      `${path.join('modules', 'settings', 'settings.module.ts')}: registerAuditActions('settings')`,
      `${path.join('modules', 'shipping', 'shipping.module.ts')}: auditWriterFor('shipping')`,
      `${path.join('modules', 'shipping', 'shipping.module.ts')}: registerAuditActions('shipping')`,
      `${path.join('modules', 'storefront', 'storefront.module.ts')}: auditWriterFor('storefront')`,
      `${path.join('modules', 'storefront', 'storefront.module.ts')}: registerAuditActions('storefront')`,
      `${path.join('modules', 'system-requests', 'system-requests.module.ts')}: auditWriterFor('system-requests')`,
      `${path.join('modules', 'system-requests', 'system-requests.module.ts')}: registerAuditActions('system-requests')`,
      `${path.join('modules', 'tax', 'tax.module.ts')}: auditWriterFor('tax')`,
      `${path.join('modules', 'tax', 'tax.module.ts')}: registerAuditActions('tax')`,
      `${path.join('modules', 'wallet', 'wallet.module.ts')}: auditWriterFor('wallet')`,
      `${path.join('modules', 'wallet', 'wallet.module.ts')}: registerAuditActions('wallet')`,
      `${path.join('platform', 'audit', 'audit.module.ts')}: auditWriterFor('platform.audit')`,
      `${path.join('platform', 'audit', 'audit.module.ts')}: registerAuditActions('platform.audit')`,
    ]);
  });
});

describe('a module reaches only its own audit writer (PA 2)', () => {
  function compileWith(...extra: object[]): Promise<unknown> {
    return Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ APP_ROLE: 'api' }),
          logDestination: pino.destination(devNull),
        }),
        ...(extra as never[]),
      ],
    }).compile();
  }

  it('cannot resolve an AUDIT_WRITER it did not bind: no module exports one', async () => {
    @Module({ providers: [{ provide: 'ROGUE', inject: [AUDIT_WRITER], useFactory: () => 1 }] })
    class RogueModule {}

    await expect(compileWith(RogueModule)).rejects.toThrow(/can't resolve dependencies/i);
  });

  it("cannot resolve another module's writer, even once one module binds it", async () => {
    @Module({ providers: [PersistenceModule.auditWriterFor('alpha')] })
    class AlphaModule {}
    @Module({ providers: [{ provide: 'ROGUE', inject: [AUDIT_WRITER], useFactory: () => 1 }] })
    class RogueModule {}

    await expect(compileWith(AlphaModule, RogueModule)).rejects.toThrow(
      /can't resolve dependencies/i,
    );
  });

  it('exports, from no module of the graph, anything that hands out a writer by owner', async () => {
    const moduleRef = await apiGraph();
    const offenders: string[] = [];
    for (const nestModule of nestModulesOf(moduleRef)) {
      for (const token of nestModule.exports) {
        let instance: unknown;
        try {
          instance = moduleRef.get(token as symbol, { strict: false });
        } catch {
          continue; // A re-exported module, not a provider.
        }
        if (
          typeof instance === 'object' &&
          instance !== null &&
          ('record' in instance || 'forOwner' in instance || 'forModule' in instance)
        ) {
          offenders.push(`${nestModule.metatype.name}:${String(token)}`);
        }
      }
    }
    await moduleRef.close();

    expect(offenders).toEqual([]);
  });

  it('refuses a malformed owner when the binding is declared', () => {
    for (const owner of ['platform', 'Identity', 'identity.role', 'platform.ai.x', '']) {
      expect(() => PersistenceModule.auditWriterFor(owner)).toThrow(/module name/);
    }
  });
});
