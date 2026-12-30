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
import type { AdminCreditListReader } from './ports/admin-credit-list.reader';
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
  /** The credits that take-backs take from. */
  readonly credits: Pick<AdminCreditListReader, 'byIds' | 'standing' | 'grantStanding'>;
  readonly people: CreditPeople;
  readonly probes: Readonly<Record<string, PermissionProbe>>;
  readonly clock: Clock;
}

/** The credit a take-back takes from, as it stands now: the second admin checks it. */
export interface CreditInQuestion {
  readonly given: bigint;
  readonly takenBack: bigint;
  readonly left: bigint;
}

export interface WaitingSettlement extends CreditSettlementView {
  /** Null for a settlement. */
  readonly credit: CreditInQuestion | null;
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

async function creditsInQuestion(
  deps: WaitingSettlementsDependencies,
  { market }: CallContext,
  rows: readonly SettlementRequestRecord[],
): Promise<ReadonlyMap<string, CreditInQuestion>> {
  const now = deps.clock.now();
  const ids = rows.flatMap((row) => row.creditRequestId ?? []);
  const grants = rows.flatMap((row) => row.grantJournalId ?? []);
  const credits = ids.length === 0 ? [] : await deps.credits.byIds(market, ids);
  const standings = credits.length === 0 ? null : await deps.credits.standing(market, credits, now);
  // Two kinds of ids in one map: both are UUIDs, so none is in it twice.
  return new Map<string, CreditInQuestion>([
    ...credits.map((credit): [string, CreditInQuestion] => {
      const standing = standings?.get(credit.id);
      return [
        credit.id,
        {
          given: credit.amountMinor,
          takenBack: standing?.takenBack ?? 0n,
          left: standing?.left ?? 0n,
        },
      ];
    }),
    ...(grants.length === 0 ? [] : await deps.credits.grantStanding(market, grants, now)),
  ]);
}

export async function listWaitingSettlements(
  deps: WaitingSettlementsDependencies,
  context: CallContext,
): Promise<Result<WaitingSettlements, SettleCreditFailure>> {
  const admin = signedInAdmin(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<
    {
      readonly found: readonly SettlementRequestRecord[];
      readonly credits: ReadonlyMap<string, CreditInQuestion>;
    },
    SettleCreditFailure
  >(
    market,
    async () => {
      const found = await deps.settlements.waiting(market, now, WAITING_SETTLEMENTS_MAX + 1);
      return ok({ found, credits: await creditsInQuestion(deps, context, found) });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { found, credits } = read.value;
  const rows = found.slice(0, WAITING_SETTLEMENTS_MAX);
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
        credit: credits.get(row.creditRequestId ?? row.grantJournalId ?? '') ?? null,
        customerName: customer?.displayName ?? null,
        customerEmail: customer?.email ?? null,
        requestedByName: admins.get(row.requestedBy) ?? null,
        own,
        canDecide: !own && keys.has(WALLET_CREDIT_APPROVE.key),
      };
    }),
    more: found.length > rows.length,
    names: customerNamesState(customers),
  });
}
