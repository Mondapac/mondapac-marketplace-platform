import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { MAX_UNIT_TIMEOUT_MS } from '../../../platform/unit-of-work/unit-of-work';
import { MoneyCheckAlert } from '../../../platform/security-events/security-event-catalogue';
import { PayoutHoldPlaced } from '../domain/audit';
import {
  dayWindow,
  subjectKey,
  valuesKey,
  type FoundDifference,
  type MoneyCheckName,
  type Night,
  type StoredDifference,
} from '../domain/money-check';
import type { MoneyCheckDependencies } from './payout-dependencies';
import type { MoneyCheckAnswer } from './ports/money-check-source';

// Stores what a money check found, inside the caller's unit: the rows, the alert, and the hold on the
// payouts of a seller whose transfer differs. The three are written together or not at all.

/** New differences kept of one look, transfers not counted: those are always kept and held. */
export const KEPT_AT_ONCE = 200;
/** More sellers than this at once: probably not the sellers' transfers but the check or our books. */
export const MANY_SELLERS = 10;

type MoneyCheckReason = Parameters<typeof MoneyCheckAlert.event>[0]['payload']['reason'];

export const alertMoneyCheck = (
  deps: MoneyCheckDependencies,
  context: CallContext,
  check: MoneyCheckName,
  reason: MoneyCheckReason,
) => deps.securityEvents.record(context, MoneyCheckAlert.event({ payload: { check, reason } }));

/** One difference per subject and kind; the sellers of a repeated one are put together. */
function onePerSubject(found: readonly FoundDifference[]): readonly FoundDifference[] {
  const bySubject = new Map<string, FoundDifference>();
  for (const difference of found) {
    const key = subjectKey(difference);
    const first = bySubject.get(key);
    bySubject.set(
      key,
      first === undefined
        ? difference
        : {
            ...first,
            sellerIds: [...new Set([...first.sellerIds, ...difference.sellerIds])],
          },
    );
  }
  return [...bySubject.values()];
}

/**
 * Holds every payout of the seller until an admin has looked: one hold per difference and seller.
 * The seller's lock comes first, so no payout is planned beside it.
 */
async function holdSellers(
  deps: MoneyCheckDependencies,
  context: CallContext,
  fresh: readonly (FoundDifference & { readonly id: Id<'MoneyDifference'> })[],
  now: Temporal.Instant,
): Promise<number> {
  const { market } = context;
  const pairs = fresh
    .flatMap(({ id, sellerIds }) => sellerIds.map((sellerId) => ({ id, sellerId })))
    // Always in this order, so that two units never wait for each other.
    .sort((a, b) => (a.sellerId < b.sellerId ? -1 : a.sellerId > b.sellerId ? 1 : 0));
  let locked: Id<'Seller'> | null = null;
  let sellers = 0;
  for (const { id: differenceId, sellerId } of pairs) {
    if (sellerId !== locked) {
      await deps.cursors.ensure(market, sellerId, now);
      await deps.cursors.lock(market, sellerId);
      locked = sellerId;
      sellers += 1;
    }
    const id = deps.ids.next<'PayoutHold'>();
    const placed = await deps.holds.insertIfAbsent(market, {
      id,
      sellerId,
      sellerOrderId: null,
      reason: 'admin-review',
      origin: 'system',
      sourceRef: differenceId,
      placedBy: null,
      placedAt: now,
      releasedAt: null,
      releasedBy: null,
      releaseReason: null,
    });
    if (!placed) continue;
    await deps.audit.record(
      context,
      PayoutHoldPlaced.entry(id, {
        after: { sellerId, sellerOrderId: null, reason: 'admin-review', sourceRef: differenceId },
      }),
    );
  }
  return sellers;
}

export interface Written {
  /** How many different ones there were, stored or not. */
  readonly found: number;
  readonly fresh: number;
  readonly heldSellers: number;
  readonly truncated: boolean;
}

/**
 * Writes what one check found.
 * - Found before with the same values and not gone since: only when it was seen moves, also of one
 *   an admin closed. No second alert and no second hold.
 * - New, with other values, or back after it was gone: a new row, one alert for all of them, and a
 *   hold for a transfer.
 * - `gone`: compared again and no longer so.
 */
export async function writeFound(
  deps: MoneyCheckDependencies,
  context: CallContext,
  input: {
    readonly check: MoneyCheckName;
    readonly day: Temporal.PlainDate;
    readonly found: readonly FoundDifference[];
    readonly gone: readonly StoredDifference[];
    readonly at: Temporal.Instant;
  },
): Promise<Written> {
  const { market } = context;
  const { check, day, at } = input;
  const found = onePerSubject(input.found);
  const stored =
    found.length === 0
      ? []
      : await deps.moneyChecks.differencesOf(
          market,
          check,
          found.map(({ subjectRef }) => subjectRef),
        );
  const byValues = new Map(stored.map((row) => [valuesKey(row), row]));
  const again: StoredDifference[] = [];
  const unseen: FoundDifference[] = [];
  for (const difference of found) {
    const row = byValues.get(valuesKey(difference));
    if (row === undefined) unseen.push(difference);
    else again.push(row);
  }
  // The bound is for new subjects only: a row that takes the place of a live one is always kept, or
  // a known difference would vanish because it changed.
  const live = new Set(stored.filter(({ closedAt }) => closedAt === null).map(subjectKey));
  let added = 0;
  const kept = unseen.filter((difference) => {
    if (check === 'seller-transfers' || live.has(subjectKey(difference))) return true;
    added += 1;
    return added <= KEPT_AT_ONCE;
  });
  const fresh = kept.map((difference) => ({
    ...difference,
    id: deps.ids.next<'MoneyDifference'>(),
  }));
  const truncated = kept.length < unseen.length;

  const nowSubjects = new Set(found.map(subjectKey));
  const nowValues = new Set(found.map(valuesKey));
  const replaced = stored.filter(
    (row) => nowSubjects.has(subjectKey(row)) && !nowValues.has(valuesKey(row)),
  );
  const gone = [...replaced, ...input.gone.filter((row) => !nowValues.has(valuesKey(row)))];

  // First what is over: one row at a time is the live one of a subject.
  await deps.moneyChecks.markGone(market, gone, at);
  await deps.moneyChecks.foundAgain(market, again, day, at);
  await deps.moneyChecks.insertDifferences(market, fresh, day, at);
  const heldSellers =
    check === 'seller-transfers' ? await holdSellers(deps, context, fresh, at) : 0;

  if (fresh.length > 0) await alertMoneyCheck(deps, context, check, 'difference');
  if (truncated) await alertMoneyCheck(deps, context, check, 'truncated');
  if (heldSellers > MANY_SELLERS) await alertMoneyCheck(deps, context, check, 'many-sellers');
  return { found: found.length, fresh: fresh.length, heldSellers, truncated };
}

/**
 * One check of one day: its run, what it found, the holds and the alerts, in one unit. Null when the
 * check did not run.
 */
export async function writeRun(
  deps: MoneyCheckDependencies,
  context: CallContext,
  input: {
    readonly check: MoneyCheckName;
    readonly day: Temporal.PlainDate;
    readonly night: Night;
    readonly zone: string;
    readonly startedAt: Temporal.Instant;
    readonly answer: MoneyCheckAnswer;
    /** Stored ones that were compared again: those not found are gone. */
    readonly gone?: readonly StoredDifference[];
    /** The check stopped before the end, so more may differ than was found. */
    readonly stopped?: boolean;
    /** A day before the oldest one still asked for never got an answer. */
    readonly lostDay?: boolean;
  },
): Promise<Written | null> {
  const { market } = context;
  const { check, day, answer, startedAt } = input;
  const at = deps.clock.now();
  const written = await deps.unitOfWork.run<Written | null, never>(
    market,
    async () => {
      const run = {
        id: deps.ids.next<'MoneyCheckRun'>(),
        check,
        day,
        ...dayWindow(day, input.zone),
        startedAt,
        finishedAt: at,
      };
      if (answer.state === 'not-run') {
        // Asked again every hour, told once a night.
        const told = await deps.moneyChecks.hasFailedSince(market, check, input.night.begins);
        await deps.moneyChecks.insertRun(market, { ...run, outcome: answer });
        if (!told) await alertMoneyCheck(deps, context, check, 'not-run');
        return ok(null);
      }
      const result = await writeFound(deps, context, {
        check,
        day,
        found: answer.differences,
        gone: input.gone ?? [],
        at,
      });
      const truncated = result.truncated || input.stopped === true;
      await deps.moneyChecks.insertRun(market, {
        ...run,
        outcome: { state: 'done', compared: answer.compared, found: result.found, truncated },
      });
      if (input.stopped === true && !result.truncated) {
        await alertMoneyCheck(deps, context, check, 'truncated');
      }
      if (input.lostDay === true) await alertMoneyCheck(deps, context, check, 'day-missed');
      return ok(result);
    },
    { timeoutMs: MAX_UNIT_TIMEOUT_MS },
  );
  return written.ok ? written.value : null;
}
