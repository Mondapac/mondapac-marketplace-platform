import { err, money, ok, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { localDayOf, requestExpiry } from '../domain/admin-credit';
import {
  AdminCreditTakenBack,
  CreditSettlementRequested,
  PromotionCreditTakenBack,
} from '../domain/audit';
import {
  isPromotionTakeBackReason,
  isTakeBackReason,
  isTicketRef,
  leftOf,
  takeBackAlone,
  takeBackApprovalNeeded,
} from '../domain/credit-settlement';
import { issueFingerprint, signedInAdmin } from './admin-credit-flow';
import type { SettlementRequestRecord, TakeBackSource } from './ports/credit-settlement.repository';
import {
  requestedAudit,
  retried,
  settlementViewOf,
  spend,
  type CreditSettlementView,
  type SettleCreditDependencies,
  type SettleCreditFailure,
} from './settle-credit-flow';
import { carryOutTakeBack, givenCredit, lotOfCredit, takeable } from './take-back-ledger';
import { gate, idOf, keyOk } from './wallet-flow';

// Taking back a wrong credit that an admin gave (accounting PR 2.6): the wrong customer, the wrong
// amount, given twice. Only what is not spent of that very credit, in one or several parts, each a
// `clawback` journal of its own; the credit's row and journal stay as they are.
//
// It is a request like a settlement of credit (settle-credit-flow.ts), in the same table: the same key and
// step-up action, the same day total of the admin, one pending request per wallet, the same second
// admin, expiry and queue. Unlike a settlement the customer did not agree to it, so the per-issue cap
// is on the amount, and no active account is asked for: a wrong credit is taken from a disabled one too.
//
// Credit that a promotion gave (cashback, an invite reward) is taken back the same way after fraud,
// named by the journal of its grant (FE-20261226-store-credit-take-back-fraud). Credit for points is not:
// its points would have to come back too (FE-20261226-points-credit-take-back).

/** The credit: an admin's by its request, or a promotion's by the journal of its grant. */
export type TakeBackCreditSource =
  | { readonly creditRequestId: unknown; readonly grantJournalId?: undefined }
  | { readonly grantJournalId: unknown; readonly creditRequestId?: undefined };

export type TakeBackCreditInput = TakeBackCreditSource & {
  /** Minor units, digits only. */
  readonly amount: unknown;
  readonly currency: unknown;
  readonly reasonCode: unknown;
  readonly ticketRef?: unknown;
  readonly idempotencyKey: unknown;
};

const amountOf = (value: unknown): bigint | null => {
  const parsed = parseMinorUnits(value);
  return parsed.ok && parsed.value > 0n ? parsed.value : null;
};

function sourceIn(input: TakeBackCreditSource): TakeBackSource | null {
  if (input?.grantJournalId !== undefined) {
    const grantJournalId = idOf<'WalletJournal'>(input.grantJournalId);
    return grantJournalId === null ? null : { creditRequestId: null, grantJournalId };
  }
  const creditRequestId = idOf<'WalletCreditRequest'>(input?.creditRequestId);
  return creditRequestId === null ? null : { creditRequestId, grantJournalId: null };
}

/** `TakeBackCredit`: takes it back at once within the caps, else files a request for a second admin. */
export async function takeBackCredit(
  deps: SettleCreditDependencies,
  context: CallContext,
  input: TakeBackCreditInput,
): Promise<Result<CreditSettlementView, SettleCreditFailure>> {
  const admin = signedInAdmin(context);
  if (admin === null) return err({ code: 'access.denied' });
  const policy = deps.policy.settings(context.market);
  if (policy === null) return err({ code: 'wallet.unavailable' });
  const { market } = context;

  const fields: { path: string; code: string }[] = [];
  const source = sourceIn(input);
  const ofPromotion = input?.grantJournalId !== undefined;
  if (source === null) {
    fields.push({ path: ofPromotion ? 'grantId' : 'requestId', code: 'format' });
  }
  const amount = amountOf(input?.amount);
  if (amount === null) fields.push({ path: 'amount', code: 'range' });
  if (input?.currency !== policy.currency) fields.push({ path: 'currency', code: 'value' });
  const reason = input?.reasonCode;
  if (!(ofPromotion ? isPromotionTakeBackReason : isTakeBackReason)(reason)) {
    fields.push({ path: 'reasonCode', code: 'value' });
  }
  const ticketRef = input?.ticketRef ?? null;
  if (ticketRef !== null && !isTicketRef(ticketRef)) {
    fields.push({ path: 'ticketRef', code: 'format' });
  }
  const key = input?.idempotencyKey;
  if (!keyOk(key)) fields.push({ path: 'idempotencyKey', code: 'format' });
  if (
    fields.length > 0 ||
    source === null ||
    amount === null ||
    !isTakeBackReason(reason) ||
    (ticketRef !== null && !isTicketRef(ticketRef)) ||
    !keyOk(key)
  ) {
    return err({ code: 'validation.failed', fields });
  }

  // The two kinds have words of their own: a code for one never opens the other.
  const word = source.grantJournalId === null ? 'take-back' : 'take-back-promotion';
  const creditId = source.grantJournalId ?? source.creditRequestId;
  const fingerprint = issueFingerprint([
    word,
    admin,
    creditId,
    amount,
    policy.currency,
    reason,
    ticketRef ?? '',
  ]);
  const now = deps.clock.now();
  const localDay = localDayOf(now, policy.timeZone);

  const attempt = () =>
    deps.unitOfWork.run<CreditSettlementView, SettleCreditFailure>(market, async () => {
      // The day lock first, then the balance: the order of every admin credit.
      await deps.credits.lockDay(market, admin, localDay, now);
      // The customer, the wallet and the lot come from the credit, never from the request.
      const credit = await givenCredit(deps, market, source);
      const wallet =
        credit === null ? null : await deps.wallet.findWallet(market, credit.customerAccountId);
      const balance = wallet === null ? null : await deps.wallet.lockBalance(market, wallet.id);
      // Replay before every check: the first answer may have taken all that was left.
      const known = await deps.settlements.findByKey(market, key);
      if (known !== null) {
        return known.fingerprint === fingerprint
          ? ok(settlementViewOf(known))
          : err({ code: 'idempotency.key-reused' });
      }
      const ready = await takeable(deps, context, credit, wallet, balance, amount, now);
      if (!ready.ok) return ready;
      const walletAccountId = ready.value.balance.walletAccountId;
      if (await deps.settlements.hasPending(market, walletAccountId)) {
        return err({ code: 'wallet.settlement-pending' });
      }
      const limits = await deps.limits.inForceAt(market, now);
      const approvalReason = takeBackApprovalNeeded(amount, {
        takenBack: await deps.settlements.takenBack(market, source),
        usedToday: await deps.settlements.countedOnDay(market, admin, localDay),
        issueCap: limits.adminIssueCapMinor,
        dailyCap: limits.adminDailyCapMinor,
      });

      const proof = await spend(deps, context, `${word}:${creditId}:${fingerprint}`);
      if (!proof.ok) return proof;

      const request: SettlementRequestRecord = {
        id: deps.ids.next<'WalletCreditSettlement'>(),
        walletAccountId,
        customerAccountId: ready.value.credit.customerAccountId,
        currency: policy.currency,
        promoMinor: amount,
        refundMinor: 0n,
        refundOutcome: null,
        paymentReference: null,
        ticketRef,
        kind: 'take-back',
        ...source,
        takeBackReason: reason,
        status: approvalReason === null ? 'settled' : 'pending',
        approvalReason,
        requestedBy: admin,
        requestedAt: now,
        localDay,
        expiresAt:
          approvalReason === null
            ? null
            : requestExpiry(now, limits.adminRequestExpiryDays, policy.timeZone),
        decidedBy: null,
        decidedAt: null,
        decisionReason: null,
        idempotencyKey: key,
        fingerprint,
      };
      await deps.settlements.create(market, request);
      if (approvalReason === null) {
        await carryOutTakeBack(deps, context, request, ready.value, now);
        const taken =
          source.grantJournalId === null ? AdminCreditTakenBack : PromotionCreditTakenBack;
        await deps.audit.record(
          context,
          taken.entry(creditId, {
            after: {
              takeBackId: request.id,
              customerAccountId: request.customerAccountId,
              amount: money(amount, policy.currency),
              reasonCode: reason,
              stepUpSessionId: proof.value.sessionId,
              stepUpVerifiedAt: proof.value.verifiedAt,
            },
          }),
        );
      } else {
        await deps.audit.record(
          context,
          CreditSettlementRequested.entry(request.id, {
            after: {
              ...requestedAudit(request, proof.value),
              status: 'pending',
              approvalReason,
              expiresAt: request.expiresAt!,
            },
          }),
        );
      }
      return ok(settlementViewOf(request));
    });
  return retried(attempt);
}

/** What the Take back dialog shows of one credit. */
export interface TakeBackView {
  /** Exactly one of the two, as it was asked. */
  readonly creditRequestId: Id<'WalletCreditRequest'> | null;
  readonly grantJournalId: Id<'WalletJournal'> | null;
  readonly currency: string;
  /** What was given. */
  readonly amount: bigint;
  readonly takenBack: bigint;
  /** What can still be taken back: not spent, not set aside for an order, not expired. */
  readonly left: bigint;
  /** The most the calling admin takes back without a second admin now. */
  readonly alone: bigint;
  /** A request about this customer's credit waits for a second admin: no other can be made. */
  readonly requestWaits: boolean;
}

/** `ViewTakeBack`: the credit as it stands now. A credit that was not given is not found. */
export async function viewTakeBack(
  deps: SettleCreditDependencies,
  context: CallContext,
  input: TakeBackCreditSource,
): Promise<Result<TakeBackView, SettleCreditFailure>> {
  const admin = signedInAdmin(context);
  if (admin === null) return err({ code: 'access.denied' });
  const policy = deps.policy.settings(context.market);
  if (policy === null) return err({ code: 'wallet.unavailable' });
  const { market } = context;
  const source = sourceIn(input);
  if (source === null) {
    const path = input?.grantJournalId === undefined ? 'requestId' : 'grantId';
    return err({ code: 'validation.failed', fields: [{ path, code: 'format' }] });
  }
  const now = deps.clock.now();
  return deps.unitOfWork.run<TakeBackView, SettleCreditFailure>(
    market,
    async () => {
      const closed = await gate(deps, context, 'clawback');
      if (closed !== null) return err(closed);
      const credit = await givenCredit(deps, market, source);
      const wallet =
        credit === null ? null : await deps.wallet.findWallet(market, credit.customerAccountId);
      const lot =
        credit === null || wallet === null
          ? null
          : await lotOfCredit(deps, context, credit, wallet);
      if (credit === null || wallet === null || lot === null) {
        return err({ code: 'wallet.credit-request-not-found' });
      }
      const takenBack = await deps.settlements.takenBack(market, source);
      const limits = await deps.limits.inForceAt(market, now);
      return ok({
        ...source,
        currency: credit.currency,
        amount: credit.amountMinor,
        takenBack,
        left: leftOf(lot, now),
        alone: takeBackAlone({
          takenBack,
          usedToday: await deps.settlements.countedOnDay(
            market,
            admin,
            localDayOf(now, policy.timeZone),
          ),
          issueCap: limits.adminIssueCapMinor,
          dailyCap: limits.adminDailyCapMinor,
        }),
        requestWaits: await deps.settlements.hasPending(market, wallet.id),
      });
    },
    { readOnly: true },
  );
}
