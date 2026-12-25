import { Logger } from '@nestjs/common';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AccountState } from '../../domain/account';
import type { EmailMarkKeys, EmailMarkRepository } from '../ports/email-marks';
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
    const expiresAt = now.add({ hours: 24 * this.policy.erasedEmailMarkDays(market) });
    await this.marks.cutFrom(market, account.id, expiresAt);
  }

  /** Null when it cannot be told: a mark was made with a key that is no longer set. */
  async isReturned(
    market: MarketContext,
    account: AccountState,
    now: Temporal.Instant,
  ): Promise<boolean | null> {
    const own = [
      ...this.keys.all(market, account.email.normalized),
      ...(await this.marks.ofAccount(market, account.id)),
    ];
    if (own.length > 0 && (await this.marks.anyErased(market, own, now))) return true;
    const used = await this.marks.erasedKeyVersions(market, now);
    return used.every((version) => this.keys.versions.includes(version)) ? false : null;
  }

  purgeExpired(market: MarketContext, now: Temporal.Instant): Promise<number> {
    return this.marks.purgeExpired(market, now);
  }
}
