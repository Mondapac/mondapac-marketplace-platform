import { ApiProperty } from '@nestjs/swagger';
import type { OpenedReferralCode } from '../application/use-cases/open-referral-code.use-case';
import type { OwnReferralProgress } from '../application/use-cases/view-own-referral-progress.use-case';
import type { OwnReferrals } from '../application/use-cases/view-own-referrals.use-case';
import type { ReferralTermsView } from '../application/use-cases/view-referral-terms.use-case';
import type { ReferralDetails } from '../application/use-cases/view-seller-referral.use-case';
import {
  RATE_STARTS,
  REFERRAL_HOLD_REASONS,
  REFERRAL_PROGRESS,
  REFERRAL_REJECT_REASONS,
  REFERRAL_REWARD_STATES,
  REFERRAL_STATUSES,
  type PublishedReferralTerms,
  type ReferralReward,
} from '../domain/seller-referral';

// Bodies of the shop referral routes (marketing plan PR 3.5). Amounts are digit strings of minor
// units (ADR-0007); instants are ISO 8601 in UTC.

export class ReferralRateBody {
  @ApiProperty({ description: 'Basis points, from 0 to the commission rate of the Market.' })
  rateBps!: number;
  @ApiProperty({ minimum: 1, maximum: 24 }) months!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The most it can save; null for no limit.',
  })
  capMinor!: string | null;
}
export class ReferralAmountBody {
  @ApiProperty() amountMinor!: string;
  @ApiProperty({ minimum: 1, maximum: 24, description: 'To use within these months.' })
  months!: number;
}
export class ReferralRewardBody {
  @ApiProperty({ nullable: true, type: ReferralRateBody }) rate!: ReferralRateBody | null;
  @ApiProperty({ nullable: true, type: ReferralAmountBody }) amount!: ReferralAmountBody | null;
}

export class ReferralTermsPreviewRequest {
  @ApiProperty({ description: 'Off: no new shop is invited; the others go on.' }) open!: boolean;
  @ApiProperty({ description: 'What the new shop must sell: above zero.' }) goalMinor!: string;
  @ApiProperty({ minimum: 7, maximum: 365, description: 'Days after its approval.' })
  goalDays!: number;
  @ApiProperty({ minimum: 1, maximum: 100 }) yearlyLimit!: number;
  @ApiProperty({ type: ReferralRewardBody }) referrer!: ReferralRewardBody;
  @ApiProperty({ type: ReferralRewardBody }) shop!: ReferralRewardBody;
  @ApiProperty({ enum: [...RATE_STARTS], description: 'APPROVAL needs a rate for the shop.' })
  shopRateStart!: string;
}

export class ReferralTermsRequest extends ReferralTermsPreviewRequest {
  @ApiProperty({ description: 'The version in force when it was read; 0 before the first.' })
  expectedVersion!: number;
}

/** What a shop is told of the terms. */
export class ReferralOfferBody {
  @ApiProperty() version!: number;
  @ApiProperty() currency!: string;
  @ApiProperty() goalMinor!: string;
  @ApiProperty() goalDays!: number;
  @ApiProperty() yearlyLimit!: number;
  @ApiProperty({ type: ReferralRewardBody }) referrer!: ReferralRewardBody;
  @ApiProperty({ type: ReferralRewardBody }) shop!: ReferralRewardBody;
  @ApiProperty({ enum: [...RATE_STARTS] }) shopRateStart!: string;
}
export class ReferralTermsBody extends ReferralOfferBody {
  @ApiProperty() open!: boolean;
  @ApiProperty({ format: 'date-time' }) publishedAt!: string;
  @ApiProperty({ format: 'uuid' }) publishedByAccountId!: string;
}
export class ReferralTermsHistoryBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'False: the Market does not let shops invite shops; read only.' })
  enabled!: boolean;
  @ApiProperty({ description: "False while the Market's tax answer is open: rewards wait." })
  rewardsAllowed!: boolean;
  @ApiProperty({ nullable: true, type: Number, description: 'The commission rate of the Market.' })
  maxRateBps!: number | null;
  @ApiProperty({ type: [ReferralTermsBody], description: 'Newest first; the first is in force.' })
  versions!: ReferralTermsBody[];
}

export class SellerReferralBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ format: 'uuid' }) referringSellerId!: string;
  @ApiProperty({ enum: [...REFERRAL_STATUSES] }) status!: string;
  @ApiProperty({ format: 'date-time' }) joinedAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) approvedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) goalEndsAt!: string | null;
  @ApiProperty() countedMinor!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) countedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  goalReachedAt!: string | null;
  @ApiProperty({ enum: [...REFERRAL_HOLD_REASONS], isArray: true })
  holdReasons!: readonly string[];
  @ApiProperty({ nullable: true, enum: [...REFERRAL_REJECT_REASONS] })
  rejectReason!: string | null;
  @ApiProperty({ description: 'False also when the inviting shop had used its yearly limit.' })
  referrerRewarded!: boolean;
  @ApiProperty({
    enum: [...REFERRAL_REWARD_STATES],
    description: 'With GIVEN, or an early rate, closing it needs a fresh two-step code.',
  })
  rewardState!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) earlyRateAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) decidedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  decidedByAccountId!: string | null;
  @ApiProperty() version!: number;
  @ApiProperty({ type: ReferralTermsBody }) terms!: ReferralTermsBody;
}
export class ReferralDecisionRequest {
  @ApiProperty({ description: 'The version the referral was read at.' }) expectedVersion!: number;
  @ApiProperty({ enum: ['approve', 'reject'] }) decision!: string;
  @ApiProperty({
    nullable: true,
    required: false,
    enum: [...REFERRAL_REJECT_REASONS],
    description: 'Required to reject.',
  })
  reason?: string | null;
}

export class OwnReferralProgramBody {
  @ApiProperty({ description: 'New shops can be invited, or the shop is in a referral.' })
  shown!: boolean;
}

/** One reward of the calling shop: commission it does not pay. */
export class OwnReferralRewardBody {
  @ApiProperty({ enum: ['RATE', 'AMOUNT'] }) kind!: string;
  @ApiProperty({ nullable: true, type: Number, description: 'RATE only, in basis points.' })
  rateBps!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The most it takes off the commission in all; null for no limit.',
  })
  capMinor!: string | null;
  @ApiProperty({ description: 'Taken off so far, with orders that are being paid.' })
  usedMinor!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ format: 'date-time', description: 'A lower rate can start after another one.' })
  startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
}

export class OwnReferralBody {
  @ApiProperty({ description: '1 is the first shop invited. The other shop is never named.' })
  number!: number;
  @ApiProperty({ enum: [...REFERRAL_PROGRESS] }) progress!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) joinedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) goalEndsAt!: string | null;
  @ApiProperty() rewarded!: boolean;
  @ApiProperty({
    nullable: true,
    type: [OwnReferralRewardBody],
    description: 'What the shop has from it; null when that cannot be read now.',
  })
  rewards!: OwnReferralRewardBody[] | null;
}
export class OwnReferralsBody {
  @ApiProperty({ nullable: true, type: ReferralOfferBody, description: 'Null while closed.' })
  terms!: ReferralOfferBody | null;
  @ApiProperty({ nullable: true, type: String, description: 'Null until the shop draws one.' })
  code!: string | null;
  @ApiProperty({ type: [OwnReferralBody], description: 'The newest 100.' })
  referrals!: OwnReferralBody[];
  @ApiProperty() total!: number;
}

export class ReferralCodeRequest {
  @ApiProperty({ description: '12 symbols; spaces, hyphens and lower case are accepted.' })
  code!: string;
}
export class ReferralJoinRequest extends ReferralCodeRequest {
  @ApiProperty({ description: 'The version of the terms the shop was shown.' })
  termsVersion!: number;
}
export class ReferralStoreBody {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
}
export class OpenedReferralCodeBody {
  @ApiProperty({ type: ReferralStoreBody, description: 'The public store that invites.' })
  store!: ReferralStoreBody;
  @ApiProperty({ type: ReferralOfferBody }) terms!: ReferralOfferBody;
}
export class OwnReferralProgressBody {
  @ApiProperty({ enum: [...REFERRAL_PROGRESS] }) progress!: string;
  @ApiProperty({ format: 'date-time' }) joinedAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) goalEndsAt!: string | null;
  @ApiProperty({ description: 'Delivered sales nobody can return any more, up to the goal.' })
  countedMinor!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) countedAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: [OwnReferralRewardBody],
    description: 'What the shop has from it; null when that cannot be read now.',
  })
  rewards!: OwnReferralRewardBody[] | null;
  @ApiProperty({ type: ReferralOfferBody }) terms!: ReferralOfferBody;
}
export class OwnReferralMembershipBody {
  @ApiProperty({ nullable: true, type: OwnReferralProgressBody, description: 'Null: none.' })
  referral!: OwnReferralProgressBody | null;
}

const rewardBody = ({ rate, amount }: ReferralReward): ReferralRewardBody => ({
  rate: rate && {
    rateBps: rate.rateBps,
    months: rate.months,
    capMinor: rate.capMinor?.toString() ?? null,
  },
  amount: amount && { amountMinor: amount.amountMinor.toString(), months: amount.months },
});

export const referralOfferBody = (terms: PublishedReferralTerms): ReferralOfferBody => ({
  version: terms.version,
  currency: terms.currency,
  goalMinor: terms.goalMinor.toString(),
  goalDays: terms.goalDays,
  yearlyLimit: terms.yearlyLimit,
  referrer: rewardBody(terms.referrer),
  shop: rewardBody(terms.shop),
  shopRateStart: terms.shopRateStart,
});
export const referralTermsBody = (terms: PublishedReferralTerms): ReferralTermsBody => ({
  ...referralOfferBody(terms),
  open: terms.open,
  publishedAt: terms.publishedAt.toString(),
  publishedByAccountId: terms.publishedByAccountId,
});
export const referralTermsHistoryBody = (view: ReferralTermsView): ReferralTermsHistoryBody => ({
  currency: view.currency,
  enabled: view.enabled,
  rewardsAllowed: view.rewardsAllowed,
  maxRateBps: view.maxRateBps,
  versions: view.versions.map(referralTermsBody),
});

export const sellerReferralBody = ({ referral, terms }: ReferralDetails): SellerReferralBody => ({
  id: referral.id,
  sellerId: referral.sellerId,
  referringSellerId: referral.referringSellerId,
  status: referral.status,
  joinedAt: referral.joinedAt.toString(),
  approvedAt: referral.approvedAt?.toString() ?? null,
  goalEndsAt: referral.goalEndsAt?.toString() ?? null,
  countedMinor: referral.countedMinor.toString(),
  countedAt: referral.countedAt?.toString() ?? null,
  goalReachedAt: referral.goalReachedAt?.toString() ?? null,
  holdReasons: referral.holdReasons,
  rejectReason: referral.rejectReason,
  referrerRewarded: referral.referrerReward !== null,
  rewardState: referral.rewardState,
  earlyRateAt: referral.earlyRateAt?.toString() ?? null,
  decidedAt: referral.decidedAt?.toString() ?? null,
  decidedByAccountId: referral.decidedByAccountId,
  version: referral.version,
  terms: referralTermsBody(terms),
});

type OwnReward = NonNullable<OwnReferralProgress['rewards']>[number];
const ownRewardBody = (reward: OwnReward): OwnReferralRewardBody => ({
  kind: reward.kind,
  rateBps: reward.rateBps,
  capMinor: reward.capMinor?.toString() ?? null,
  usedMinor: reward.usedMinor.toString(),
  currency: reward.currency,
  startsAt: reward.startsAt.toString(),
  endsAt: reward.endsAt.toString(),
});

export const ownReferralsBody = (own: OwnReferrals): OwnReferralsBody => ({
  terms: own.terms && referralOfferBody(own.terms),
  code: own.link?.code ?? null,
  referrals: own.referrals.map((one) => ({
    number: one.number,
    progress: one.progress,
    joinedAt: one.joinedAt?.toString() ?? null,
    goalEndsAt: one.goalEndsAt?.toString() ?? null,
    rewarded: one.rewarded,
    rewards: one.rewards?.map(ownRewardBody) ?? null,
  })),
  total: own.total,
});

export const openedReferralCodeBody = (opened: OpenedReferralCode): OpenedReferralCodeBody => ({
  store: { slug: opened.store.slug, name: opened.store.name },
  terms: referralOfferBody(opened.terms),
});

export const ownReferralProgressBody = (own: OwnReferralProgress): OwnReferralProgressBody => ({
  progress: own.progress,
  joinedAt: own.joinedAt.toString(),
  goalEndsAt: own.goalEndsAt?.toString() ?? null,
  countedMinor: own.countedMinor.toString(),
  countedAt: own.countedAt?.toString() ?? null,
  rewards: own.rewards?.map(ownRewardBody) ?? null,
  terms: referralOfferBody(own.terms),
});
