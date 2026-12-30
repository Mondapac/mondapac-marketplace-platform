import { err, ok, parseId } from '@mondapac/shared-kernel';
import {
  PROMOTION_CREDIT_REASON,
  type WalletFacade,
  type WalletSettlementFacade,
} from '../../wallet';
import type { WalletCredit } from '../application/ports/wallet-credit';

/** The wallet's refusals that no retry will change. */
const FINAL = new Set([
  'wallet.account-not-active',
  'wallet.cap-exceeded',
  'validation.failed',
  'idempotency.key-reused',
  // The account has no wallet and none will appear by waiting.
  'wallet.customer-not-found',
  'wallet.not-found',
]);

/**
 * {@link WalletCredit} on `wallet`'s public facade: promo credit with the reason `promotion`. The
 * wallet's own idempotency makes a repeated call with the same key answer the first result. A
 * refusal the wallet will repeat (its account is closed, unknown or over its cap) is final; everything else
 * (the wallet is off, paused, frozen or unavailable, or an unknown answer) is worth a retry.
 */
export class FacadeWalletCredit implements WalletCredit {
  constructor(
    private readonly wallet: WalletFacade,
    private readonly settlements: WalletSettlementFacade,
  ) {}

  async grant(
    ...[context, request]: Parameters<WalletCredit['grant']>
  ): ReturnType<WalletCredit['grant']> {
    const granted = await this.wallet.grantCredit(context, {
      customerAccountId: request.accountId,
      source: 'promo',
      amount: request.amount,
      reasonCode: PROMOTION_CREDIT_REASON,
      ...(request.orderId === null ? {} : { orderId: request.orderId }),
      idempotencyKey: request.idempotencyKey,
    });
    if (granted.ok) return ok({ journalId: granted.value.journalId });
    const code = granted.error.code;
    return err({ retry: !FINAL.has(code), code });
  }

  async clawBack(
    ...[context, request]: Parameters<WalletCredit['clawBack']>
  ): ReturnType<WalletCredit['clawBack']> {
    const journal = parseId<'WalletJournal'>(request.grantJournalId);
    if (!journal.ok) return err({ retry: false, code: 'validation.failed' });
    const taken = await this.wallet.clawBackCredit(context, {
      customerAccountId: request.accountId,
      grantJournalId: journal.value,
      amount: request.amount,
      reasonCode: 'cashback-refund',
      ...(request.orderId === null ? {} : { orderId: request.orderId }),
      idempotencyKey: request.idempotencyKey,
    });
    if (taken.ok) {
      return ok({ journalId: taken.value.journalId, clawedBack: taken.value.clawedBack.amount });
    }
    // A clawback is refused for good only when the grant is not this customer's (or not there);
    // a closed or frozen wallet still gives back what is left.
    const code = taken.error.code;
    return err({
      retry: !(
        code === 'wallet.not-found' ||
        code === 'validation.failed' ||
        code === 'idempotency.key-reused'
      ),
      code,
    });
  }

  async takenBack(
    ...[context, takeBackId]: Parameters<WalletCredit['takenBack']>
  ): ReturnType<WalletCredit['takenBack']> {
    const read = await this.settlements.takenBack(context, takeBackId);
    if (!read.ok) return { known: false };
    if (read.value === null) return { known: true, value: null };
    const { customerAccountId, grantJournalId, amount, journalId } = read.value;
    return {
      known: true,
      value: { accountId: customerAccountId, grantJournalId, amount, journalId },
    };
  }

  async takenBackOfGrant(
    ...[context, grantJournalId]: Parameters<WalletCredit['takenBackOfGrant']>
  ): ReturnType<WalletCredit['takenBackOfGrant']> {
    const journal = parseId<'WalletJournal'>(grantJournalId);
    if (!journal.ok) return { known: false };
    const read = await this.settlements.takenBackOfGrant(context, journal.value);
    return read.ok ? { known: true, value: read.value } : { known: false };
  }
}
