import type { Temporal } from '@mondapac/shared-kernel';

/**
 * Every step-up action key of the platform, for the audit row's closed list (an audit field is an
 * enum, never free text). It is also the allow-list of the admin verify route and the seller
 * policy screen: a registered key missing here is refused as `step-up.action-unknown`, so its
 * action can never be done (BUG-049). A module adds its key here when it registers the action;
 * test/contracts/step-up-action-keys.contract.spec.ts checks, against the booted registry, that
 * this list and the registered actions are exactly the same keys.
 */
export const STEP_UP_ACTION_KEYS = [
  'agents.join-code.issue',
  'assistant.seller-settings.change',
  'assistant.settings.resume',
  'blog.post.self-approve',
  'catalog.business-activity.retire',
  'catalog.category-review.change',
  'catalog.category-tax.change',
  'catalog.offer-review-stop.change',
  'catalog.offer.delete',
  'catalog.photo-cutout.change',
  'catalog.photo-studio.change',
  'catalog.photo-studio.reprocess',
  'catalog.seller-category-exception.change',
  'catalog.tax-category.override',
  'certification.type-approval-rule.change',
  'certification.type.self-approve',
  'commission-payouts.commission-rate.edit',
  'commission-payouts.dispute.attribute',
  'commission-payouts.market-commission.cancel',
  'commission-payouts.market-commission.schedule',
  'commission-payouts.money-check.close',
  'commission-payouts.payout-hold.place',
  'commission-payouts.payout-hold.release',
  'commission-payouts.payout-terms.edit',
  'commission-payouts.payout.approve',
  'customers.account-deletion-settings.change',
  'customers.buyer-account.delete',
  'customers.customer-email.change',
  'customers.customers.export',
  'identity.admin-team.change-role',
  'identity.admin-team.enable',
  'identity.admin-team.invite',
  'identity.admin-team.reset-second-factor',
  'identity.platform-roles.change',
  'identity.second-factor.manage',
  'identity.seller-panel.open',
  'identity.team.change-role',
  'identity.team.invite-remove',
  'languages.language.publish',
  'languages.mail-translation.approve',
  'loyalty.member.export',
  'loyalty.points-limit.approve',
  'loyalty.points-limit.cancel',
  'loyalty.points-limit.change',
  'loyalty.points.correct',
  'loyalty.program.publish',
  'marketing.campaign-budget.approve',
  'marketing.campaign-email.send',
  'marketing.seller-referral-terms.publish',
  'marketing.seller-referral.decide',
  'memberships.member.export',
  'memberships.member.grant',
  'memberships.plan.change',
  'notifications.automatic-mail.change-times',
  'notifications.automatic-mail.switch-on',
  'notifications.mail-text.publish',
  'notifications.mail-text.return-all',
  'ordering.delivery.rebook',
  'ordering.payment-window.change',
  'ordering.pickup-code.reissue',
  'ordering.refund-limits.change',
  'ordering.ship-to-retention.change',
  'payments.connected-account.close',
  'payments.payout-account-report.manage',
  'payments.payout-account.change',
  'payments.stripe-event.rerun',
  'pricing.price.change',
  'promotions.coupon.approve',
  'promotions.free-delivery.change',
  'promotions.platform-funding.approve',
  'promotions.promotion-limit.approve',
  'promotions.promotion-limit.cancel',
  'promotions.promotion-limit.change',
  'promotions.referral.reopen',
  'reviews.review.moderate',
  'security.audit-integrity.export',
  'security.audit-log.export',
  'sellers.business-activity.change',
  'sellers.minimum-order-limit.cancel',
  'sellers.minimum-order-limit.change',
  'sellers.offer-review-stop.change',
  'sellers.offer-review-trust.change',
  'sellers.service-area.save',
  'sellers.service-area.switch',
  'sellers.store-terms.change',
  'sellers.tax-registration.change',
  'settings.agents.change',
  'settings.ai-capability.resume',
  'settings.ai-evaluation.run',
  'settings.ai-gateway-emergency-stop.resume',
  'settings.ai-gateway-limits.raise',
  'settings.ai-in-house.raise',
  'settings.ai-models.change',
  'settings.ai-settings.revert',
  'settings.business-details.change',
  'settings.connections.change',
  'settings.content.change',
  'settings.couriers.change',
  'settings.food-data.change',
  'settings.law-rule.approve',
  'settings.law-rule.cancel',
  'settings.law-rule.hold',
  'settings.law-rule.schedule',
  'settings.mail-sending.change',
  'settings.offer-review-emergency-stop.change',
  'settings.offer-review.change',
  'settings.order-acceptance.change',
  'settings.reviews.change',
  'settings.seller-sign-up.change',
  'settings.sign-in-methods.change',
  'settings.tax-control.change',
  'shipping.courier-invoice.confirm',
  'shipping.courier-invoice.enter-gst',
  'shipping.courier-invoice.void',
  'shipping.delivery-limit.cancel',
  'shipping.delivery-limit.change',
  'storefront.legal-page.publish',
  'storefront.seo.change-protected',
  'system-requests.policy.change',
  'system-requests.request.decide-high',
  'tax.adviser-answer.record',
  'tax.adviser-answer.withdraw',
  'tax.own-registration.record',
  'tax.own-registration.withdraw',
  'tax.rate-version.cancel',
  'tax.rate-version.schedule',
  'wallet.credit.approve',
  'wallet.credit.issue',
  'wallet.credit.settle',
  'wallet.credit.spend',
  'wallet.limit.approve',
  'wallet.limit.cancel',
  'wallet.limit.change',
  'wallet.settings.change',
] as const;

/**
 * Whose panel an action belongs to (issue #491). A seller action follows the shop's rule and is
 * listed on the shop's policy screen; an admin action always asks a platform admin for a fresh
 * code (no per-shop rule) and is never listed to a shop. A customer action is proven by an emailed
 * code (marketing 3.1e), on its own route only. A declaration without one is a seller's.
 */
export type StepUpAudience = 'seller' | 'admin' | 'customer';

export function stepUpAudienceOf(action: { readonly audience?: StepUpAudience }): StepUpAudience {
  return action.audience ?? 'seller';
}

/**
 * The form of a proof's subject: an opaque name of the one record (and version) a code was given
 * for, such as `<record id>:<version>`. Compared exactly, never parsed. It arrives in a request, so
 * it is short and holds no free text; the `step_up_proofs_subject_check` CHECK is the same rule.
 */
export const STEP_UP_SUBJECT = /^[a-z0-9][a-z0-9._:-]{0,127}$/;

/**
 * What is wrong with the subject given for an action, or null when it fits: an action that binds a
 * subject needs a well-formed one, and any other action takes none.
 */
export function stepUpSubjectProblem(
  action: { readonly subjectBound?: true },
  subject: unknown,
): 'required' | 'unknown-field' | 'format' | null {
  if (action.subjectBound !== true) return subject === undefined ? null : 'unknown-field';
  if (subject === undefined) return 'required';
  return typeof subject === 'string' && STEP_UP_SUBJECT.test(subject) ? null : 'format';
}

/** A stored proof: a code was verified in this session for this one action at `verifiedAt`. */
export interface StepUpProof {
  readonly sessionId: string;
  readonly actionKey: string;
  readonly verifiedAt: Temporal.Instant;
}

/**
 * Whether a proof lets this session do this action now (issue #491): the same session, the same
 * action, fresh ({@link proofIsFresh}), and made with the current factor (a proof from before the
 * factor was activated does not count: removing or re-enrolling it ends every earlier proof).
 */
export function proofCovers(
  proof: StepUpProof | null,
  request: {
    readonly sessionId: string;
    readonly actionKey: string;
    readonly now: Temporal.Instant;
    readonly factorActivatedAt: Temporal.Instant | null;
    readonly minutes: number;
  },
): boolean {
  if (proof === null) return false;
  if (proof.sessionId !== request.sessionId || proof.actionKey !== request.actionKey) return false;
  if (
    request.factorActivatedAt !== null &&
    proof.verifiedAt.epochMilliseconds < request.factorActivatedAt.epochMilliseconds
  ) {
    return false;
  }
  return proofIsFresh(proof.verifiedAt, request.now, request.minutes);
}

/**
 * Whether an action asks for a fresh code (seller OTP policy). A locked action always does (the
 * platform floor); otherwise the seller's own rule decides, and a missing rule means the default.
 */
export function stepUpRequired(
  action: { readonly defaultRequired: boolean; readonly locked: boolean },
  sellerRule: boolean | undefined,
): boolean {
  if (action.locked) return true;
  return sellerRule ?? action.defaultRequired;
}

/** Whether a code verified at `verifiedAt` still covers its action at `now`. */
export function proofIsFresh(
  verifiedAt: Temporal.Instant,
  now: Temporal.Instant,
  minutes: number,
): boolean {
  const age = now.epochMilliseconds - verifiedAt.epochMilliseconds;
  return age >= 0 && age < minutes * 60_000;
}
