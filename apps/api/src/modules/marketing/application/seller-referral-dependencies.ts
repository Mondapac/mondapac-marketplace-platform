import type { CallContext, Clock, Id, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { SheetWriter } from '../../../platform/list-export';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { SellerReferralRejected } from '../domain/events';
import {
  freeSlotOf,
  type PublishedReferralTerms,
  type ReferralRejectReason,
  type SellerReferral,
} from '../domain/seller-referral';
import type { GeneralCommission } from './ports/general-commission';
import type {
  ReferralRewardTax,
  MarketingPolicy,
  MarketingSettings,
} from './ports/marketing-policy';
import type { PaymentFees } from './ports/payment-fees';
import type { ReferralBankAccounts, ReferralSales, ReferralShops } from './ports/referral-facts';
import type { ReferralRewards } from './ports/referral-rewards';
import type {
  ReferralCodes,
  ReferralUpdate,
  SellerReferralRepository,
} from './ports/seller-referral.repository';
import type { SourceRepository } from './ports/source.repository';

/** What the use cases of the shop referral need (marketing plan PR 3.5). */
export interface SellerReferralDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly referrals: SellerReferralRepository;
  /** The one source of a shop (ADR-0065), claimed together with its referral. */
  readonly sources: SourceRepository;
  readonly codes: ReferralCodes;
  readonly shops: ReferralShops;
  readonly sales: ReferralSales;
  readonly bankAccounts: ReferralBankAccounts;
  readonly rewards: ReferralRewards;
  readonly generalCommission: GeneralCommission;
  readonly policy: MarketingPolicy & ReferralRewardTax;
  readonly paymentFees: PaymentFees;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  /** Writes the XLSX file of the admin's list. */
  readonly sheetWriter: SheetWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** The Market's settings when it lets shops invite shops; else null: the feature is off. */
export function referralSettings(
  deps: SellerReferralDependencies,
  context: CallContext,
): MarketingSettings | null {
  const settings = deps.policy.settings(context.market);
  return settings?.sellerReferral === true && settings.takesCommission ? settings : null;
}

/** Marks a referral whose goal is reached as earned, within the referring shop's yearly limit. */
export async function reachReferral(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
  terms: PublishedReferralTerms,
  timeZone: string,
  decidedBy: Id<'Account'> | null,
): Promise<{ readonly next: SellerReferral; readonly outcome: ReferralUpdate }> {
  const now = deps.clock.now();
  const { year } = now.toZonedDateTimeISO(timeZone);
  const taken = await deps.referrals.takenSlots(context.market, referral.referringSellerId, year);
  const slot = freeSlotOf(taken, terms.yearlyLimit);
  const next: SellerReferral = {
    ...referral,
    status: 'REACHED',
    identityHolds: [],
    referrerReward: slot === null ? null : { year, slot },
    decidedAt: now,
    decidedByAccountId: decidedBy,
    version: referral.version + 1,
  };
  return { next, outcome: await deps.referrals.update(context.market, next) };
}

/**
 * Closes a referral, whoever decided it. Its rewards are taken back outside this unit, by the event
 * it writes (`closeReferralRewards`), and by the hourly check when that did not come through.
 */
export async function rejectReferral(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
  rejectReason: ReferralRejectReason,
  decidedBy: Id<'Account'> | null,
): Promise<{ readonly next: SellerReferral; readonly outcome: ReferralUpdate }> {
  const next: SellerReferral = {
    ...referral,
    status: 'REJECTED',
    identityHolds: [],
    rejectReason,
    referrerReward: null,
    rewardState: 'CANCELLING',
    givingSince: null,
    decidedAt: deps.clock.now(),
    decidedByAccountId: decidedBy,
    version: referral.version + 1,
  };
  const outcome = await deps.referrals.update(context.market, next);
  if (outcome === 'updated') {
    await deps.outbox.append(context, [
      SellerReferralRejected.record({
        aggregateId: next.id,
        aggregateVersion: next.version,
        occurredAt: deps.clock.now(),
        payload: { referralId: next.id },
      }),
    ]);
  }
  return { next, outcome };
}
