import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import * as ASSISTANT_STEP_UP from '../../src/modules/assistant/contracts/step-up';
import { BLOG_STEP_UP_ACTIONS } from '../../src/modules/blog/contracts/step-up';
import { CATALOG_STEP_UP_ACTIONS } from '../../src/modules/catalog/contracts/step-up';
import { CERTIFICATION_STEP_UP_ACTIONS } from '../../src/modules/certification/contracts/step-up';
import { COMMISSION_PAYOUTS_STEP_UP_ACTIONS } from '../../src/modules/commission-payouts/contracts/step-up';
import { CUSTOMERS_STEP_UP_ACTIONS } from '../../src/modules/customers/contracts/step-up';
import * as IDENTITY_STEP_UP from '../../src/modules/identity/contracts/step-up';
import { LOYALTY_STEP_UP_ACTIONS } from '../../src/modules/loyalty/contracts/step-up';
import { MARKETING_STEP_UP_ACTIONS } from '../../src/modules/marketing/contracts/step-up';
import * as MEMBERSHIPS_STEP_UP from '../../src/modules/memberships/contracts/step-up';
import { ORDERING_STEP_UP_ACTIONS } from '../../src/modules/ordering/contracts/step-up';
import { PAYMENTS_STEP_UP_ACTIONS } from '../../src/modules/payments/contracts/step-up';
import { PRICING_STEP_UP_ACTIONS } from '../../src/modules/pricing/contracts/step-up';
import { PROMOTIONS_STEP_UP_ACTIONS } from '../../src/modules/promotions/contracts/step-up';
import { REVIEWS_STEP_UP_ACTIONS } from '../../src/modules/reviews/contracts/step-up';
import { SELLERS_STEP_UP_ACTIONS } from '../../src/modules/sellers/contracts/step-up';
import * as SETTINGS_STEP_UP from '../../src/modules/settings/contracts/step-up';
import { SHIPPING_STEP_UP_ACTIONS } from '../../src/modules/shipping/contracts/step-up';
import { SYSTEM_REQUESTS_STEP_UP_ACTIONS } from '../../src/modules/system-requests/contracts/step-up';
import { TAX_STEP_UP_ACTIONS } from '../../src/modules/tax/contracts/step-up';
import { WALLET_STEP_UP_ACTIONS } from '../../src/modules/wallet/contracts/step-up';
import type { StepUpActionDeclaration } from '../../src/platform/authz';

// Every step-up action is either guarded by `@RequiresStepUp` on a route, or listed here with the
// use case that spends a code in the request itself. A typo in a decorator key would otherwise
// fail closed (503) only at request time.
const ENFORCED_INSIDE_THE_FLOW = [
  'identity.seller-panel.open', // OpenSellerPanel: every opening, for that seller only
  'identity.second-factor.manage', // second-factor remove and recovery-codes use cases
  'commission-payouts.market-commission.schedule', // scheduleMarketCommission: every one, for that value, start and predecessor only
  'commission-payouts.market-commission.cancel', // cancelMarketCommission: every one, for that version only
  'commission-payouts.commission-rate.edit', // scheduleSellerRate and cancelSellerRate: every one, for that seller's change only
  'commission-payouts.payout-terms.edit', // scheduleSellerSetting and cancelSellerSetting: every one, for that seller's change only
  'commission-payouts.payout.approve', // approvePayout: every one, for that payout, total and reason only
  'commission-payouts.money-check.close', // closeMoneyDifference: every one, for that difference only
  'payments.stripe-event.rerun', // rerunStripeEvent: every one, for that event and its failed round only
  'payments.connected-account.close', // closeConnectedAccount: every one, for that seller only
  'payments.payout-account-report.manage', // reportForSeller and resolveReport: every one, for that change and step only
  'payments.payout-account.change', // the payout-account flow asks for a code in its request
  'blog.post.self-approve', // approvePost spends the code only when the approver wrote or sent the post
  'catalog.category-tax.change', // setCategoryTaxRule: always; CategoryMove: when inherited tax changes
  'catalog.tax-category.override', // confirm of a product tax correction: always, for that stored batch only
  'certification.type.self-approve', // approveTypeProposal: only when the proposer approves alone
  'certification.type-approval-rule.change', // TypeApprovalRuleChange: every change that saves something
  'promotions.platform-funding.approve', // the create, edit and budget use cases spend a code only above the Market step-up amount
  'promotions.coupon.approve', // approveApology and approveGiftCoupon: every approval, for that coupon and its amount only
  'promotions.free-delivery.change', // setFreeDelivery: switching on, a mode change, or any lower amount, for the version seen
  'loyalty.points-limit.change', // changeLimit: every one, for that setting, amount and predecessor only
  'loyalty.points-limit.approve', // approveLimit: every one, for that change only
  'loyalty.points-limit.cancel', // cancelLimit: every one, for that change only
  'loyalty.points.correct', // correctMemberPoints, in the unit that corrects or files the request
  'loyalty.member.export', // exportMembers, in the unit that picks the rows
  'loyalty.program.publish', // publishProgram, cancelProgramChange, and switchRedemption to on: every one that saves something
  'marketing.seller-referral-terms.publish', // publishReferralTerms: every publication
  'marketing.seller-referral.decide', // decideSellerReferral: every approval of a held one
  'marketing.campaign-budget.approve', // schedule and edit spend a code only above the Market step-up amount, or with no limit
  'marketing.campaign-email.send', // schedule and approve of a campaign email always spend a code, for that email only
  'notifications.automatic-mail.change-times', // changeAutomaticMailTimes: every change, for those hours of that message over that version only
  'notifications.automatic-mail.switch-on', // switchAutomaticMail: switching a message on, for that message at that version only
  'notifications.mail-text.publish', // publishMailText: every publish, for the words of that draft at that version only
  'notifications.mail-text.return-all', // returnAllMailTexts: always
  'ordering.payment-window.change', // setPaymentWindow: every change, for those minutes over that version only
  'system-requests.request.decide-high', // approve, reject and withdraw spend a code only for a high-risk request
  // AI Gateway (design section 8): each spends a code in its use case's unit, only for a change
  // that allows more AI (or, for the models and a revert, for every change that saves).
  'settings.ai-gateway-limits.raise', // ChangeAiGatewayLimits: raising or lifting a cap
  'settings.ai-gateway-emergency-stop.resume', // ChangeAiGatewayEmergencyStop: the stop switched off
  'settings.ai-models.change', // ChangeAiModels: every change that saves something
  'settings.ai-in-house.raise', // ChangeAiInHouse: a change that sends more to the in-house model (G6b)
  'settings.ai-capability.resume', // ChangeAiCapabilities and ChangeAiSetting: a capability switched on (G4d3)
  'settings.ai-settings.revert', // RevertAiGatewaySetting and RevertAiModelsSetting: every panel revert (G4d3)
  'assistant.settings.resume', // setAssistantSettings: the assistant switched on (G4d3)
  'assistant.seller-settings.change', // setSellerAssistantSettings: every change but switching off
  'catalog.photo-cutout.change', // setPhotoCutout: every change but switching the cutout off
  'catalog.photo-studio.change', // setPhotoStudioSettings: every change but switching the studio off
  'shipping.courier-invoice.enter-gst', // enterCourierInvoiceGst: only for a confirmed invoice, at that version only
  'shipping.courier-invoice.void', // voidCourierInvoice: only for an invoice that was confirmed
  'catalog.photo-studio.reprocess', // startPhotoStudioReprocess: only when a photo waits
  'settings.connections.change', // applyConnectionDraft and the restore, remove, leaked and confirm commands: every one, for that draft or service at its version only
  'settings.law-rule.approve', // ApproveLawRuleProposal: every one, for that proposal only
  'settings.law-rule.cancel', // CancelLawRuleChange: every one, for that version only
  'settings.law-rule.hold', // DecideLawRuleHold: every one, for that rule, its last decision and that way only
  'settings.law-rule.schedule', // ScheduleLawRuleChange: every one, for exactly the change previewed
  'settings.tax-control.change', // ApproveTaxProposal: every one, for that proposal at the setting's version only
  'tax.adviser-answer.record', // recordAdviserAnswer: every one, for that version of the draft only
  'tax.adviser-answer.withdraw', // withdrawAdviserAnswer: every one, for that version of the row only
  'tax.own-registration.record', // recordOwnRegistration: every one, for that version of the draft only
  'tax.own-registration.withdraw', // withdrawOwnRegistration: every one, for that version of the row only
  'tax.rate-version.schedule', // scheduleRateVersion: every one, for that version of the row only
  'tax.rate-version.cancel', // cancelRateVersion: every one, for that version of the row only
  'promotions.promotion-limit.change', // changeLimit: every one, for that setting, amount and predecessor only
  'promotions.promotion-limit.approve', // approveLimit: every one, for that change only
  'promotions.promotion-limit.cancel', // cancelLimit: every one, for that change only
  'promotions.referral.reopen', // reopenReferral: every one, for that referral only
  'shipping.delivery-limit.change', // changeLimit: every one, for that setting, amount and predecessor only
  'shipping.delivery-limit.cancel', // cancelLimit: every one, for that change only
  'sellers.minimum-order-limit.change', // changeLimit, as for shipping
  'sellers.minimum-order-limit.cancel', // cancelLimit, as for shipping
  'sellers.tax-registration.change', // TaxRegistrationApply: every prepared change, for that draft at its version only
  'wallet.limit.change', // changeLimit: every one, for that amount over that change only
  'wallet.limit.approve', // approveLimit: every one, for that change only
  'wallet.limit.cancel', // cancelLimit: every one, for that change only
  'wallet.credit.settle', // settle, approve and reject of a settlement: every one, for that customer or that settlement only
  'wallet.credit.spend', // a buyer action (ADR-0066): IdentityFacade.creditSpendCheck, no decorator opens it
];

/**
 * The step-up constants a decorator may name instead of a literal key (settings' controller uses
 * and identity's admin team controller use them): each exported string of these contracts files,
 * by its name.
 */
const KEY_CONSTANTS: ReadonlyMap<string, string> = new Map(
  [ASSISTANT_STEP_UP, IDENTITY_STEP_UP, MEMBERSHIPS_STEP_UP, SETTINGS_STEP_UP].flatMap(
    (namespace) =>
      Object.entries(namespace as Readonly<Record<string, unknown>>).flatMap(([name, value]) =>
        typeof value === 'string' ? [[name, value] as const] : [],
      ),
  ),
);

const sourceRoot = path.resolve(__dirname, '../../src');

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return controllerFiles(full);
    return full.endsWith('.controller.ts') ? [full] : [];
  });
}

describe('step-up enforcement contract', () => {
  const actions: readonly StepUpActionDeclaration[] = [
    ...ASSISTANT_STEP_UP.ASSISTANT_STEP_UP_ACTIONS,
    ...BLOG_STEP_UP_ACTIONS,
    ...CATALOG_STEP_UP_ACTIONS,
    ...CERTIFICATION_STEP_UP_ACTIONS,
    ...COMMISSION_PAYOUTS_STEP_UP_ACTIONS,
    ...CUSTOMERS_STEP_UP_ACTIONS,
    ...IDENTITY_STEP_UP.IDENTITY_STEP_UP_ACTIONS,
    ...LOYALTY_STEP_UP_ACTIONS,
    ...MARKETING_STEP_UP_ACTIONS,
    ...MEMBERSHIPS_STEP_UP.MEMBERSHIPS_STEP_UP_ACTIONS,
    ...ORDERING_STEP_UP_ACTIONS,
    ...PAYMENTS_STEP_UP_ACTIONS,
    ...PRICING_STEP_UP_ACTIONS,
    ...PROMOTIONS_STEP_UP_ACTIONS,
    ...REVIEWS_STEP_UP_ACTIONS,
    ...SELLERS_STEP_UP_ACTIONS,
    ...SETTINGS_STEP_UP.SETTINGS_STEP_UP_ACTIONS,
    ...SHIPPING_STEP_UP_ACTIONS,
    ...SYSTEM_REQUESTS_STEP_UP_ACTIONS,
    ...TAX_STEP_UP_ACTIONS,
    ...WALLET_STEP_UP_ACTIONS,
  ];
  const registered = actions.map((action) => action.key);
  const used = new Set(
    controllerFiles(sourceRoot).flatMap((file) =>
      [
        ...readFileSync(file, 'utf8').matchAll(
          /@RequiresStepUp\((?:'([^']+)'|([A-Z][A-Z0-9_]*))\)/g,
        ),
      ].flatMap((m) => {
        // A constant of a contracts file not listed in KEY_CONSTANTS is not resolved here.
        const key = m[1] ?? KEY_CONSTANTS.get(m[2]!);
        return key === undefined ? [] : [key];
      }),
    ),
  );

  it('every decorator key is a registered action', () => {
    expect([...used].filter((key) => !registered.includes(key))).toEqual([]);
  });

  // The guard knows no subject and answers 503 for such an action: its use case spends the proof.
  it('no action that binds a subject is behind the route decorator', () => {
    const bound = actions.filter((action) => action.subjectBound).map((action) => action.key);
    expect(bound.filter((key) => used.has(key))).toEqual([]);
  });

  it('every registered action is guarded by a route or listed as enforced in its flow', () => {
    expect(
      registered.filter((key) => !used.has(key) && !ENFORCED_INSIDE_THE_FLOW.includes(key)),
    ).toEqual([]);
  });
});
