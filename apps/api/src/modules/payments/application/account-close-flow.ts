import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import { PAYMENTS_CONNECTED_ACCOUNT_CLOSE } from '../contracts/permissions';
import { ConnectedAccountClosed, ConnectedAccountCloseRequested } from '../domain/audit';
import { closedAtStripe, keepClosing, provesClosed } from './account-follow-up-flow';
import type { AdminReportDependencies, AdminReportFailure } from './account-report-flow';
import {
  viewConnectedAccount,
  type AdminAccountFailure,
  type ConnectedAccountDetail,
} from './admin-account-flow';
import type { ConnectedAccountRecord } from './ports/connected-account-store';
import { recordTransferAlert } from './transfer-alerts';

// Closing a seller's account at Stripe (condition HP-3; design payments.md 4.6 item 5). It is final and it
// moves no money: Stripe closes only an account with nothing in it. The Seller Owner then starts a new one.

export type CloseAccountFailure =
  | AdminAccountFailure
  | Extract<AdminReportFailure, { readonly actionKey: string }>
  /** The seller has no account at Stripe. */
  | { readonly code: 'payments.connected-account.not-started' }
  | { readonly code: 'payments.connected-account.already-closed' }
  /** Money, or a payment on its way, is still in the account: nothing was closed. */
  | { readonly code: 'payments.connected-account.balance-remaining' }
  /** Stripe gave no clear answer. "Check now" finds an account that was closed all the same. */
  | { readonly code: 'payment.provider-unavailable' };

const logger = new Logger('AccountClose');

/** What the admin's two-step code is given for: this seller, and closing. */
export const closeSubject = (sellerId: string): string => `${sellerId}:close`;

/** The account that can be closed, or why there is none. */
function closable(
  row: ConnectedAccountRecord | null,
): Result<{ readonly accountRef: string; readonly accountSeq: number }, CloseAccountFailure> {
  if (row === null || row.accountRef === null) {
    return err({ code: 'payments.connected-account.not-started' });
  }
  return row.closedAt === null
    ? ok({ accountRef: row.accountRef, accountSeq: row.accountSeq })
    : err({ code: 'payments.connected-account.already-closed' });
}

/**
 * `close-connected-account`: the code is spent before Stripe is asked for anything. An account that is
 * closed already is only stored. After an unclear answer Stripe is asked again what is true, so a close
 * whose answer was lost is not reported as a failure. No Stripe call runs inside a database transaction.
 */
export async function closeConnectedAccount(
  deps: AdminReportDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown },
): Promise<Result<ConnectedAccountDetail, CloseAccountFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
    return err({ code: 'access.denied' });
  }
  const parsed = typeof input?.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  if (parsed === null || !parsed.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
  }
  const sellerId = parsed.value;
  const proven = await deps.unitOfWork.run<
    { readonly accountRef: string; readonly accountSeq: number },
    CloseAccountFailure
  >(market, async () => {
    const account = closable(await deps.accounts.find(market, sellerId));
    if (!account.ok) return account;
    const subject = closeSubject(sellerId);
    const spent = await deps.stepUp.consume(context, PAYMENTS_CONNECTED_ACCOUNT_CLOSE.key, subject);
    if (spent.ok) {
      // Closing cannot be undone, so who asked is on record whatever happens after this.
      await deps.audit.record(
        context,
        ConnectedAccountCloseRequested.entry(sellerId, {
          after: { accountNumber: account.value.accountSeq },
        }),
      );
      return account;
    }
    const { error } = spent;
    return error.code === 'second-factor.required' ||
      error.code === 'second-factor.enrolment-required'
      ? err({ code: error.code, actionKey: error.actionKey, subject })
      : err({ code: error.code === 'access.unavailable' ? error.code : 'access.denied' });
  });
  if (!proven.ok) return proven;
  const { accountRef, accountSeq } = proven.value;

  const done = await closeAtStripe(deps, context, sellerId, accountRef);
  if (!done.ok) return done;
  const kept = await keepClosing(deps, context, sellerId, accountRef, async () => {
    await deps.audit.record(
      context,
      ConnectedAccountClosed.entry(sellerId, { after: { accountNumber: accountSeq } }),
    );
    await recordTransferAlert(deps, context, 'payout-account-closed', sellerId);
  });
  if (!kept) return err({ code: 'payment.provider-unavailable' });
  return viewConnectedAccount(deps, context, { sellerId });
}

/** Closes the account, or finds it closed. Money in it is looked for first, in our own words. */
async function closeAtStripe(
  deps: AdminReportDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  accountRef: string,
): Promise<Result<undefined, CloseAccountFailure>> {
  const failed = (step: string, code: string): Result<never, CloseAccountFailure> => {
    logger.warn({
      msg: 'payments.connected-account.close-failed',
      step,
      code,
      sellerId,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'payment.provider-unavailable' });
  };
  const now = await deps.connect.closureOf(accountRef);
  if (!now.ok) return failed('read', now.error.code);
  // Closed by an earlier try that ended before it was stored, or closed in Stripe.
  if (provesClosed(now.value, context.market, sellerId)) return ok(undefined);
  if (
    now.value.metadataMarketId !== context.market.marketId ||
    now.value.metadataSellerId !== sellerId
  ) {
    return failed('read', 'not-on-record');
  }
  const balance = await deps.connect.hasBalance(accountRef);
  if (!balance.ok) return failed('balance', balance.error.code);
  if (balance.value) return err({ code: 'payments.connected-account.balance-remaining' });
  const closed = await deps.connect.closeAccount(accountRef);
  if (closed.ok) return ok(undefined);
  if (closed.error.code === 'balance-remaining') {
    return err({ code: 'payments.connected-account.balance-remaining' });
  }
  return (await closedAtStripe(deps, context, sellerId, accountRef))
    ? ok(undefined)
    : failed('close', closed.error.code);
}
