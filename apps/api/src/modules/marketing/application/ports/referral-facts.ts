import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { ReferralMatch } from '../../domain/seller-referral';

// What other modules know about the two shops of a referral (marketing plan PR 3.5). `unavailable`:
// it could not be read now; nothing is decided from it. Never inside a unit.

export interface StoreCard {
  readonly slug: string;
  readonly name: string;
}

export interface ReferralShops {
  /** For an admin: the store name of each shop (null: none known), as sellers lets them see it. */
  namesOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string | null> | 'unavailable'>;
  /**
   * The shops whose public store name contains `term` (2 to 80 characters): at most 200, and
   * `capped` when there are more.
   */
  named(
    context: CallContext,
    term: string,
  ): Promise<
    { readonly sellerIds: readonly Id<'Seller'>[]; readonly capped: boolean } | 'unavailable'
  >;
  /** The public store of a shop that may sell now; null when it has none. A request actor only. */
  storeOf(context: CallContext, sellerId: Id<'Seller'>): Promise<StoreCard | null | 'unavailable'>;
  /** When an admin first approved the shop; null while none has. */
  approvedAt(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Temporal.Instant | null | 'unavailable'>;
  /** Which of these shops may sell now. */
  selling(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>> | 'unavailable'>;
  /** Whether both shops are one business. */
  sameBusiness(
    context: CallContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<ReferralMatch | 'unavailable'>;
  /** Whether the approved files of both shops name one phone, contact email or address. */
  sameOwner(
    context: CallContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<ReferralMatch | 'unavailable'>;
}
export const REFERRAL_SHOPS = Symbol('MARKETING_REFERRAL_SHOPS');

export interface ReferralSales {
  /** Sales delivered in the time that nobody can return any more. */
  releasedIn(
    context: CallContext,
    query: {
      readonly sellerId: Id<'Seller'>;
      readonly from: Temporal.Instant;
      readonly before: Temporal.Instant;
      readonly currency: string;
    },
  ): Promise<{ readonly soldMinor: bigint; readonly waiting: boolean } | 'unavailable'>;
}
export const REFERRAL_SALES = Symbol('MARKETING_REFERRAL_SALES');

export interface ReferralBankAccounts {
  /** Whether both shops are paid into one bank account. */
  same(
    context: CallContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<ReferralMatch | 'unavailable'>;
  /** Whether the shop took another bank account after `since`, or waits after a change. */
  change(
    context: CallContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<{ readonly changed: boolean; readonly waiting: boolean } | 'unavailable'>;
}
export const REFERRAL_BANK_ACCOUNTS = Symbol('MARKETING_REFERRAL_BANK_ACCOUNTS');
