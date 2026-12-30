import { err, money, ok, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import { WALLET_CREDIT_SETTLE_STEP_UP } from '../contracts/step-up';
import {
  isPastExpiry,
  localDayOf,
  requestExpiry,
  type ApprovalReason,
} from '../domain/admin-credit';
import {
  CreditSettlementApproved,
  CreditSettlementExpired,
  CreditSettlementRejected,
  CreditSettlementRequested,
  CustomerCreditSettled,
} from '../domain/audit';
import {
  isSettlementRejectReason,
  isTicketRef,
  partsOf,
  refundAnswer,
  isSettlementKind,
  rejectReasonFits,
  settlementApprovalNeeded,
  type RefundAnswer,
  type RefundOutcome,
  type SettlementKind,
  type SettlementRejectReason,
  type SettlementStatus,
  type TakeBackReason,
} from '../domain/credit-settlement';
import { CreditSettled } from '../domain/events';
import type { Lot } from '../domain/lots';
import {
  customerCheck,
  issueFingerprint,
  signedInAdmin,
  stepUpFailure,
  type AdminCreditFailure,
} from './admin-credit-flow';
import type {
  CreditSettlementRepository,
  SettlementRequestRecord,
} from './ports/credit-settlement.repository';
import type { BalanceRecord, WalletAccountRecord } from './ports/wallet.repository';
import { carryOutTakeBack, givenCredit, sourceOf, takeable } from './take-back-ledger';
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
//
// Above the caps of an admin's credit (domain/credit-settlement.ts) it only becomes a pending
// request: a second, different admin approves it, which settles the wallet then, with every check
// made again, or rejects it. The daily cap is race-safe: the admin's day row is locked first, the
// same row an issue of credit locks. The two totals are counted apart.
//
// A request of the kind `take-back` (take-back-flow.ts) waits, is decided and expires here too.

export interface SettleCreditDependencies extends AdminCreditDependencies {
  readonly settlements: CreditSettlementRepository;
}

export type SettleCreditFailure =
  | Exclude<AdminCreditFailure, { readonly code: 'second-factor.required' }>
  | {
      readonly code: 'second-factor.required';
      readonly actionKey: string;
      /** The one settlement, or the one decision, the code must be given for. */
      readonly subject?: string;
    }
  /** The wallet no longer holds the amounts the admin saw (or holds nothing). */
  | { readonly code: 'wallet.balance-changed' }
  /** Some credit is set aside for an order. */
  | { readonly code: 'wallet.credit-held' }
  /** Another settlement of this customer waits for a second admin. */
  | { readonly code: 'wallet.settlement-pending' }
  /** Another settlement names this payment already. */
  | { readonly code: 'wallet.payment-reference-used' }
  | { readonly code: 'wallet.settlement-not-found' }
  /** Already approved, rejected or expired. */
  | { readonly code: 'wallet.settlement-decided' }
  /** Past its expiry; the sweep marks it expired. */
  | { readonly code: 'wallet.settlement-expired' };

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
  /** Null only for a take-back without one. */
  readonly ticketRef: string | null;
  readonly kind: SettlementKind;
  /** The credit a take-back takes from (an admin's, or the grant of a promotion), and why. */
  readonly creditRequestId: Id<'WalletCreditRequest'> | null;
  readonly grantJournalId: Id<'WalletJournal'> | null;
  readonly takeBackReason: TakeBackReason | null;
  /** `pending`: nothing moved yet, a second admin decides. */
  readonly status: SettlementStatus;
  readonly approvalReason: ApprovalReason | null;
  readonly requestedBy: Id<'Account'>;
  readonly requestedAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant | null;
  readonly decidedBy: Id<'Account'> | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decisionReason: SettlementRejectReason | null;
}

export const settlementViewOf = (record: SettlementRequestRecord): CreditSettlementView => ({
  id: record.id,
  customerAccountId: record.customerAccountId,
  currency: record.currency,
  promo: record.promoMinor,
  refund: record.refundMinor,
  refundOutcome: record.refundOutcome,
  paymentReference: record.paymentReference,
  ticketRef: record.ticketRef,
  kind: record.kind,
  creditRequestId: record.creditRequestId,
  grantJournalId: record.grantJournalId,
  takeBackReason: record.takeBackReason,
  status: record.status,
  approvalReason: record.approvalReason,
  requestedBy: record.requestedBy,
  requestedAt: record.requestedAt,
  expiresAt: record.expiresAt,
  decidedBy: record.decidedBy,
  decidedAt: record.decidedAt,
  decisionReason: record.decisionReason,
});

/** The key or the payment was used at the same moment by another settlement: 23505. */
const isSettlementConflict = (error: unknown): boolean => {
  const { model, sqlState } = databaseErrorOf(error);
  return model === 'WalletCreditSettlementRequest' && sqlState === '23505';
};

const isFence = (error: unknown): boolean =>
  isStatusFence(error) || isStatusFence(error, 'WalletCreditSettlementRequest');

const amountOf = (value: unknown): bigint | null => {
  const parsed = parseMinorUnits(value);
  return parsed.ok ? parsed.value : null;
};

const partOrNull = (amount: bigint, currency: string) =>
  amount === 0n ? null : money(amount, currency);

/**
 * Spends the code given for exactly this: the customer and everything the admin entered, or one
 * decision on one request. The refusal names the subject, so the panel asks for the right code.
 */
export async function spend(
  deps: SettleCreditDependencies,
  context: CallContext,
  subject: string,
): Promise<Result<ConsumedStepUp, SettleCreditFailure>> {
  const spent = await deps.stepUp.consume(context, WALLET_CREDIT_SETTLE_STEP_UP, subject);
  if (spent.ok) return spent;
  const failure = stepUpFailure(spent.error);
  return err(failure.code === 'second-factor.required' ? { ...failure, subject } : failure);
}

interface Settleable {
  readonly wallet: WalletAccountRecord;
  readonly balance: BalanceRecord;
  readonly lots: readonly Lot[];
}

/** The wallet, when it can be settled now and holds exactly these amounts. Under the balance lock. */
async function settleable(
  deps: SettleCreditDependencies,
  context: CallContext,
  wallet: WalletAccountRecord | null,
  balance: BalanceRecord | null,
  wanted: { readonly promo: bigint; readonly refund: bigint; readonly currency: string },
): Promise<Result<Settleable, SettleCreditFailure>> {
  const closed = await gate(deps, context, 'settle');
  if (closed !== null) return err(closed);
  if (wallet === null || balance === null) return err({ code: 'wallet.balance-changed' });
  const notActive = accountGate(wallet, wanted.currency);
  if (notActive !== null) return err(notActive);
  if (balance.heldMinor > 0n) return err({ code: 'wallet.credit-held' });
  const lots = await deps.wallet.lotsWithCredit(context.market, wallet.id);
  const parts = partsOf(lots);
  if (parts.promo !== wanted.promo || parts.refund !== wanted.refund) {
    return err({ code: 'wallet.balance-changed' });
  }
  return ok({ wallet, balance, lots });
}

/** Empties the wallet, one journal per lot, and publishes it. The request row is the caller's. */
async function carryOut(
  deps: SettleCreditDependencies,
  context: CallContext,
  request: SettlementRequestRecord,
  { wallet, balance, lots }: Settleable,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  const { id, currency } = request;
  await deps.settlements.addSettled(market, request, now);
  const paidBack = request.refundOutcome === 'paid-back';
  const accounts = await internalIds(
    deps,
    context,
    ['breakage_income', ...(paidBack ? (['refund_clearing'] as const) : [])],
    currency,
    now,
  );
  let left = balance.availableMinor;
  for (const lot of lots) {
    const goesTo = lot.source === 'refund' && paidBack ? 'refund_clearing' : 'breakage_income';
    const journalId = deps.ids.next<'WalletJournal'>();
    left -= lot.remaining;
    await deps.wallet.appendJournal(market, {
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
      currency,
      createdAt: now,
      result: { journalId, settlementId: id, settledMinor: lot.remaining.toString() },
      postings: [
        { accountId: wallet.id, amountMinor: -lot.remaining },
        { accountId: accounts.get(goesTo)!, amountMinor: lot.remaining },
      ],
    });
    await deps.wallet.setLotRemaining(market, lot.id, 0n);
  }
  await deps.wallet.saveBalance(market, { ...balance, availableMinor: left }, now);
  await deps.outbox.append(context, [
    CreditSettled.record({
      aggregateId: id,
      aggregateVersion: 1,
      occurredAt: now,
      payload: { settlementId: id },
    }),
  ]);
}

/** What the audit rows of a request say of it; the ticket and the payment stay on the row. */
export const requestedAudit = (request: SettlementRequestRecord, proof: ConsumedStepUp) => ({
  kind: request.kind,
  creditRequestId: request.creditRequestId,
  grantJournalId: request.grantJournalId,
  takeBackReason: request.takeBackReason,
  ...audited(request, proof),
});

const audited = (request: SettlementRequestRecord, proof: ConsumedStepUp) => ({
  customerAccountId: request.customerAccountId,
  promo: partOrNull(request.promoMinor, request.currency),
  refund: partOrNull(request.refundMinor, request.currency),
  refundOutcome: request.refundOutcome,
  stepUpSessionId: proof.sessionId,
  stepUpVerifiedAt: proof.verifiedAt,
});

/** `SettleCredit`: settles at once within the caps, else files a request for a second admin. */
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
  const localDay = localDayOf(now, policy.timeZone);

  const attempt = () =>
    deps.unitOfWork.run<CreditSettlementView, SettleCreditFailure>(context.market, async () => {
      // The day lock first, then the balance: the order of every admin credit.
      await deps.credits.lockDay(context.market, admin, localDay, now);
      const wallet = await deps.wallet.findWallet(context.market, customer);
      const balance =
        wallet === null ? null : await deps.wallet.lockBalance(context.market, wallet.id);
      // Replay before the gate, under the balance lock (as every write of the ledger).
      const known = await deps.settlements.findByKey(context.market, key);
      if (known !== null) {
        return known.fingerprint === fingerprint
          ? ok(settlementViewOf(known))
          : err({ code: 'idempotency.key-reused' });
      }
      const ready = await settleable(deps, context, wallet, balance, {
        promo,
        refund,
        currency: policy.currency,
      });
      if (!ready.ok) return ready;
      if (await deps.settlements.hasPending(context.market, ready.value.wallet.id)) {
        return err({ code: 'wallet.settlement-pending' });
      }
      if (
        answer.paymentReference !== null &&
        (await deps.settlements.paymentReferenceUsed(context.market, answer.paymentReference))
      ) {
        return err({ code: 'wallet.payment-reference-used' });
      }
      const limits = await deps.limits.inForceAt(context.market, now);
      const approvalReason = settlementApprovalNeeded({
        promo,
        refund,
        usedToday: await deps.settlements.countedOnDay(context.market, admin, localDay),
        issueCap: limits.adminIssueCapMinor,
        dailyCap: limits.adminDailyCapMinor,
      });

      const proof = await spend(deps, context, `${customer}:${fingerprint}`);
      if (!proof.ok) return proof;

      const request: SettlementRequestRecord = {
        id: deps.ids.next<'WalletCreditSettlement'>(),
        walletAccountId: ready.value.wallet.id,
        customerAccountId: customer,
        currency: policy.currency,
        promoMinor: promo,
        refundMinor: refund,
        refundOutcome: answer.outcome,
        paymentReference: answer.paymentReference,
        ticketRef,
        kind: 'settle',
        creditRequestId: null,
        grantJournalId: null,
        takeBackReason: null,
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
      await deps.settlements.create(context.market, request);
      if (approvalReason === null) {
        await carryOut(deps, context, request, ready.value, now);
        await deps.audit.record(
          context,
          CustomerCreditSettled.entry(request.id, { after: audited(request, proof.value) }),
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

/**
 * Runs a write unit. When another settlement took the key or the payment, or an admin switched the
 * Market, between the check and the insert, it runs once more and now sees that.
 */
export async function retried<T>(
  attempt: () => Promise<Result<T, SettleCreditFailure>>,
): Promise<Result<T, SettleCreditFailure>> {
  try {
    return await attempt();
  } catch (error) {
    if (isFence(error) || isSettlementConflict(error)) return attempt();
    throw error;
  }
}

/** The pending settlement, locked, that `admin` may decide now; or the refusal. */
async function decidable(
  deps: SettleCreditDependencies,
  context: CallContext,
  admin: Id<'Account'>,
  id: Id<'WalletCreditSettlement'>,
  now: Temporal.Instant,
): Promise<Result<SettlementRequestRecord, SettleCreditFailure>> {
  const row = await deps.settlements.findForUpdate(context.market, id);
  if (row === null) return err({ code: 'wallet.settlement-not-found' });
  if (row.status !== 'pending') return err({ code: 'wallet.settlement-decided' });
  if (row.requestedBy === admin) return err({ code: 'wallet.approver-is-requester' });
  if (isPastExpiry(row.expiresAt, now)) return err({ code: 'wallet.settlement-expired' });
  return ok(row);
}

/** Checks a pending request again, by its kind; the answer carries it out once the code is spent. */
async function carrying(
  deps: SettleCreditDependencies,
  context: CallContext,
  row: SettlementRequestRecord,
  wallet: WalletAccountRecord | null,
  balance: BalanceRecord | null,
  now: Temporal.Instant,
): Promise<Result<() => Promise<void>, SettleCreditFailure>> {
  if (row.kind === 'take-back') {
    const credit = await givenCredit(deps, context.market, sourceOf(row));
    const ready = await takeable(deps, context, credit, wallet, balance, row.promoMinor, now);
    if (!ready.ok) return ready;
    return ok(() => carryOutTakeBack(deps, context, row, ready.value, now));
  }
  const ready = await settleable(deps, context, wallet, balance, {
    promo: row.promoMinor,
    refund: row.refundMinor,
    currency: row.currency,
  });
  if (!ready.ok) return ready;
  return ok(() => carryOut(deps, context, row, ready.value, now));
}

/** `ApproveSettlement`: a second admin approves; the wallet is emptied in the same unit. */
export async function approveSettlement(
  deps: SettleCreditDependencies,
  context: CallContext,
  input: { readonly settlementId: unknown; readonly kind?: unknown },
): Promise<Result<CreditSettlementView, SettleCreditFailure>> {
  const admin = signedInAdmin(context);
  if (admin === null) return err({ code: 'access.denied' });
  const id = idOf<'WalletCreditSettlement'>(input?.settlementId);
  if (id === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'settlementId', code: 'format' }] });
  }
  // What the admin saw. A panel of the release before knows settlements only and sends nothing: a
  // take-back that it shows as a settlement is refused.
  const kind = input.kind ?? 'settle';
  const otherKind: SettleCreditFailure = {
    code: 'validation.failed',
    fields: [{ path: 'kind', code: 'value' }],
  };
  if (!isSettlementKind(kind)) return err(otherKind);
  const now = deps.clock.now();
  // The customer again, before the unit (units do not nest); the customer of a request never
  // changes. A disabled account gets no email, so nobody would tell the customer that the credit is
  // gone: the request stays pending, to be rejected or to expire, and no code is spent.
  const asked = await deps.unitOfWork.run<SettlementRequestRecord | null, SettleCreditFailure>(
    context.market,
    async () => ok(await deps.settlements.find(context.market, id)),
    { readOnly: true },
  );
  if (!asked.ok) return asked;
  const seen = asked.value;
  if (seen === null) return err({ code: 'wallet.settlement-not-found' });
  if (seen.kind !== kind) return err(otherKind);
  // A take-back needs no active customer: a wrong credit is taken from a disabled account too.
  if (seen.status === 'pending' && kind === 'settle') {
    const unknownCustomer = await customerCheck(deps, context, seen.customerAccountId);
    if (unknownCustomer !== null) return err(unknownCustomer);
  }
  const attempt = () =>
    deps.unitOfWork.run<CreditSettlementView, SettleCreditFailure>(context.market, async () => {
      // The balance before the request, the order in which a settlement takes them.
      const wallet = await deps.wallet.findWallet(context.market, seen.customerAccountId);
      const balance =
        wallet === null ? null : await deps.wallet.lockBalance(context.market, wallet.id);
      const found = await decidable(deps, context, admin, id, now);
      if (!found.ok) return found;
      const row = found.value;
      const ready = await carrying(deps, context, row, wallet, balance, now);
      if (!ready.ok) return ready;
      const proof = await spend(deps, context, `approve:${id}`);
      if (!proof.ok) return proof;
      const decision = {
        status: 'approved',
        decidedBy: admin,
        decidedAt: now,
        decisionReason: null,
      } as const;
      if (!(await deps.settlements.decide(context.market, id, decision))) {
        throw new Error('wallet.settlement: a locked pending request changed');
      }
      await ready.value();
      await deps.audit.record(
        context,
        CreditSettlementApproved.entry(id, {
          before: { status: 'pending' },
          after: {
            ...requestedAudit(row, proof.value),
            status: 'approved',
            requestedBy: row.requestedBy,
          },
        }),
      );
      return ok(settlementViewOf({ ...row, ...decision }));
    });
  return retried(attempt);
}

/** `RejectSettlement`: a second admin rejects with a closed reason; the credit stays. */
export async function rejectSettlement(
  deps: SettleCreditDependencies,
  context: CallContext,
  input: { readonly settlementId: unknown; readonly reasonCode: unknown },
): Promise<Result<CreditSettlementView, SettleCreditFailure>> {
  const admin = signedInAdmin(context);
  if (admin === null) return err({ code: 'access.denied' });
  const fields: { path: string; code: string }[] = [];
  const id = idOf<'WalletCreditSettlement'>(input?.settlementId);
  if (id === null) fields.push({ path: 'settlementId', code: 'format' });
  const reason = input?.reasonCode;
  if (!isSettlementRejectReason(reason)) fields.push({ path: 'reasonCode', code: 'value' });
  if (id === null || !isSettlementRejectReason(reason)) {
    return err({ code: 'validation.failed', fields });
  }
  const now = deps.clock.now();
  return deps.unitOfWork.run<CreditSettlementView, SettleCreditFailure>(
    context.market,
    async () => {
      const found = await decidable(deps, context, admin, id, now);
      if (!found.ok) return found;
      const row = found.value;
      if (!rejectReasonFits(row.kind, reason)) {
        return err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'value' }] });
      }
      const proof = await spend(deps, context, `reject:${id}`);
      if (!proof.ok) return proof;
      const decision = {
        status: 'rejected',
        decidedBy: admin,
        decidedAt: now,
        decisionReason: reason,
      } as const;
      if (!(await deps.settlements.decide(context.market, id, decision))) {
        throw new Error('wallet.settlement: a locked pending request changed');
      }
      await deps.audit.record(
        context,
        CreditSettlementRejected.entry(id, {
          before: { status: 'pending' },
          after: {
            status: 'rejected',
            kind: row.kind,
            requestedBy: row.requestedBy,
            reasonCode: reason,
            stepUpSessionId: proof.value.sessionId,
            stepUpVerifiedAt: proof.value.verifiedAt,
          },
        }),
      );
      return ok(settlementViewOf({ ...row, ...decision }));
    },
  );
}

export interface SettlementExpiryReport {
  readonly expired: number;
  /** Ids whose unit failed; they are tried again on the next run. */
  readonly failed: readonly string[];
}

export const SETTLEMENT_EXPIRY_BATCH = 100;

/** The worker's sweep: pending settlements past their expiry become `expired`, one unit each. */
export async function expireSettlements(
  deps: SettleCreditDependencies,
  context: CallContext,
): Promise<Result<SettlementExpiryReport, SettleCreditFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  const due = await deps.unitOfWork.run<
    readonly Id<'WalletCreditSettlement'>[],
    SettleCreditFailure
  >(
    market,
    async () => ok(await deps.settlements.duePending(market, now, SETTLEMENT_EXPIRY_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return due;
  let expired = 0;
  const failed: string[] = [];
  for (const id of due.value) {
    try {
      const done = await deps.unitOfWork.run<boolean, SettleCreditFailure>(market, async () => {
        const row = await deps.settlements.findForUpdate(market, id);
        if (row === null || row.status !== 'pending' || !isPastExpiry(row.expiresAt, now)) {
          return ok(false);
        }
        await deps.settlements.decide(market, id, {
          status: 'expired',
          decidedBy: null,
          decidedAt: now,
          decisionReason: null,
        });
        await deps.audit.record(
          context,
          CreditSettlementExpired.entry(id, {
            before: { status: 'pending' },
            after: { status: 'expired', kind: row.kind, requestedBy: row.requestedBy },
          }),
        );
        return ok(true);
      });
      if (done.ok && done.value) expired += 1;
    } catch {
      failed.push(id);
    }
  }
  return ok({ expired, failed });
}
