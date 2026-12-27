import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../authz';
import { reduceDatabaseError } from '../persistence/database-error';
import { StaleAggregateError } from '../unit-of-work/errors';
import {
  amountInForce,
  changeSubject,
  isCancellable,
  isRisky,
  parseLimitAmount,
  parseLimitReason,
  pendingVersion,
  startOf,
  versionInForce,
  type LimitDefinition,
  type LimitVersion,
} from './limit';
import type { LimitDecision, LimitDependencies } from './ports';

// Reading and changing the limits of one module. Authorisation is the access declaration of the use
// case that calls this; here the actor must also be an admin in a session of their own. Every change
// takes the Market's lock, checks the limit as it is then and spends a two-step code given for exactly
// that change, all in one unit with its audit row.

export type LimitFailure =
  | { readonly code: 'access.denied' | 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  /** The limit is not what the admin saw. */
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'limit.not-found' }
  /** One change already waits: cancel it first. */
  | { readonly code: 'limit.pending' }
  /** The change has started, or starts within a minute. */
  | { readonly code: 'limit.started' }
  | { readonly code: LimitSecondAdminIssue };

export type LimitSecondAdminIssue =
  /** The admin who asked for the change cannot approve it. */
  | 'limit.second-admin-required'
  /** The one who asked, or the one who approves, has not been an admin long enough. */
  | 'limit.second-admin-waiting'
  /** Fewer than two admins count, so nobody could approve it. */
  | 'limit.second-admin-missing';

const logger = new Logger('DatedLimits');

const HISTORY_ROWS = 100;
const ADMINS_NEEDED = 2;

export interface LimitPendingView {
  readonly id: Id<'LimitVersion'>;
  readonly amount: bigint;
  readonly reason: string;
  readonly requestedAt: Temporal.Instant;
  /** Null when the admin cannot be named. */
  readonly requestedBy: string | null;
  readonly approvedBy: string | null;
  /** Null: it waits for a second admin. */
  readonly startsAt: Temporal.Instant | null;
  readonly cancellable: boolean;
  /**
   * What stops the admin who reads the page from approving it; null: nothing, or no approval needed.
   * `access.unavailable`: who counts as a second admin could not be read.
   */
  readonly blockedBy: LimitSecondAdminIssue | 'access.unavailable' | null;
}

export interface LimitView<S extends string> {
  readonly definition: LimitDefinition<S>;
  readonly amount: bigint;
  /** Null: the value of the Market file, in force since an unknown day. */
  readonly since: Temporal.Instant | null;
  /** The change a new one follows; null: the Market file. */
  readonly followsId: Id<'LimitVersion'> | null;
  readonly pending: LimitPendingView | null;
}

export interface LimitsView<S extends string> {
  readonly currency: string;
  readonly limits: readonly LimitView<S>[];
}

export interface LimitHistoryRow<S extends string> {
  readonly version: LimitVersion<S>;
  readonly requestedBy: string | null;
  readonly approvedBy: string | null;
  readonly cancelledBy: string | null;
}

const invalid = (path: string, code: string): LimitFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

/** An admin in a session of their own; nobody changes a limit while signed in as a seller. */
function adminOf({ actor }: CallContext): Id<'Account'> | null {
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') return null;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker === undefined || marker === null ? actor.accountId : null;
}

/**
 * The amounts in force, by limit, inside the caller's open unit. A limit the Market does not have is
 * absent. A failed read or a damaged row throws: the caller must never go on with a guess.
 */
export async function limitsInForce<S extends string>(
  deps: Pick<LimitDependencies<S>, 'repository' | 'definitions' | 'fileAmount'>,
  market: MarketContext,
  now: Temporal.Instant,
): Promise<ReadonlyMap<S, bigint>> {
  const versions = await deps.repository.live(market);
  const amounts = new Map<S, bigint>();
  for (const definition of deps.definitions) {
    const file = deps.fileAmount(market, definition.setting);
    if (file === null) continue;
    amounts.set(definition.setting, amountInForce(definition, versions, file, now));
  }
  return amounts;
}

/** {@link limitsInForce} for a caller without an open unit. */
export async function readLimits<S extends string>(
  deps: Pick<
    LimitDependencies<S>,
    'repository' | 'definitions' | 'fileAmount' | 'unitOfWork' | 'clock'
  >,
  market: MarketContext,
): Promise<ReadonlyMap<S, bigint>> {
  const read = await deps.unitOfWork.run<ReadonlyMap<S, bigint>, never>(
    market,
    async () => ok(await limitsInForce(deps, market, deps.clock.now())),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('limits.unreadable');
  return read.value;
}

const secondAdminIssue = (
  settled: readonly Id<'Account'>[] | null,
  approver: Id<'Account'>,
  requester: Id<'Account'>,
): LimitSecondAdminIssue | 'access.unavailable' | null => {
  if (approver === requester) return 'limit.second-admin-required';
  if (settled === null) return 'access.unavailable';
  return settled.includes(approver) && settled.includes(requester)
    ? null
    : 'limit.second-admin-waiting';
};

const settledOf = async <S extends string>(deps: LimitDependencies<S>, context: CallContext) =>
  deps.settledAdmins === undefined ? null : deps.settledAdmins(context);

/** An admin reads the limits, what is in force and what waits. */
export async function viewLimits<S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
): Promise<Result<LimitsView<S>, LimitFailure>> {
  const { market } = context;
  const reader = adminOf(context);
  if (reader === null) return err({ code: 'access.denied' });
  const currency = deps.currency(market);
  if (currency === null) return err({ code: 'access.unavailable' });
  const read = await deps.unitOfWork.run<readonly LimitVersion<S>[], never>(
    market,
    async () => ok(await deps.repository.live(market)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const versions = read.value;
  const now = deps.clock.now();
  const waiting = versions.filter(
    ({ startsAt }) => startsAt === null || Temporal.Instant.compare(startsAt, now) > 0,
  );
  const settled = waiting.some(({ startsAt }) => startsAt === null)
    ? await settledOf(deps, context)
    : null;
  const names = await deps.namesOf(context, peopleOf(waiting));
  const limits = deps.definitions.flatMap((definition): LimitView<S>[] => {
    const { setting } = definition;
    const file = deps.fileAmount(market, setting);
    if (file === null) return [];
    const current = versionInForce(versions, setting, now);
    const pending = pendingVersion(versions, setting, now);
    return [
      {
        definition,
        amount: amountInForce(definition, versions, file, now),
        since: current?.startsAt ?? null,
        followsId: current?.id ?? null,
        pending:
          pending === null
            ? null
            : {
                id: pending.id,
                amount: pending.amount,
                reason: pending.reason,
                requestedAt: pending.requestedAt,
                requestedBy: names.get(pending.requestedBy) ?? null,
                approvedBy:
                  pending.approvedBy === null ? null : (names.get(pending.approvedBy) ?? null),
                startsAt: pending.startsAt,
                cancellable: isCancellable(pending, now),
                blockedBy:
                  pending.startsAt === null
                    ? secondAdminIssue(settled, reader, pending.requestedBy)
                    : null,
              },
      },
    ];
  });
  return ok({ currency, limits });
}

function peopleOf(versions: readonly LimitVersion[]): readonly Id<'Account'>[] {
  const people = versions.flatMap(({ requestedBy, approvedBy, cancelledBy }) => [
    requestedBy,
    approvedBy,
    cancelledBy,
  ]);
  return [...new Set(people.filter((id) => id !== null))];
}

/** The latest changes of every limit, newest first, the cancelled ones included. */
export async function viewLimitHistory<S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
): Promise<Result<readonly LimitHistoryRow<S>[], LimitFailure>> {
  const { market } = context;
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const read = await deps.unitOfWork.run<readonly LimitVersion<S>[], never>(
    market,
    async () => ok(await deps.repository.latest(market, HISTORY_ROWS)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const names = await deps.namesOf(context, peopleOf(read.value));
  const nameOf = (id: Id<'Account'> | null) => (id === null ? null : (names.get(id) ?? null));
  return ok(
    read.value.map((version) => ({
      version,
      requestedBy: nameOf(version.requestedBy),
      approvedBy: nameOf(version.approvedBy),
      cancelledBy: nameOf(version.cancelledBy),
    })),
  );
}

/** Spends the two-step code given for `subject`, in the open unit. */
async function spendCode<S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
  actionKey: string,
  subject: string,
): Promise<Result<ConsumedStepUp, LimitFailure>> {
  const spent = await deps.stepUp.consume(context, actionKey, subject);
  if (spent.ok) return spent;
  const { error } = spent;
  if (
    error.code === 'second-factor.required' ||
    error.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: error.code, actionKey: error.actionKey });
  }
  return err({ code: error.code === 'access.unavailable' ? error.code : 'access.denied' });
}

/**
 * The guard trigger or the index of the chain (`…_chain_key` in every module) said no. Both are checked
 * here first, so they answer when another writer was faster or two clocks differ: the admin looks again,
 * and the log says which, because a node with a wrong clock would answer so every time. Any other
 * refusal, a CHECK above all, is a fault of this code and throws.
 */
function refusedByDatabase(error: unknown, { market, correlationId }: CallContext): boolean {
  const refusal = reduceDatabaseError(error);
  const outdated =
    refusal?.sqlState === '23001' ||
    (refusal?.sqlState === '23505' && refusal.constraint?.endsWith('_chain_key') === true);
  if (!outdated) return false;
  logger.warn({
    msg: 'limits.refused-by-database',
    sqlState: refusal.sqlState,
    constraint: refusal.constraint,
    marketId: market.marketId,
    correlationId,
  });
  return true;
}

/** The state of the limits as one write sees it, under the Market's lock. */
interface Writing<S extends string> {
  readonly now: Temporal.Instant;
  readonly versions: readonly LimitVersion<S>[];
}

/** The shared frame of a write: the unit, the lock and the refusals of the database. */
async function writeLimits<S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
  change: (writing: Writing<S>) => Promise<Result<LimitVersion<S>, LimitFailure>>,
): Promise<Result<LimitVersion<S>, LimitFailure>> {
  const { market } = context;
  try {
    return await deps.unitOfWork.run<LimitVersion<S>, LimitFailure>(market, async () => {
      await deps.repository.lock(market, deps.clock.now());
      const versions = await deps.repository.live(market);
      // Read after the lock, which may have been waited for.
      return change({ now: deps.clock.now(), versions });
    });
  } catch (error) {
    if (error instanceof StaleAggregateError || refusedByDatabase(error, context)) {
      return err({ code: 'conflict.stale' });
    }
    throw error;
  }
}

/** What stands in the way of `amount`: its hard limits, and the module's rule between limits. */
function amountIssue<S extends string>(
  deps: LimitDependencies<S>,
  market: MarketContext,
  definition: LimitDefinition<S>,
  amount: bigint,
  { versions, now }: Writing<S>,
): string | null {
  if (amount < definition.min || amount > definition.max) return 'range';
  return (
    deps.conflictOf?.(definition.setting, amount, (setting) => {
      const other = deps.definitions.find((candidate) => candidate.setting === setting);
      const file = deps.fileAmount(market, setting);
      if (other === undefined || file === null) return [];
      const pending = pendingVersion(versions, setting, now);
      return [
        amountInForce(other, versions, file, now),
        ...(pending === null ? [] : [pending.amount]),
      ];
    }) ?? null
  );
}

export interface ChangeLimitInput {
  readonly setting: unknown;
  /** A string of digits: minor units of the Market currency, days, points… */
  readonly amount: unknown;
  /** The change the admin saw in force; null: the Market file. */
  readonly followsId: unknown;
  readonly reason: unknown;
}

/** An admin changes a limit: at once, after the wait, or once a second admin approved it. */
export async function changeLimit<S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
  input: ChangeLimitInput,
): Promise<Result<LimitVersion<S>, LimitFailure>> {
  const { market } = context;
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const definition = deps.definitions.find(({ setting }) => setting === input.setting);
  const file = definition === undefined ? null : deps.fileAmount(market, definition.setting);
  if (definition === undefined || file === null) return err({ code: 'limit.not-found' });
  const amount = parseLimitAmount(input.amount);
  const reason = parseLimitReason(input.reason);
  const follows = input.followsId === null ? null : idOf(input.followsId);
  if (amount === null) return err(invalid('amount', 'format'));
  if (reason === null) return err(invalid('reason', 'length'));
  if (follows === undefined) return err(invalid('followsId', 'format'));
  // Asked before the unit opens: identity reads it in a unit of its own.
  const settled = definition.secondAdmin ? await settledOf(deps, context) : null;

  return writeLimits(deps, context, async (writing) => {
    const { now, versions } = writing;
    if (pendingVersion(versions, definition.setting, now) !== null) {
      return err({ code: 'limit.pending' });
    }
    if ((versionInForce(versions, definition.setting, now)?.id ?? null) !== follows) {
      return err({ code: 'conflict.stale' });
    }
    const inForce = amountInForce(definition, versions, file, now);
    if (amount === inForce) return err(invalid('amount', 'unchanged'));
    const issue = amountIssue(deps, market, definition, amount, writing);
    if (issue !== null) return err(invalid('amount', issue));
    const risky = isRisky(definition, inForce, amount);
    const needsApproval = risky && definition.secondAdmin;
    if (needsApproval) {
      if (settled === null) return err({ code: 'access.unavailable' });
      if (settled.length < ADMINS_NEEDED) return err({ code: 'limit.second-admin-missing' });
      if (!settled.includes(accountId)) return err({ code: 'limit.second-admin-waiting' });
    }
    const spent = await spendCode(
      deps,
      context,
      deps.stepUpActions.change,
      changeSubject(definition.setting, amount, follows),
    );
    if (!spent.ok) return spent;
    const version: LimitVersion<S> = {
      id: deps.ids.next<'LimitVersion'>(),
      setting: definition.setting,
      amount,
      amountBefore: inForce,
      supersedesId: follows,
      reason,
      requestedAt: now,
      requestedBy: accountId,
      needsApproval,
      approvedAt: null,
      approvedBy: null,
      startsAt: needsApproval ? null : startOf(now, risky),
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
    };
    await deps.repository.insert(market, version);
    await record(deps, context, { kind: 'requested', version, inForce, stepUp: spent.value });
    return ok(version);
  });
}

const record = <S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
  decision: LimitDecision<S>,
) => deps.record(context, decision);

/** Undefined when the value is no id. */
function idOf(value: unknown): Id<'LimitVersion'> | undefined {
  const parsed = typeof value === 'string' ? parseId<'LimitVersion'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : undefined;
}

/** The stored change an admin names, with its limit and the amount in force. */
async function named<S extends string>(
  deps: LimitDependencies<S>,
  market: MarketContext,
  id: Id<'LimitVersion'>,
  { versions, now }: Writing<S>,
) {
  const version = await deps.repository.find(market, id);
  const definition = deps.definitions.find(({ setting }) => setting === version?.setting);
  const file = definition === undefined ? null : deps.fileAmount(market, definition.setting);
  if (version === null || definition === undefined || file === null) return null;
  return { version, definition, inForce: amountInForce(definition, versions, file, now) };
}

/** A second admin approves a change that waits for one; its 72 hours start now. */
export async function approveLimit<S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
  input: { readonly id: unknown },
): Promise<Result<LimitVersion<S>, LimitFailure>> {
  const { market } = context;
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const id = idOf(input.id);
  const { approve } = deps.stepUpActions;
  if (id === undefined || approve === undefined) return err({ code: 'limit.not-found' });
  const settled = await settledOf(deps, context);

  return writeLimits(deps, context, async (writing) => {
    const { now } = writing;
    const found = await named(deps, market, id, writing);
    if (found === null) return err({ code: 'limit.not-found' });
    const { version, definition, inForce } = found;
    if (version.startsAt !== null || version.cancelledAt !== null) {
      return err({ code: 'conflict.stale' });
    }
    const blocked = secondAdminIssue(settled, accountId, version.requestedBy);
    if (blocked !== null) return err({ code: blocked });
    // The hard limits or the Market file may have changed since the request.
    const issue = amountIssue(deps, market, definition, version.amount, writing);
    if (issue !== null) return err(invalid('amount', issue));
    const spent = await spendCode(deps, context, approve, version.id);
    if (!spent.ok) return spent;
    const decision = { approvedAt: now, approvedBy: accountId, startsAt: startOf(now, true) };
    await deps.repository.approve(market, { id: version.id, ...decision });
    const after = { ...version, ...decision };
    await record(deps, context, { kind: 'approved', version: after, inForce, stepUp: spent.value });
    return ok(after);
  });
}

/** An admin cancels a change before its start, or withdraws one that no second admin approved yet. */
export async function cancelLimit<S extends string>(
  deps: LimitDependencies<S>,
  context: CallContext,
  input: { readonly id: unknown; readonly reason: unknown },
): Promise<Result<LimitVersion<S>, LimitFailure>> {
  const { market } = context;
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const id = idOf(input.id);
  if (id === undefined) return err({ code: 'limit.not-found' });
  const reason = parseLimitReason(input.reason);
  if (reason === null) return err(invalid('reason', 'length'));

  return writeLimits(deps, context, async (writing) => {
    const { now } = writing;
    const found = await named(deps, market, id, writing);
    if (found === null) return err({ code: 'limit.not-found' });
    const { version, inForce } = found;
    if (version.cancelledAt !== null) return err({ code: 'conflict.stale' });
    if (!isCancellable(version, now)) return err({ code: 'limit.started' });
    const spent = await spendCode(deps, context, deps.stepUpActions.cancel, version.id);
    if (!spent.ok) return spent;
    const decision = { cancelledAt: now, cancelledBy: accountId, cancelReason: reason };
    await deps.repository.cancel(market, { id: version.id, ...decision });
    const after = { ...version, ...decision };
    await record(deps, context, {
      kind: 'cancelled',
      version: after,
      inForce,
      stepUp: spent.value,
    });
    return ok(after);
  });
}
