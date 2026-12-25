import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  ReturnCreditRequest,
  ReturnCreditResult,
  WalletFailure,
} from '../contracts/wallet.facade';
import { OrderCreditReturned } from '../domain/audit';
import { giveBack } from '../domain/lots';
import { isReturnReason } from '../domain/return-reasons';
import type { WalletDependencies } from './wallet-dependencies';
import {
  actorOf,
  amountProblem,
  balanceOfRecord,
  gate,
  guarded,
  idOf,
  internalIds,
  invalid,
  keyOk,
  replayOf,
} from './wallet-flow';

/** The first answer of a return, rebuilt from its journal's stored result. */
const returnDecoder =
  (currency: string) =>
  (r: Readonly<Record<string, string>>): ReturnCreditResult => ({
    journalId: r.journalId as Id<'WalletJournal'>,
    amount: money(BigInt(r.amountMinor!), currency),
    expired: money(BigInt(r.expiredMinor!), currency),
    balance: {
      available: money(BigInt(r.availableMinor!), currency),
      held: money(BigInt(r.heldMinor!), currency),
    },
  });

/**
 * Gives back credit an order spent (marketing 3.1a): the order was refunded, or it was cancelled
 * after its hold was captured. Under the wallet's balance lock: the replay of a known key, then one
 * `return` journal from order clearing to the wallet, into the very lots the hold took from, so the
 * source and the expiry stay as they were. The part of a lot that has expired goes to breakage
 * income. Several returns of one order never give back more than its hold captured.
 *
 * The money is owed, so no Market state refuses it, nor the balance cap, nor a frozen customer
 * wallet (a frozen wallet cannot spend it). A closed wallet does: there is nobody to give it to,
 * and the caller must bring it to a person.
 */
export async function returnCredit(
  deps: WalletDependencies,
  context: CallContext,
  request: ReturnCreditRequest,
): Promise<Result<ReturnCreditResult, WalletFailure>> {
  const policy = deps.policy.settings(context.market);
  if (policy === null) return err({ code: 'wallet.unavailable' });
  const { currency } = policy;
  const problems: { path: string; code: string }[] = [];
  const customer = idOf<'Account'>(request?.customerAccountId);
  if (customer === null) problems.push({ path: 'customerAccountId', code: 'format' });
  const orderId = idOf<'Order'>(request?.orderId);
  if (orderId === null) problems.push({ path: 'orderId', code: 'format' });
  if (amountProblem(request?.amount, currency)) problems.push({ path: 'amount', code: 'range' });
  const reasonCode = request?.reasonCode;
  if (!isReturnReason(reasonCode)) problems.push({ path: 'reasonCode', code: 'value' });
  if (!keyOk(request?.idempotencyKey)) problems.push({ path: 'idempotencyKey', code: 'format' });
  if (problems.length > 0 || customer === null || orderId === null || !isReturnReason(reasonCode)) {
    return err(invalid(problems));
  }

  const amount = request.amount.amount;
  const fingerprint = ['return', customer, orderId, amount, currency, reasonCode].join('|');
  const decode = returnDecoder(currency);
  const now = deps.clock.now();
  const attempt = () =>
    deps.unitOfWork.run<ReturnCreditResult, WalletFailure>(context.market, async () => {
      const wallet = await deps.wallet.findWallet(context.market, customer);
      const balance =
        wallet === null ? null : await deps.wallet.lockBalance(context.market, wallet.id);
      // Replay before the gate, under the balance lock (see grantCredit).
      const replay = await replayOf(deps, context, request.idempotencyKey, fingerprint, decode);
      if (replay !== null) return replay;
      const closed = await gate(deps, context, 'return');
      if (closed !== null) return err(closed);
      if (wallet === null || balance === null) return err({ code: 'wallet.not-found' });
      if (wallet.currency !== currency) return err({ code: 'wallet.unavailable' });
      if (wallet.status === 'closed') return err({ code: 'wallet.account-not-active' });
      const hold = await deps.wallet.findHold(context.market, orderId, wallet.id);
      if (hold === null) return err({ code: 'wallet.not-found' });
      if (hold.status !== 'captured') return err({ code: 'wallet.hold-not-captured' });
      // Read under the lock: another return of this order may have committed meanwhile.
      const takes = await deps.wallet.capturedTakes(context.market, hold.id);
      const parts = giveBack(takes, amount, now);
      if (parts === null) return err({ code: 'wallet.return-exceeds' });

      const expired = parts.reduce((sum, part) => (part.expired ? sum + part.amount : sum), 0n);
      const back = amount - expired;
      const accounts = await internalIds(
        deps,
        context,
        ['order_clearing', 'breakage_income'],
        currency,
        now,
      );
      const journalId = deps.ids.next<'WalletJournal'>();
      const next = { ...balance, availableMinor: balance.availableMinor + back };
      await deps.wallet.appendJournal(context.market, {
        id: journalId,
        kind: 'return',
        holdId: hold.id,
        lotId: null,
        idempotencyKey: request.idempotencyKey,
        fingerprint,
        actor: actorOf(context),
        reasonCode,
        orderId,
        walletAccountId: wallet.id,
        currency,
        createdAt: now,
        result: {
          journalId,
          amountMinor: amount.toString(),
          expiredMinor: expired.toString(),
          availableMinor: next.availableMinor.toString(),
          heldMinor: next.heldMinor.toString(),
        },
        postings: [
          { accountId: accounts.get('order_clearing')!, amountMinor: -amount },
          ...(back > 0n ? [{ accountId: wallet.id, amountMinor: back }] : []),
          ...(expired > 0n
            ? [{ accountId: accounts.get('breakage_income')!, amountMinor: expired }]
            : []),
        ],
      });
      // The return rows first: the lot guard only lets credit come back for one of them.
      await deps.wallet.addReturns(context.market, journalId, hold.id, parts);
      const lots = new Map(takes.map(({ lot }) => [lot.id, lot]));
      for (const part of parts) {
        if (part.expired) continue;
        await deps.wallet.setLotRemaining(
          context.market,
          part.lotId,
          lots.get(part.lotId)!.remaining + part.amount,
        );
      }
      await deps.wallet.saveBalance(context.market, next, now);
      await deps.audit.record(
        context,
        OrderCreditReturned.entry(hold.id, {
          after: {
            orderId,
            journalId,
            amount: money(amount, currency),
            expired: expired === 0n ? null : money(expired, currency),
            reasonCode,
          },
        }),
      );
      return ok({
        journalId,
        amount: money(amount, currency),
        expired: money(expired, currency),
        balance: balanceOfRecord(next, currency),
      });
    });
  return guarded(deps, context, request.idempotencyKey, fingerprint, decode, attempt);
}
