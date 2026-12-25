import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { WalletFacade } from '../../wallet';
import type { BenefitOf, RewardMaker, RewardOrder } from '../application/ports/reward-makers';

/**
 * The wallet's refusals after which there is no credit for this key and none will come. The wallet
 * looks the key up before each of them. Any other answer may change: tried again.
 */
const FINAL = new Set([
  'wallet.disabled',
  'wallet.account-not-active',
  'wallet.cap-exceeded',
  'wallet.customer-not-found',
  'wallet.not-found',
  'validation.failed',
]);

/** Store credit as a reward, on `wallet`'s public facade: promo credit, never money to a bank. */
export class FacadeCreditRewardMaker implements RewardMaker<'STORE_CREDIT'> {
  constructor(private readonly wallet: Pick<WalletFacade, 'grantCredit' | 'ownSpendableCredit'>) {}

  /** While the Market's wallet or the buyer's own is not active, no credit could be used. */
  async offered(context: CallContext, benefits: readonly BenefitOf<'STORE_CREDIT'>[]) {
    const own = await this.wallet.ownSpendableCredit(context).catch(() => null);
    const active = own !== null && own.ok && own.value !== null;
    return benefits.map(() => active);
  }

  async make(context: CallContext, order: RewardOrder<'STORE_CREDIT'>) {
    const granted = await this.wallet.grantCredit(context, {
      customerAccountId: order.accountId,
      source: 'promo',
      amount: money(order.benefit.amountMinor, order.currency),
      reasonCode: 'points-reward',
      idempotencyKey: `points-reward:${order.redemptionId}`,
    });
    if (granted.ok) return ok({ madeId: granted.value.journalId });
    const { code } = granted.error;
    return err({ retry: !FINAL.has(code), code });
  }
}
