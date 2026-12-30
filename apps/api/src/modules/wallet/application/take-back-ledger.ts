import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { AdminCreditTakenBack } from '../domain/events';
import { leftOf, TAKEN_BACK_REASON } from '../domain/credit-settlement';
import type { Lot } from '../domain/lots';
import type { AdminCreditRecord } from './ports/admin-credit.repository';
import type { SettlementRequestRecord } from './ports/credit-settlement.repository';
import type { BalanceRecord, WalletAccountRecord } from './ports/wallet.repository';
import type { AdminCreditDependencies } from './wallet-dependencies';
import { actorOf, gate, internalIds, INTERNAL_KEY_PREFIX, type WalletFailure } from './wallet-flow';

// The ledger side of taking back a wrong admin credit: what is left of it, and the one `clawback`
// journal that lowers the wallet. The credit's own row and journal are never touched.

/** The key of a take-back's journal; the database finds the journal by it (check_settlement_request). */
export const takeBackKeyOf = (id: Id<'WalletCreditSettlement'>): string =>
  `${INTERNAL_KEY_PREFIX}take-back:${id}`;

export type TakeBackLedgerFailure =
  | WalletFailure
  | { readonly code: 'wallet.credit-request-not-found' }
  /** Less than the amount is left of this credit. */
  | { readonly code: 'wallet.balance-changed' };

export interface Takeable {
  readonly credit: AdminCreditRecord;
  readonly balance: BalanceRecord;
  readonly lot: Lot;
}

/**
 * The lot of a credit in the wallet of its own customer. Null for a credit that was not given.
 * Read under the balance lock when something is taken: a hold or an expiry may have taken from it.
 */
export async function lotOfCredit(
  deps: Pick<AdminCreditDependencies, 'wallet'>,
  context: CallContext,
  credit: AdminCreditRecord,
  wallet: WalletAccountRecord,
): Promise<Lot | null> {
  if (credit.journalId === null) return null;
  const found = await deps.wallet.findLotOfJournal(context.market, credit.journalId);
  if (found === null || found.walletAccountId !== wallet.id) return null;
  const lot = await deps.wallet.findLot(context.market, found.lotId);
  return lot === null || lot.source !== 'promo' ? null : lot;
}

/**
 * The credit, when this amount of it can be taken back now. It only lowers what the platform owes, so
 * it goes through while the Market's wallet is paused or frozen, and from a frozen wallet.
 */
export async function takeable(
  deps: AdminCreditDependencies,
  context: CallContext,
  credit: AdminCreditRecord | null,
  wallet: WalletAccountRecord | null,
  balance: BalanceRecord | null,
  amount: bigint,
  now: Temporal.Instant,
): Promise<Result<Takeable, TakeBackLedgerFailure>> {
  const closed = await gate(deps, context, 'clawback');
  if (closed !== null) return err(closed);
  if (credit === null || wallet === null || balance === null) {
    return err({ code: 'wallet.credit-request-not-found' });
  }
  if (wallet.currency !== credit.currency) return err({ code: 'wallet.unavailable' });
  if (wallet.status === 'closed') return err({ code: 'wallet.account-not-active' });
  const lot = await lotOfCredit(deps, context, credit, wallet);
  if (lot === null) return err({ code: 'wallet.credit-request-not-found' });
  if (amount > leftOf(lot, now)) return err({ code: 'wallet.balance-changed' });
  return ok({ credit, balance, lot });
}

/** Takes the amount of the request off the wallet and publishes it. The request row is the caller's. */
export async function carryOutTakeBack(
  deps: AdminCreditDependencies,
  context: CallContext,
  request: SettlementRequestRecord,
  { credit, balance, lot }: Takeable,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  const { id, currency, walletAccountId, promoMinor: amount } = request;
  const accounts = await internalIds(deps, context, ['promo_expense'], currency, now);
  const journalId = deps.ids.next<'WalletJournal'>();
  const next = { ...balance, availableMinor: balance.availableMinor - amount };
  await deps.wallet.appendJournal(market, {
    id: journalId,
    kind: 'clawback',
    holdId: null,
    lotId: lot.id,
    idempotencyKey: takeBackKeyOf(id),
    fingerprint: `take-back|${id}`,
    actor: actorOf(context),
    // All that the customer's history knows: why, the ticket and the admin stay on the request.
    reasonCode: TAKEN_BACK_REASON,
    orderId: null,
    walletAccountId,
    currency,
    createdAt: now,
    result: { journalId, clawedBackMinor: amount.toString() },
    postings: [
      { accountId: walletAccountId, amountMinor: -amount },
      { accountId: accounts.get('promo_expense')!, amountMinor: amount },
    ],
  });
  await deps.wallet.setLotRemaining(market, lot.id, lot.remaining - amount);
  await deps.wallet.saveBalance(market, next, now);
  await deps.outbox.append(context, [
    AdminCreditTakenBack.record({
      aggregateId: id,
      aggregateVersion: 1,
      occurredAt: now,
      payload: { creditId: credit.id },
    }),
  ]);
}
