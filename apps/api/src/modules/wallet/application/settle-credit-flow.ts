import { err, money, ok, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { WALLET_CREDIT_SETTLE_STEP_UP } from '../contracts/step-up';
import { CustomerCreditSettled } from '../domain/audit';
import {
  isTicketRef,
  partsOf,
  refundAnswer,
  type RefundAnswer,
  type RefundOutcome,
} from '../domain/credit-settlement';
import {
  customerCheck,
  issueFingerprint,
  signedInAdmin,
  stepUpFailure,
  type AdminCreditFailure,
} from './admin-credit-flow';
import type {
  CreditSettlementRecord,
  CreditSettlementRepository,
} from './ports/credit-settlement.repository';
import type { AdminCreditDependencies } from './wallet-dependencies';
import {
  accountGate,
  actorOf,
  databaseErrorOf,
  gate,
  idOf,
  internalIds,
  INTERNAL_KEY_PREFIX,
  isStatusFence,
  keyOk,
} from './wallet-flow';

// Settling a customer's store credit before their account is deleted. Any credit blocks the
// deletion, and a customer who cannot spend it would be stuck: with the customer's agreement an
// admin empties the wallet, once and for good. Promotional credit is given up and becomes breakage
// income, like credit that expires. Credit from refunds is the customer's own money: it was paid
// back outside the wallet (refund clearing, with the reference of that payment) or given up too.
//
// It is all or nothing. The admin sends the amounts the screen showed; when the wallet holds
// anything else by now, nothing is settled. Credit set aside for an order must be spent or
// released first. As the other admin credit flows: never in an acting-as session, one fresh
// two-step proof for one settlement, spent right before the first write, idempotent by key,
// audited. This moves no real money.

export interface SettleCreditDependencies extends AdminCreditDependencies {
  readonly settlements: CreditSettlementRepository;
}

export type SettleCreditFailure =
  | AdminCreditFailure
  /** The wallet no longer holds the amounts the admin saw (or holds nothing). */
  | { readonly code: 'wallet.balance-changed' }
  /** Some credit is set aside for an order. */
  | { readonly code: 'wallet.credit-held' };

export interface SettleCreditInput {
  readonly customerAccountId: unknown;
  /** Minor units, digits only: what the admin saw of each part. */
  readonly promo: unknown;
  readonly refund: unknown;
  readonly currency: unknown;
  readonly refundOutcome?: unknown;
  readonly paymentReference?: unknown;
  readonly ticketRef: unknown;
  /** Must be true: the customer agreed, in the support ticket. */
  readonly customerAgreed: unknown;
  readonly idempotencyKey: unknown;
}

export interface CreditSettlementView {
  readonly id: Id<'WalletCreditSettlement'>;
  readonly customerAccountId: Id<'Account'>;
  readonly currency: string;
  readonly promo: bigint;
  readonly refund: bigint;
  readonly refundOutcome: RefundOutcome | null;
  readonly paymentReference: string | null;
  readonly ticketRef: string;
  readonly settledBy: Id<'Account'>;
  readonly settledAt: Temporal.Instant;
}

const viewOf = (record: CreditSettlementRecord): CreditSettlementView => ({
  id: record.id,
  customerAccountId: record.customerAccountId,
  currency: record.currency,
  promo: record.promoMinor,
  refund: record.refundMinor,
  refundOutcome: record.refundOutcome,
  paymentReference: record.paymentReference,
  ticketRef: record.ticketRef,
  settledBy: record.settledBy,
  settledAt: record.settledAt,
});

/** The key was used at the same moment for another customer: 23505 on a settlement. */
const isKeyConflict = (error: unknown): boolean => {
  const { model, sqlState } = databaseErrorOf(error);
  return model === 'WalletCreditSettlement' && sqlState === '23505';
};

const amountOf = (value: unknown): bigint | null => {
  const parsed = parseMinorUnits(value);
  return parsed.ok ? parsed.value : null;
};

export async function settleCredit(
  deps: SettleCreditDependencies,
  context: CallContext,
  input: SettleCreditInput,
): Promise<Result<CreditSettlementView, SettleCreditFailure>> {
  const admin = signedInAdmin(context);
  if (admin === null) return err({ code: 'access.denied' });
  const policy = deps.policy.settings(context.market);
  if (policy === null) return err({ code: 'wallet.unavailable' });

  const fields: { path: string; code: string }[] = [];
  const customer = idOf<'Account'>(input?.customerAccountId);
  if (customer === null) fields.push({ path: 'customerAccountId', code: 'format' });
  const promo = amountOf(input?.promo);
  if (promo === null) fields.push({ path: 'promo', code: 'range' });
  const refund = amountOf(input?.refund);
  if (refund === null) fields.push({ path: 'refund', code: 'range' });
  if (promo === 0n && refund === 0n) fields.push({ path: 'promo', code: 'range' });
  if (input?.currency !== policy.currency) fields.push({ path: 'currency', code: 'value' });
  let answer: RefundAnswer = { outcome: null, paymentReference: null };
  if (refund !== null) {
    const parsed = refundAnswer(refund, input?.refundOutcome, input?.paymentReference);
    if ('outcome' in parsed) answer = parsed;
    else fields.push(...parsed);
  }
  const ticketRef = input?.ticketRef;
  if (!isTicketRef(ticketRef)) fields.push({ path: 'ticketRef', code: 'format' });
  if (input?.customerAgreed !== true) fields.push({ path: 'customerAgreed', code: 'required' });
  const key = input?.idempotencyKey;
  if (!keyOk(key)) fields.push({ path: 'idempotencyKey', code: 'format' });
  if (
    fields.length > 0 ||
    customer === null ||
    promo === null ||
    refund === null ||
    !isTicketRef(ticketRef) ||
    !keyOk(key)
  ) {
    return err({ code: 'validation.failed', fields });
  }

  const fingerprint = issueFingerprint([
    'settle-credit',
    admin,
    customer,
    promo,
    refund,
    policy.currency,
    answer.outcome ?? '',
    answer.paymentReference ?? '',
    ticketRef,
  ]);
  // Before the unit, so a miss spends no step-up proof and writes nothing.
  const unknownCustomer = await customerCheck(deps, context, customer);
  if (unknownCustomer !== null) return err(unknownCustomer);
  const now = deps.clock.now();

  const attempt = () =>
    deps.unitOfWork.run<CreditSettlementView, SettleCreditFailure>(context.market, async () => {
      const wallet = await deps.wallet.findWallet(context.market, customer);
      const balance =
        wallet === null ? null : await deps.wallet.lockBalance(context.market, wallet.id);
      // Replay before the gate, under the balance lock (as every write of the ledger).
      const known = await deps.settlements.findByKey(context.market, key);
      if (known !== null) {
        return known.fingerprint === fingerprint
          ? ok(viewOf(known))
          : err({ code: 'idempotency.key-reused' });
      }
      const closed = await gate(deps, context, 'settle');
      if (closed !== null) return err(closed);
      if (wallet === null || balance === null) return err({ code: 'wallet.balance-changed' });
      const notActive = accountGate(wallet, policy.currency);
      if (notActive !== null) return err(notActive);
      if (balance.heldMinor > 0n) return err({ code: 'wallet.credit-held' });
      const lots = await deps.wallet.lotsWithCredit(context.market, wallet.id);
      const parts = partsOf(lots);
      if (parts.promo !== promo || parts.refund !== refund) {
        return err({ code: 'wallet.balance-changed' });
      }

      const proof = await deps.stepUp.consume(context, WALLET_CREDIT_SETTLE_STEP_UP);
      if (!proof.ok) return err(stepUpFailure(proof.error));

      const id = deps.ids.next<'WalletCreditSettlement'>();
      const record: CreditSettlementRecord = {
        id,
        walletAccountId: wallet.id,
        customerAccountId: customer,
        currency: policy.currency,
        promoMinor: promo,
        refundMinor: refund,
        refundOutcome: answer.outcome,
        paymentReference: answer.paymentReference,
        ticketRef,
        settledBy: admin,
        settledAt: now,
        idempotencyKey: key,
        fingerprint,
      };
      await deps.settlements.add(context.market, record);
      const paidBack = answer.outcome === 'paid-back';
      const accounts = await internalIds(
        deps,
        context,
        ['breakage_income', ...(paidBack ? (['refund_clearing'] as const) : [])],
        policy.currency,
        now,
      );
      let left = balance.availableMinor;
      for (const lot of lots) {
        const goesTo = lot.source === 'refund' && paidBack ? 'refund_clearing' : 'breakage_income';
        const journalId = deps.ids.next<'WalletJournal'>();
        left -= lot.remaining;
        await deps.wallet.appendJournal(context.market, {
          id: journalId,
          kind: 'settle',
          holdId: null,
          lotId: lot.id,
          settlementId: id,
          idempotencyKey: `${INTERNAL_KEY_PREFIX}settle:${id}:${lot.id}`,
          fingerprint: `settle|${id}|${lot.id}`,
          actor: actorOf(context),
          reasonCode: goesTo === 'refund_clearing' ? 'credit-paid-back' : 'credit-given-up',
          orderId: null,
          walletAccountId: wallet.id,
          currency: policy.currency,
          createdAt: now,
          result: { journalId, settlementId: id, settledMinor: lot.remaining.toString() },
          postings: [
            { accountId: wallet.id, amountMinor: -lot.remaining },
            { accountId: accounts.get(goesTo)!, amountMinor: lot.remaining },
          ],
        });
        await deps.wallet.setLotRemaining(context.market, lot.id, 0n);
      }
      await deps.wallet.saveBalance(context.market, { ...balance, availableMinor: left }, now);
      await deps.audit.record(
        context,
        CustomerCreditSettled.entry(id, {
          after: {
            customerAccountId: customer,
            promo: promo === 0n ? null : money(promo, policy.currency),
            refund: refund === 0n ? null : money(refund, policy.currency),
            refundOutcome: answer.outcome,
            stepUpSessionId: proof.value.sessionId,
            stepUpVerifiedAt: proof.value.verifiedAt,
          },
        }),
      );
      return ok(viewOf(record));
    });

  for (let tries = 0; ; tries += 1) {
    try {
      return await attempt();
    } catch (error) {
      if (isKeyConflict(error)) return err({ code: 'idempotency.key-reused' });
      // An admin switched the Market between the gate and the insert: the gate now sees it.
      if (isStatusFence(error) && tries === 0) continue;
      throw error;
    }
  }
}
