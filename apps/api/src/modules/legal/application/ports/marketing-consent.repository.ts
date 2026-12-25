import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ConsentSource,
  ConsentWording,
  EmailKind,
  MarketingChannel,
} from '../../domain/marketing-consent';

/** The current consent of one account on one channel. */
export interface MarketingConsentRecord {
  readonly id: Id<'MarketingConsent'>;
  readonly accountId: Id<'Account'>;
  readonly channel: MarketingChannel;
  readonly granted: boolean;
  readonly source: ConsentSource;
  /** The kinds agreed to; null without consent, and on a consent older than the kinds. */
  readonly kinds: readonly EmailKind[] | null;
  /** The version of the words agreed to; null as `kinds`. */
  readonly wording: ConsentWording | null;
  readonly changedAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
}

/** What of a given consent decides which kinds it covers. */
export type GrantedConsent = Pick<
  MarketingConsentRecord,
  'accountId' | 'granted' | 'source' | 'kinds'
>;

/** From `from` until before `to`. */
export interface InstantWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/** One change, appended to the history and never changed. */
export interface MarketingConsentChange {
  readonly id: Id<'MarketingConsentChange'>;
  readonly accountId: Id<'Account'>;
  readonly channel: MarketingChannel;
  readonly granted: boolean;
  readonly source: ConsentSource;
  /** The kinds held after the change; null as on the record. */
  readonly kinds: readonly EmailKind[] | null;
  readonly wording: ConsentWording | null;
  readonly occurredAt: Temporal.Instant;
}

/**
 * `legal.marketing_consents` and its history `legal.marketing_consent_changes`. Every read and
 * write is scoped by the Market and the account; runs inside the caller's unit of work.
 */
export interface MarketingConsentRepository {
  find(
    market: MarketContext,
    accountId: Id<'Account'>,
    channel: MarketingChannel,
  ): Promise<MarketingConsentRecord | null>;

  /**
   * The consents given now on a channel, by account id, after the account given; with `changed`,
   * only those last changed from its start until before its end.
   */
  grantedPage(
    market: MarketContext,
    channel: MarketingChannel,
    after: Id<'Account'> | null,
    limit: number,
    changed?: InstantWindow,
  ): Promise<readonly GrantedConsent[]>;

  /** Which of these accounts had agreed on the channel at some time before `before`. */
  agreedBefore(
    market: MarketContext,
    channel: MarketingChannel,
    accountIds: readonly Id<'Account'>[],
    before: Temporal.Instant,
  ): Promise<ReadonlySet<Id<'Account'>>>;

  /**
   * One account's changes of the Market, of the channels given (null: all), by time then id in
   * the direction given, through the (market, account, occurred_at, id) index (customers
   * management phase 2b).
   */
  changesOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    channels: readonly MarketingChannel[] | null,
    direction: 'asc' | 'desc',
    window: { readonly offset: number; readonly limit: number },
  ): Promise<MarketingConsentChange[]>;

  /** How many changes of those channels one account of the Market has. */
  countChangesOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    channels: readonly MarketingChannel[] | null,
  ): Promise<number>;

  /** Writes the current consent (insert or change) and appends the change, in one unit. */
  record(
    market: MarketContext,
    current: MarketingConsentRecord,
    change: MarketingConsentChange,
  ): Promise<void>;
}

export const MARKETING_CONSENT_REPOSITORY = Symbol('MARKETING_CONSENT_REPOSITORY');
