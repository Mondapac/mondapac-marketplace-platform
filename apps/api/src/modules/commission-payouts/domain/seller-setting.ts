import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { PayoutSetting } from './payout-settings';

/** One decision about one seller's own value (ADR-0077; commission and payout settings PR 3). */
export interface SellerSettingVersion {
  readonly id: Id<'SellerSettingVersion'>;
  readonly sellerId: Id<'Seller'>;
  readonly setting: PayoutSetting;
  /** Null: the Market's value from then on. */
  readonly number: number | null;
  /** The wait it needed when it was decided: 720 hours means the seller was told ahead. Null: the first. */
  readonly noticeHours: number | null;
  /** Null on the first version of a setting: what the seller had before anybody decided here. */
  readonly startsAt: Temporal.Instant | null;
  readonly supersedesId: Id<'SellerSettingVersion'> | null;
  readonly createdAt: Temporal.Instant;
  readonly scheduledBy: Id<'Account'> | null;
  readonly reason: string | null;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: Id<'Account'>;
    readonly reason: string;
  } | null;
}
