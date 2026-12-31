import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import { isPayoutReady, type AccountStatus } from '../domain/connected-account';
import { isCoolingOff } from '../domain/payout-change';
import { changesView, type PayoutChangeView } from './connect-flow';
import type { PaymentsDependencies } from './payments-dependencies';
import type { ConnectedAccountRecord } from './ports/connected-account-store';
import type { SellerNames } from './ports/seller-names';

// The admin's read-only view of the Market's connected accounts: state, waiting period and the
// kind and time of each bank change. No Stripe id, bank detail or requirement content.

/** One connected account for the admin list and view. */
export interface ConnectedAccountRow {
  readonly sellerId: string;
  /** The public store name; null when the seller has none or it could not be read (the panel shows the id). */
  readonly sellerName: string | null;
  readonly status: AccountStatus;
  readonly ready: boolean;
  readonly requirementsDue: number;
  readonly requirementsPastDue: boolean;
  readonly coolingOffUntil: Temporal.Instant | null;
  readonly payoutsPaused: boolean;
  readonly lastReadAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
}

export interface ConnectedAccountDetail extends ConnectedAccountRow {
  /** 1, and one more for each account that replaced a closed one. */
  readonly accountNumber: number;
  /** When the account was closed at Stripe; null too for one that Stripe only rejected. */
  readonly closedAt: Temporal.Instant | null;
  /** There is an account at Stripe that can be closed. */
  readonly closable: boolean;
  /** Newest first, at most 10. */
  readonly changes: readonly PayoutChangeView[];
}

/** The payments dependencies plus the store-name read, for the one-account view. */
export interface AdminAccountViewDependencies extends PaymentsDependencies {
  readonly sellerNames: SellerNames;
}

export type AdminAccountFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'payments.connected-account.not-found' };

const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

function rowOf(
  record: ConnectedAccountRecord,
  now: Temporal.Instant,
  sellerName: string | null = null,
): ConnectedAccountRow {
  return {
    sellerId: record.sellerId,
    sellerName,
    status: record.status,
    ready: isPayoutReady(record.status, record.coolingOffUntil, now),
    requirementsDue: record.requirementsDue,
    requirementsPastDue: record.requirementsPastDue,
    coolingOffUntil: isCoolingOff(record.coolingOffUntil, now) ? record.coolingOffUntil : null,
    payoutsPaused: isCoolingOff(record.payoutsPausedUntil, now),
    lastReadAt: record.lastReadAt,
    createdAt: record.createdAt,
  };
}

const logger = new Logger('AdminConnectedAccount');

/**
 * The seller's store name; a name that cannot be read degrades to null (the panel shows the id).
 * Call it OUTSIDE a unit of work: the sellers facade opens its own unit, and a unit inside a unit
 * is refused (NestedUnitOfWorkError), which would turn every name into null.
 */
async function storeNameOf(
  deps: AdminAccountViewDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<string | null> {
  try {
    const names = await deps.sellerNames.storeNames(context, [sellerId]);
    if (names === 'unavailable') {
      logger.warn({ msg: 'payments.admin-account.store-name-unavailable', sellerId });
      return null;
    }
    return names.get(sellerId) ?? null;
  } catch (error) {
    logger.warn({
      msg: 'payments.admin-account.store-name-failed',
      sellerId,
      error: error instanceof Error ? error.name : 'unknown',
    });
    return null;
  }
}

export async function viewConnectedAccount(
  deps: AdminAccountViewDependencies,
  context: CallContext,
  input: { readonly sellerId?: unknown },
): Promise<Result<ConnectedAccountDetail, AdminAccountFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  const parsed = typeof input?.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  if (parsed === null || !parsed.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
  }
  const sellerId = parsed.value;
  const found = await deps.unitOfWork.run<ConnectedAccountDetail, AdminAccountFailure>(
    context.market,
    async () => {
      const record = await deps.accounts.find(context.market, sellerId);
      if (record === null) return err({ code: 'payments.connected-account.not-found' });
      return ok({
        ...rowOf(record, deps.clock.now()),
        accountNumber: record.accountSeq,
        closedAt: record.closedAt,
        closable: record.accountRef !== null && record.closedAt === null,
        changes: await changesView(deps, context, sellerId),
      });
    },
    { readOnly: true },
  );
  if (!found.ok) return found;
  // After the unit has closed: the sellers facade opens a unit of its own.
  return ok({ ...found.value, sellerName: await storeNameOf(deps, context, sellerId) });
}
