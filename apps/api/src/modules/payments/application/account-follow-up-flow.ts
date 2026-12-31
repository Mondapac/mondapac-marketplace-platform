import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { isPlatformAdminActor, type AccessDenied } from '../../../platform/authz';
import type { AccountFollowUp, AccountFollowUpFailure } from '../contracts';
import { followUpState, type FollowUpState } from '../domain/account-follow-up';
import {
  ConnectedAccountChecked,
  PayoutAccountReminderRequested,
  type ACCOUNT_CHECK_OUTCOMES,
} from '../domain/audit';
import type { AccountSnapshot } from '../domain/connected-account';
import { PayoutAccountReminderRequestedEvent } from '../domain/events';
import { isCoolingOff } from '../domain/payout-change';
import {
  viewConnectedAccount,
  type AdminAccountViewDependencies,
  type ConnectedAccountDetail,
} from './admin-account-flow';
import type { PaymentsDependencies } from './payments-dependencies';
import type { AccountClosure } from './ports/connect-gateway';
import type { FollowUpAction, FollowUpLimits } from './ports/follow-up-limits';
import type { PayoutAccountReminderStore } from './ports/payout-account-reminder-store';
import type { SellerStanding } from './ports/seller-standing';
import { storeAccountLeft, storeAccountRead, type StoredRead } from './store-account-read';

// What an admin can do about a payout account that holds a seller's money back (accounting 2.2):
// have it read from Stripe now, and ask for a reminder to the seller's Owner. Neither changes a
// setting, releases money or tells the admin anything the account page does not show.

export interface AccountFollowUpDependencies extends AdminAccountViewDependencies {
  readonly reminders: PayoutAccountReminderStore;
  readonly limits: FollowUpLimits;
  readonly standing: SellerStanding;
}

type FollowUpRefusal =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number };

const logger = new Logger('AccountFollowUp');

/** A read this fresh is answered as it is, without asking Stripe again. */
export const FRESH_READ_SECONDS = 30;
/** Another change of the account in the same moment: stored again this many times, then given up. */
const STORE_ATTEMPTS = 3;
/** `recordsOf` takes at most this many sellers. */
const READ_CHUNK = 100;

interface Caller {
  readonly adminId: Id<'Account'>;
  readonly sellerId: Id<'Seller'>;
}

/** The platform admin and the seller, and one more attempt counted; a counter that fails refuses. */
async function admit(
  deps: AccountFollowUpDependencies,
  context: CallContext,
  action: FollowUpAction,
  rawSellerId: unknown,
): Promise<Result<Caller, FollowUpRefusal>> {
  const { actor, market } = context;
  if (!isPlatformAdminActor(actor) || actor.kind !== 'authenticated') {
    return err({ code: 'access.denied' });
  }
  const parsed = typeof rawSellerId === 'string' ? parseId<'Seller'>(rawSellerId) : null;
  if (parsed === null || !parsed.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
  }
  const caller = { adminId: actor.accountId, sellerId: parsed.value };
  let wait: number | null;
  try {
    wait = await deps.limits.take(market, action, caller.adminId, caller.sellerId);
  } catch {
    logger.error({
      msg: 'payments.account-follow-up.limit-unavailable',
      action,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
  return wait === null ? ok(caller) : err({ code: 'request.throttled', retryAfterSeconds: wait });
}

// ---- Check now ----------------------------------------------------------------------------------

export interface AccountCheck {
  /** `recent`: a read that is only moments old, or a newer one, is shown instead of this one. */
  readonly outcome: 'checked' | 'recent';
  /**
   * False when the bank account could not be compared with the one on record: the key is missing, or
   * Stripe shows none. Null for `recent`: this check compared nothing.
   */
  readonly bankCompared: boolean | null;
  readonly account: ConnectedAccountDetail;
}

export type AccountCheckFailure =
  | FollowUpRefusal
  | { readonly code: 'payments.connected-account.not-found' }
  /** The seller never started an account at Stripe: there is nothing to read. */
  | { readonly code: 'payments.connected-account.not-started' }
  | { readonly code: 'payment.provider-unavailable' };

/** The account at Stripe is the one on record, of this seller and this Market. */
const isOnRecord = (
  snapshot: AccountSnapshot,
  accountRef: string,
  sellerId: string,
  market: MarketContext,
): boolean =>
  snapshot.id === accountRef &&
  snapshot.metadataMarketId === market.marketId &&
  snapshot.metadataSellerId === sellerId;

/**
 * "Check now": reads the stored account again from Stripe and keeps what it shows through the same
 * code as a Connect event ({@link storeAccountRead}), so a changed bank account found here starts
 * the same waiting period. It never links an account to a seller, and a read that fails changes
 * nothing and is no failed live check of a transfer. The caller is audited on every real read.
 */
export async function checkConnectedAccount(
  deps: AccountFollowUpDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown },
): Promise<Result<AccountCheck, AccountCheckFailure>> {
  const admitted = await admit(deps, context, 'check', input?.sellerId);
  if (!admitted.ok) return admitted;
  const { market } = context;
  const { sellerId } = admitted.value;
  const answer = async (
    outcome: AccountCheck['outcome'],
    bankCompared: boolean | null,
  ): Promise<Result<AccountCheck, AccountCheckFailure>> => {
    const account = await viewConnectedAccount(deps, context, { sellerId });
    return account.ok ? ok({ outcome, bankCompared, account: account.value }) : account;
  };
  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.accounts.find(market, sellerId)),
    { readOnly: true },
  );
  if (!found.ok) return err({ code: 'access.unavailable' });
  const accountRef = found.value?.accountRef ?? null;
  if (found.value === null || accountRef === null) {
    return err({ code: 'payments.connected-account.not-started' });
  }
  // Closed for good: there is nothing left to read.
  if (found.value.closedAt !== null) return answer('recent', null);
  // Before the call: whatever Stripe changes while it answers counts as newer than this read.
  const readAt = deps.clock.now();
  const last = found.value.lastReadAt;
  if (last !== null && readAt.since(last).total('seconds') < FRESH_READ_SECONDS) {
    return answer('recent', null);
  }
  const read = await deps.connect.readAccount(accountRef);
  // Stripe shows a closed account no more and refuses the read; whether it is closed it still says.
  if (!read.ok && read.error.code === 'payment.provider-rejected') {
    if (await closedAtStripe(deps, context, sellerId, accountRef)) {
      const left = await keepClosing(deps, context, sellerId, accountRef, () =>
        deps.audit.record(context, checkedEntry(sellerId, 'updated')),
      );
      if (left) return answer('checked', false);
    }
  }
  if (!read.ok || !isOnRecord(read.value, accountRef, sellerId, market)) {
    logger.warn({
      msg: 'payments.connected-account.check-failed',
      code: read.ok ? 'not-on-record' : read.error.code,
      sellerId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    await auditFailedCheck(deps, context, sellerId);
    return err({ code: 'payment.provider-unavailable' });
  }
  const kept = await keepRead(deps, context, sellerId, read.value, readAt);
  if (kept === null) {
    await auditFailedCheck(deps, context, sellerId);
    return err({ code: 'payment.provider-unavailable' });
  }
  return kept.stored ? answer('checked', kept.bankCompared) : answer('recent', null);
}

/**
 * Whether Stripe's own word is that this seller's account is closed. Stripe erases the metadata of an
 * account when it closes it (tried in test mode, 2026-12-31), so none is no contradiction: the id comes
 * from our own record, and Stripe refuses the read of an account that was never on this platform.
 * Metadata that names another seller or Market is one.
 */
export const provesClosed = (
  closure: AccountClosure,
  market: MarketContext,
  sellerId: string,
): boolean =>
  closure.closed &&
  (closure.metadataMarketId ?? market.marketId) === market.marketId &&
  (closure.metadataSellerId ?? sellerId) === sellerId;

/** Asks Stripe whether the account is closed ({@link provesClosed}). Anything less is no proof. */
export async function closedAtStripe(
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: string,
  accountRef: string,
): Promise<boolean> {
  const closure = await deps.connect.closureOf(accountRef);
  return closure.ok && provesClosed(closure.value, context.market, sellerId);
}

/**
 * Stores that the account is closed at Stripe, with what `also` writes, in one unit. False when the
 * seller has another account by now, or other changes kept getting in first.
 */
export async function keepClosing(
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: string,
  accountRef: string,
  also: () => Promise<void>,
): Promise<boolean> {
  const { market } = context;
  for (let attempt = 0; attempt < STORE_ATTEMPTS; attempt += 1) {
    const kept = await deps.unitOfWork.run<undefined, { readonly code: 'conflict' }>(
      market,
      async () => {
        const at = deps.clock.now();
        const row = await deps.accounts.lockForTransfer(market, sellerId, at);
        if (row === null || row.accountRef !== accountRef) return err({ code: 'conflict' });
        const left = await storeAccountLeft(deps, context, row, at, true, null);
        if (!left.ok) return left;
        await also();
        return ok(undefined);
      },
    );
    if (kept.ok) return true;
  }
  return false;
}

const checkedEntry = (sellerId: Id<'Seller'>, outcome: (typeof ACCOUNT_CHECK_OUTCOMES)[number]) =>
  ConnectedAccountChecked.entry(sellerId, { after: { outcome } });

async function auditFailedCheck(
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<void> {
  await deps.unitOfWork.run(context.market, async () => {
    await deps.audit.record(context, checkedEntry(sellerId, 'unavailable'));
    return ok(undefined);
  });
}

/** Stores the read and its audit row in one unit; null when other changes kept getting in first. */
async function keepRead(
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  snapshot: AccountSnapshot,
  readAt: Temporal.Instant,
): Promise<StoredRead | null> {
  const { market } = context;
  for (let attempt = 0; attempt < STORE_ATTEMPTS; attempt += 1) {
    const kept = await deps.unitOfWork.run<StoredRead, { readonly code: 'conflict' }>(
      market,
      async () => {
        const row = await deps.accounts.find(market, sellerId);
        if (row === null || row.accountRef !== snapshot.id) return err({ code: 'conflict' });
        const stored = await storeAccountRead(deps, context, row, snapshot, readAt, {
          kind: 'live-check',
        });
        if (!stored.ok) return stored;
        await deps.audit.record(
          context,
          checkedEntry(sellerId, stored.value.stored ? 'updated' : 'superseded'),
        );
        return stored;
      },
    );
    if (kept.ok) return kept.value;
  }
  return null;
}

// ---- Remind -------------------------------------------------------------------------------------

/** Why no reminder was asked for, though the caller may ask. */
export type ReminderRefusal = Exclude<FollowUpState, 'remindable'> | 'seller-inactive';

export type RemindFailure =
  | FollowUpRefusal
  | { readonly code: 'payments.reminder.seller-not-found' }
  | { readonly code: 'payments.reminder.not-needed'; readonly reason: ReminderRefusal };

/** The day of a reminder: in the Market's zone, where the admins work. */
const today = (deps: PaymentsDependencies, market: MarketContext): Temporal.PlainDate =>
  deps.clock.now().toZonedDateTimeISO(deps.policy.marketTimeZone(market)).toPlainDate();

/**
 * "Remind": asks for one mail to the seller's Owner, at most one per seller and day. Only while the
 * seller has something to do; the state is the stored one. The reminder, its audit row and the
 * event commit together; notifications looks the address up when it sends.
 */
export async function remindPayoutAccount(
  deps: AccountFollowUpDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown },
): Promise<Result<{ readonly state: 'reminded-today' }, RemindFailure>> {
  const admitted = await admit(deps, context, 'remind', input?.sellerId);
  if (!admitted.ok) return admitted;
  const { market } = context;
  const { sellerId, adminId } = admitted.value;
  // Outside the unit: the sellers facade opens its own.
  const standing = await deps.standing.standingOf(context, sellerId);
  if (standing === 'unavailable') return err({ code: 'access.unavailable' });
  if (standing === 'unknown') return err({ code: 'payments.reminder.seller-not-found' });
  if (standing === 'inactive') {
    return err({ code: 'payments.reminder.not-needed', reason: 'seller-inactive' });
  }
  return deps.unitOfWork.run<{ readonly state: 'reminded-today' }, RemindFailure>(
    market,
    async () => {
      const account = await deps.accounts.find(market, sellerId);
      const now = deps.clock.now();
      const state = followUpState(account, false, now);
      if (state !== 'remindable') {
        return err({ code: 'payments.reminder.not-needed', reason: state });
      }
      const reminderId = deps.ids.next<'PayoutAccountReminder'>();
      const inserted = await deps.reminders.insert(market, {
        id: reminderId,
        sellerId,
        sentOn: today(deps, market),
        sentAt: now,
        sentBy: adminId,
      });
      if (!inserted) {
        return err({ code: 'payments.reminder.not-needed', reason: 'reminded-today' });
      }
      await deps.audit.record(
        context,
        PayoutAccountReminderRequested.entry(sellerId, { after: { reminderId } }),
      );
      await deps.outbox.append(context, [
        PayoutAccountReminderRequestedEvent.record({
          aggregateId: reminderId,
          aggregateVersion: 1,
          occurredAt: now,
          payload: { reminderId, sellerId },
        }),
      ]);
      return ok({ state: 'reminded-today' });
    },
  );
}

// ---- The state of many accounts -----------------------------------------------------------------

export async function accountFollowUps(
  deps: Pick<
    AccountFollowUpDependencies,
    'unitOfWork' | 'accounts' | 'reminders' | 'policy' | 'clock'
  >,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<Result<readonly AccountFollowUp[], AccountFollowUpFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  if (sellerIds.some((id) => !parseId(id).ok)) {
    return err({ code: 'validation.failed' });
  }
  const { market } = context;
  const now = deps.clock.now();
  const day = now.toZonedDateTimeISO(deps.policy.marketTimeZone(market)).toPlainDate();
  const wanted = [...new Set(sellerIds)];
  const read = await deps.unitOfWork.run<AccountFollowUp[], never>(
    market,
    async () => {
      const out: AccountFollowUp[] = [];
      for (let at = 0; at < wanted.length; at += READ_CHUNK) {
        const chunk = wanted.slice(at, at + READ_CHUNK);
        const accounts = await deps.accounts.recordsOf(market, chunk);
        const reminded = await deps.reminders.remindedOn(market, chunk, day);
        for (const sellerId of chunk) {
          const account = accounts.get(sellerId) ?? null;
          const until = account?.coolingOffUntil ?? null;
          out.push({
            sellerId,
            state: followUpState(account, reminded.has(sellerId), now),
            coolingOffUntil: isCoolingOff(until, now) ? until : null,
          });
        }
      }
      return ok(out);
    },
    { readOnly: true },
  );
  return read.ok ? read : err({ code: 'payments.unavailable' });
}
