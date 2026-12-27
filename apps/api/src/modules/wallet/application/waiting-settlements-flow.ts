import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { heldKeys, type PermissionProbe } from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { WALLET_CREDIT_APPROVE } from '../contracts/permissions';
import { signedInAdmin } from './admin-credit-flow';
import {
  customerNamesState,
  type CreditPeople,
  type CustomerNamesState,
} from './ports/credit-people';
import type {
  CreditSettlementRepository,
  SettlementRequestRecord,
} from './ports/credit-settlement.repository';
import {
  settlementViewOf,
  type CreditSettlementView,
  type SettleCreditFailure,
} from './settle-credit-flow';

// The settlements that wait for a second admin. A read: approving and rejecting run through their
// own use cases, which check the key, the step-up, the four-eyes rule and the expiry again.

/** The most rows of one answer; the queue is short, and `more` says when it is not. */
export const WAITING_SETTLEMENTS_MAX = 50;

export interface WaitingSettlementsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settlements: CreditSettlementRepository;
  readonly people: CreditPeople;
  readonly probes: Readonly<Record<string, PermissionProbe>>;
  readonly clock: Clock;
}

export interface WaitingSettlement extends CreditSettlementView {
  /** The customer's own name and sign-in address; null when unknown or not for this admin. */
  readonly customerName: string | null;
  readonly customerEmail: string | null;
  readonly requestedByName: string | null;
  /** The caller asked for it: another admin decides. */
  readonly own: boolean;
  /** The caller may approve or reject it. */
  readonly canDecide: boolean;
}

export interface WaitingSettlements {
  readonly entries: readonly WaitingSettlement[];
  /** More are waiting than this answer holds. */
  readonly more: boolean;
  readonly names: CustomerNamesState;
}

export async function listWaitingSettlements(
  deps: WaitingSettlementsDependencies,
  context: CallContext,
): Promise<Result<WaitingSettlements, SettleCreditFailure>> {
  const admin = signedInAdmin(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<readonly SettlementRequestRecord[], SettleCreditFailure>(
    market,
    async () => ok(await deps.settlements.waiting(market, now, WAITING_SETTLEMENTS_MAX + 1)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const rows = read.value.slice(0, WAITING_SETTLEMENTS_MAX);
  if (rows.length === 0) return ok({ entries: [], more: false, names: 'shown' });
  const [keys, customers, admins] = await Promise.all([
    heldKeys(context, deps.probes),
    deps.people.customers(
      context,
      rows.map((row) => row.customerAccountId),
    ),
    deps.people.admins(
      context,
      rows.map((row) => row.requestedBy),
    ),
  ]);
  return ok({
    entries: rows.map((row) => {
      const customer =
        typeof customers === 'string' ? undefined : customers.get(row.customerAccountId);
      const own = row.requestedBy === admin;
      return {
        ...settlementViewOf(row),
        customerName: customer?.displayName ?? null,
        customerEmail: customer?.email ?? null,
        requestedByName: admins.get(row.requestedBy) ?? null,
        own,
        canDecide: !own && keys.has(WALLET_CREDIT_APPROVE.key),
      };
    }),
    more: read.value.length > rows.length,
    names: customerNamesState(customers),
  });
}
