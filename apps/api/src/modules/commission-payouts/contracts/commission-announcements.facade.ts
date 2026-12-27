import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  MarketCommissionSetting,
  MarketCommissionValue,
} from '../domain/market-commission-change';

export type {
  MarketCommissionSetting,
  MarketCommissionValue,
} from '../domain/market-commission-change';

/** One thing sellers have to be told about the Market's commission (ADR-0077, commission settings PR 2). */
export interface CommissionAnnouncement {
  readonly versionId: Id<'MarketCommissionVersion'>;
  readonly setting: MarketCommissionSetting;
  /**
   * `scheduled`: something worse for sellers, until it starts. `cancelled`: it will not happen, for those
   * who were told. `started`: something better came into force.
   */
  readonly moment: 'scheduled' | 'cancelled' | 'started';
  readonly before: MarketCommissionValue;
  readonly after: MarketCommissionValue;
  readonly startsAt: Temporal.Instant;
  /** The Market's zone: a change starts at midnight there. */
  readonly timeZone: string;
}

export type CommissionAnnouncementsFailure = AccessDenied;

/**
 * What `notifications` asks to tell sellers about the commission. Each method runs one use case with the
 * caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP. No admin, reason or seller.
 */
export interface CommissionAnnouncementsFacade {
  /** Everything to be told now, oldest decision first. */
  dueAnnouncements(
    context: CallContext,
  ): Promise<Result<readonly CommissionAnnouncement[], CommissionAnnouncementsFailure>>;
  /** Those of up to 500 sellers that have a rate of their own: the general rate does not touch them. */
  sellersWithOwnRate(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlySet<Id<'Seller'>>, CommissionAnnouncementsFailure>>;
}

export const COMMISSION_ANNOUNCEMENTS_FACADE = Symbol('COMMISSION_ANNOUNCEMENTS_FACADE');
