import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { WorkQueueCount } from '../../../../platform/work-queue/work-queue-count';
import type {
  PublishedReferralTerms,
  ReferralHoldReason,
  ReferralRejectReason,
  ReferralStatus,
  SellerReferral,
  SellerReferralLink,
} from '../../domain/seller-referral';

/** `slot-taken`: another reward took that place of the year; the unit must end without a commit. */
export type ReferralUpdate = 'updated' | 'changed' | 'slot-taken';

export const SHOP_REFERRAL_SORTS = ['joined', 'ends', 'reached'] as const;
export type ShopReferralSort = (typeof SHOP_REFERRAL_SORTS)[number];

export interface ShopReferralCriteria {
  readonly status: ReferralStatus | null;
  /** Any of these; empty is any, and so below. */
  readonly holdReasons: readonly ReferralHoldReason[];
  readonly rejectReasons: readonly ReferralRejectReason[];
  /** The new shop or the one that invited it. */
  readonly shop: Id<'Seller'> | null;
  /** What the search box means: a referral with this id, or one of these shops on either side. */
  readonly search: {
    readonly id: string | null;
    readonly shops: readonly Id<'Seller'>[];
  } | null;
  /** Only these referrals (the chosen rows of a file); null is all. */
  readonly onlyIds: readonly Id<'SellerReferral'>[] | null;
}
export interface ShopReferralWindow {
  readonly sort: ShopReferralSort;
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
}

/** The terms, invite links and referrals of the shop referral; every call is inside a unit. */
export interface SellerReferralRepository {
  currentTerms(market: MarketContext): Promise<PublishedReferralTerms | null>;
  termsAt(market: MarketContext, version: number): Promise<PublishedReferralTerms | null>;
  /** The terms of these versions, in no defined order. */
  termsIn(
    market: MarketContext,
    versions: readonly number[],
  ): Promise<readonly PublishedReferralTerms[]>;
  /** The newest versions first. */
  termsHistory(market: MarketContext, limit: number): Promise<readonly PublishedReferralTerms[]>;
  /** False when that version exists already; nothing is written then. */
  insertTerms(market: MarketContext, terms: PublishedReferralTerms): Promise<boolean>;

  liveLinkOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerReferralLink | null>;
  liveLinkBy(market: MarketContext, code: string): Promise<SellerReferralLink | null>;
  /** Keeps the live link from being replaced until the unit ends; false when it is not live. */
  lockLiveLink(market: MarketContext, linkId: Id<'SellerReferralLink'>): Promise<boolean>;
  /** Revokes the shop's live link and adds this one; false (no commit) when another came first. */
  replaceLink(market: MarketContext, link: SellerReferralLink): Promise<boolean>;

  /** False when the new shop has a referral already. */
  insert(market: MarketContext, referral: SellerReferral): Promise<boolean>;
  find(market: MarketContext, id: Id<'SellerReferral'>): Promise<SellerReferral | null>;
  /** The referral that brought this shop. */
  findOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerReferral | null>;
  /** The referrals of a referring shop, newest first, and how many there are. */
  listBy(
    market: MarketContext,
    referringSellerId: Id<'Seller'>,
    limit: number,
  ): Promise<{ readonly items: readonly SellerReferral[]; readonly total: number }>;
  /** One page of the admin's list; a referral without the sorted date comes last. */
  search(
    market: MarketContext,
    criteria: ShopReferralCriteria,
    window: ShopReferralWindow,
  ): Promise<{ readonly items: readonly SellerReferral[]; readonly total: number }>;
  /** How many there are in each status under the criteria, whose own `status` is ignored. */
  countByStatus(
    market: MarketContext,
    criteria: ShopReferralCriteria,
  ): Promise<Readonly<Record<ReferralStatus, number>>>;
  /** The ones held for an admin, waiting since the goal was reached. */
  held(market: MarketContext, staleBefore: Temporal.Instant): Promise<WorkQueueCount>;
  /** Those that joined, and those that reached the goal and were not rejected, in the window. */
  countIn(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<{ readonly joined: number; readonly reached: number }>;
  /** How many are held for an admin. */
  countHeld(market: MarketContext): Promise<number>;
  /** The ones the check still has work with, by id: undecided, or a reward to give or take back. */
  open(
    market: MarketContext,
    after: Id<'SellerReferral'> | null,
    limit: number,
  ): Promise<readonly SellerReferral[]>;
  /** Writes the state over the version before it. */
  update(market: MarketContext, next: SellerReferral): Promise<ReferralUpdate>;
  /** Writes only what was counted, at the version it was read at; the version stays. */
  recordCount(
    market: MarketContext,
    referral: SellerReferral,
    countedMinor: bigint,
    at: Temporal.Instant,
  ): Promise<void>;
  /** The places of the referring shop's year that are taken; a rejection gives its place back. */
  takenSlots(
    market: MarketContext,
    referringSellerId: Id<'Seller'>,
    year: number,
  ): Promise<readonly number[]>;
}

export const SELLER_REFERRAL_REPOSITORY = Symbol('MARKETING_SELLER_REFERRAL_REPOSITORY');

export interface ReferralCodes {
  /** A new random code of the domain's alphabet and length. */
  next(): string;
}
export const REFERRAL_CODES = Symbol('MARKETING_REFERRAL_CODES');
