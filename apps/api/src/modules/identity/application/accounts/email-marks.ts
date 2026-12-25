import { Logger } from '@nestjs/common';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AccountState } from '../../domain/account';
import {
  EMAIL_MARK_KEY_VERSIONS,
  type EmailMarkKeys,
  type EmailMarkRepository,
} from '../ports/email-marks';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';

const logger = new Logger('EmailMarks');

/**
 * Whether a new account belongs to somebody whose earlier account was erased (marketing 3.2, R22):
 * a second welcome or friend reward is not paid for it. Nothing else may be decided with it: it
 * never blocks a sign-up, and nobody is told. Every method runs in the caller's unit of work.
 */
export class EmailMarks {
  constructor(
    private readonly keys: EmailMarkKeys,
    private readonly marks: EmailMarkRepository,
    private readonly policy: Pick<IdentityMarketPolicy, 'erasedEmailMarkDays'>,
  ) {}

  /** A customer's sign-in address changed: the former one is kept as a mark on the account. */
  async keepFormer(
    market: MarketContext,
    accountId: Id<'Account'>,
    formerEmailNormalized: string,
  ): Promise<void> {
    const mark = this.keys.current(market, formerEmailNormalized);
    if (mark !== null) await this.marks.keep(market, accountId, mark);
  }

  /**
   * In the unit that erases the account, before its row goes: its address and its former ones stay
   * as marks that name nobody, for the Market's retention. An address nobody confirmed leaves none,
   * since somebody else may have typed it. Without a key there is no mark, and the erasure goes on.
   */
  async markErased(
    market: MarketContext,
    account: AccountState,
    now: Temporal.Instant,
  ): Promise<void> {
    if (account.emailVerifiedAt === null) return;
    const mark = this.keys.current(market, account.email.normalized);
    if (mark === null) {
      logger.warn({ msg: 'identity.email-marks.no-key', marketId: market.marketId });
    } else {
      await this.marks.keep(market, account.id, mark);
    }
    await this.marks.cutFrom(market, account.id, this.keys.versions, this.expiryOf(market, now));
  }

  /**
   * The start of the month in which the retention ends, so within it. The exact instant would tell
   * which erasure, and so which account, the row came from (the erasure is audited).
   */
  private expiryOf(market: MarketContext, now: Temporal.Instant): Temporal.Instant {
    return now
      .add({ hours: 24 * this.policy.erasedEmailMarkDays(market) })
      .toZonedDateTimeISO('UTC')
      .with({ day: 1 })
      .startOfDay()
      .toInstant();
  }

  /** Null when it cannot be told: no key is set, or a mark was made with one that is not. */
  async isReturned(
    market: MarketContext,
    account: AccountState,
    now: Temporal.Instant,
  ): Promise<boolean | null> {
    if (this.keys.versions.length === 0) return null;
    const own = [
      ...this.keys.all(market, account.email.normalized),
      ...(await this.marks.ofAccount(market, account.id)),
    ];
    if (await this.marks.anyErased(market, own, now)) return true;
    const missing = EMAIL_MARK_KEY_VERSIONS.filter(
      (version) => !this.keys.versions.includes(version),
    );
    return missing.length > 0 && (await this.marks.anyErasedUnder(market, missing, now))
      ? null
      : false;
  }

  purgeExpired(market: MarketContext, now: Temporal.Instant): Promise<number> {
    return this.marks.purgeExpired(market, now);
  }
}
