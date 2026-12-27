import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import { secondAdminIssue, type TaxSecondAdminIssue } from '../../settings';
import type { OwnRegistrationSince, OwnTaxStatus } from '../contracts/own-tax-status.contract';
import {
  TAX_OWN_REGISTRATION_RECORD_STEP_UP,
  TAX_OWN_REGISTRATION_WITHDRAW_STEP_UP,
} from '../contracts/step-up';
import type { OwnRegistration } from '../contracts/tax.facade';
import {
  TaxOwnRegistrationCreated,
  TaxOwnRegistrationDiscarded,
  TaxOwnRegistrationRecorded,
  TaxOwnRegistrationWithdrawn,
} from '../domain/audit';
import {
  changedSpans,
  ownPeriodAt,
  ownStatusOf,
  parseOwnRegistration,
  withPeriod,
  type OwnPeriod,
  type OwnRegistrationStatus,
  type TimeSpan,
} from '../domain/own-registration';
import { parseReason, versionSubject, type FieldIssue } from '../domain/rate-version';
import { approved, spendCode, type AnswerStep, type CodeRefusal } from './adviser-answer-flow';
import type { OwnRegistrationRecord } from './ports/own-registrations';
import { adminOf } from './rate-version-flow';
import type { TaxDependencies } from './tax-dependencies';

// Mondapac's own registration (ADR-0073 decision 6), for admins and for the readers of the status. A
// period is prepared, which changes nothing; recording it takes a reason and a two-step code given for
// that row. Every write first takes the Market's lock row, and nothing is recorded or withdrawn beside a
// prepared period of another change, so a period is recorded exactly as the admin saw it. A placed order
// is never touched: it keeps the status it was given.

/** How many ended periods the page shows, newest first. */
const ENDED_LIMIT = 200;

export type OwnRegistrationFailure =
  | CodeRefusal
  | { readonly code: 'tax.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** The row, or the periods beside it, are not what the admin saw. */
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'tax.own-registration-not-found' }
  /** The period is not in the state the change needs, or another one follows it. */
  | { readonly code: 'tax.own-registration-state' }
  /** A period is prepared already: record or discard it first. */
  | { readonly code: 'tax.own-registration-prepared' }
  /** A second admin is required, and this change has none. */
  | { readonly code: TaxSecondAdminIssue };

export interface OwnRegistrationView {
  readonly id: Id<'TaxOwnRegistration'>;
  readonly version: number;
  readonly status: OwnRegistrationStatus;
  readonly registered: boolean;
  /** The first day, in the Market's zone. */
  readonly startsOn: Temporal.PlainDate;
  /** The recorded period it corrects; null: a new one. */
  readonly replacesId: Id<'TaxOwnRegistration'> | null;
  /**
   * How many paid orders the next decision about it touches, counted now: recording a prepared period,
   * or withdrawing the last recorded one. Null: no such decision, or the orders could not be counted.
   */
  readonly ordersAffected: number | null;
  /** What the two-step code of a change to this period is given for. */
  readonly subject: string;
  /**
   * What stops the admin who reads it from recording it (a prepared period) or from withdrawing it (a
   * recorded one); null: nothing.
   */
  readonly blockedBy: TaxSecondAdminIssue | null;
  readonly prepared: AnswerStep;
  readonly recorded: AnswerStep | null;
  /** Replaced (no reason of its own) or withdrawn. */
  readonly ended: AnswerStep | null;
}

export interface OwnRegistrationsView {
  readonly today: Temporal.PlainDate;
  readonly timeZone: string;
  /** The status now, and the period that says so. */
  readonly status: OwnTaxStatus;
  readonly inForceId: Id<'TaxOwnRegistration'> | null;
  readonly draft: OwnRegistrationView | null;
  /** The recorded periods, the latest start first. */
  readonly periods: readonly OwnRegistrationView[];
  /** The replaced and withdrawn ones, newest first. */
  readonly history: readonly OwnRegistrationView[];
}

export interface OwnRegistrationChanged {
  readonly id: Id<'TaxOwnRegistration'>;
  readonly version: number;
}

const logger = new Logger('TaxOwnRegistration');

const invalid = (path: string, code: string): OwnRegistrationFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

/** Logs the kind of a fault, never its message, and answers `code`. */
function fault<C extends string>(
  { market, correlationId }: CallContext,
  msg: string,
  error: unknown,
  code: C,
) {
  logger.error({
    msg: `tax.own-registration-${msg}`,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: market.marketId,
    correlationId,
  });
  return err({ code } as const);
}

/**
 * Mondapac's own registration at an instant, in a read-only unit of its own. A failed read is
 * `tax.unavailable` and never "unknown", which would be frozen on an order.
 */
export async function ownRegistrationAt(
  deps: Pick<TaxDependencies, 'unitOfWork' | 'ownRegistrations'>,
  context: CallContext,
  instant: Temporal.Instant,
): Promise<Result<OwnRegistration, { readonly code: 'tax.unavailable' }>> {
  const { market } = context;
  try {
    return await deps.unitOfWork.run<OwnRegistration, never>(
      market,
      async () => {
        const period = await deps.ownRegistrations.inForceAt(market, instant);
        return ok(
          period === null
            ? { registered: null, periodId: null }
            : { registered: period.registered, periodId: period.id },
        );
      },
      { readOnly: true },
    );
  } catch (error) {
    return fault(context, 'unreadable', error, 'tax.unavailable');
  }
}

/** Mondapac's status now, for the system. */
export async function readOwnTaxStatus(
  deps: TaxDependencies,
  context: CallContext,
): Promise<Result<OwnTaxStatus, { readonly code: 'tax.unavailable' }>> {
  const read = await ownRegistrationAt(deps, context, deps.clock.now());
  if (!read.ok) return read;
  const { registered } = read.value;
  return ok(ownStatusOf(registered === null ? null : { registered }));
}

/** The recorded periods, oldest first; a failed read is never "none". */
export async function readOwnRegistrations(
  deps: Pick<TaxDependencies, 'unitOfWork' | 'ownRegistrations'>,
  context: CallContext,
): Promise<Result<readonly OwnRegistrationSince[], { readonly code: 'tax.unavailable' }>> {
  const { market } = context;
  try {
    return await deps.unitOfWork.run<readonly OwnRegistrationSince[], never>(
      market,
      async () =>
        ok(
          recordedOf(await deps.ownRegistrations.current(market))
            .map(({ registered, startsOn }) => ({ registered, startsOn: startsOn.toString() }))
            .sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1)),
        ),
      { readOnly: true },
    );
  } catch (error) {
    return fault(context, 'unreadable', error, 'tax.unavailable');
  }
}

/**
 * How many paid orders were placed in the time a change touches (decision 2.7); null when that cannot
 * be said. `ordering` counts in a unit of its own, so this never runs inside one.
 */
async function ordersIn(
  deps: TaxDependencies,
  context: CallContext,
  spans: readonly TimeSpan[],
): Promise<number | null> {
  if (spans.length === 0) return 0;
  try {
    return await deps.placedOrders.countIn(context, spans);
  } catch (error) {
    fault(context, 'orders-uncounted', error, 'tax.unavailable');
    return null;
  }
}

/** The recorded periods after a decision: a draft recorded, or the last period withdrawn. */
function decided(
  current: readonly OwnRegistrationRecord[],
  record: OwnRegistrationRecord,
): readonly OwnPeriod[] | null {
  const recorded = recordedOf(current);
  if (record.status !== 'draft') return recorded.filter(({ id }) => id !== record.id);
  const chain = withPeriod(recorded, record);
  return chain.ok ? chain.value : null;
}

/** The time a decision about the period changes, as of now. */
const spansOf = (
  current: readonly OwnRegistrationRecord[],
  record: OwnRegistrationRecord,
  now: Temporal.Instant,
): readonly TimeSpan[] => {
  const after = decided(current, record);
  return after === null ? [] : changedSpans(recordedOf(current), after, now);
};

/** The recorded periods a count was made beside: a period never changes, so its id is enough. */
const chainOf = (current: readonly OwnRegistrationRecord[]): string =>
  JSON.stringify(recordedOf(current).map(({ id }) => id));

/**
 * The orders the decision an admin is about to confirm touches, counted before its unit; `chain` lets
 * the unit see that another admin changed the periods meanwhile.
 */
async function ordersOfDecision(
  deps: TaxDependencies,
  context: CallContext,
  periodId: unknown,
): Promise<{ readonly count: number; readonly chain: string } | null> {
  let current: readonly OwnRegistrationRecord[];
  try {
    const read = await deps.unitOfWork.run<readonly OwnRegistrationRecord[], never>(
      context.market,
      async () => ok(await deps.ownRegistrations.current(context.market)),
      { readOnly: true },
    );
    if (!read.ok) return null;
    current = read.value;
  } catch (error) {
    fault(context, 'unreadable', error, 'tax.unavailable');
    return null;
  }
  const record = current.find(({ id }) => id === periodId);
  // Nothing to count: the unit says what is wrong with the period.
  const count =
    record === undefined
      ? 0
      : await ordersIn(deps, context, spansOf(current, record, deps.clock.now()));
  return count === null ? null : { count, chain: chainOf(current) };
}

/** An admin reads Mondapac's status with every period. */
export async function listOwnRegistrations(
  deps: TaxDependencies,
  context: CallContext,
): Promise<Result<OwnRegistrationsView, OwnRegistrationFailure>> {
  const { market } = context;
  const reader = adminOf(context);
  if (reader === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  const rule = await deps.secondAdmin.rule(context);
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        current: await deps.ownRegistrations.current(market),
        ended: await deps.ownRegistrations.ended(market, ENDED_LIMIT),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { current, ended } = read.value;
  const people = [...current, ...ended].flatMap(({ createdBy, recordedBy, endedBy }) =>
    [createdBy, recordedBy, endedBy].filter((id) => id !== null),
  );
  const names = await deps.adminNames.namesOf(context, people);
  const step = (
    at: Temporal.Instant | null,
    by: Id<'Account'> | null,
    reason: string | null,
  ): AnswerStep | null =>
    at === null ? null : { at, by: by === null ? null : (names.get(by) ?? null), reason };
  const now = deps.clock.now();
  const periods = recordedOf(current);
  const draft = draftOf(current);
  // The one decision open now: record the draft, or without one withdraw the last period.
  const next = draft ?? periods[0] ?? null;
  const affected =
    next === null ? null : await ordersIn(deps, context, spansOf(current, next, now));
  const viewOf = (record: OwnRegistrationRecord): OwnRegistrationView => ({
    id: record.id,
    version: record.version,
    status: record.status,
    registered: record.registered,
    startsOn: record.startsOn,
    replacesId: record.replacesId,
    ordersAffected: record.id === next?.id ? affected : null,
    subject: versionSubject(record),
    // Withdrawing has no proposal another admin could approve.
    blockedBy: secondAdminIssue(
      rule,
      reader.accountId,
      record.status === 'draft' ? record.createdBy : null,
    ),
    prepared: step(record.createdAt, record.createdBy, null)!,
    recorded: step(record.recordedAt, record.recordedBy, record.recordReason),
    ended: step(record.endedAt, record.endedBy, record.withdrawReason),
  });
  const inForce = ownPeriodAt(periods, now);
  return ok({
    today: now.toZonedDateTimeISO(settings.timeZone).toPlainDate(),
    timeZone: settings.timeZone,
    status: ownStatusOf(inForce),
    inForceId: inForce?.id ?? null,
    draft: draft === null ? null : viewOf(draft),
    periods: periods.map(viewOf),
    history: ended.map(viewOf),
  });
}

const draftOf = (current: readonly OwnRegistrationRecord[]) =>
  current.find(({ status }) => status === 'draft') ?? null;
const recordedOf = (current: readonly OwnRegistrationRecord[]) =>
  current.filter(({ status }) => status === 'recorded');

/** The guard trigger or a unique index said no: another admin was faster than this one's page. */
const refusedByDatabase = (error: unknown): boolean =>
  ['23001', '23503', '23505'].includes(reduceDatabaseError(error)?.sqlState ?? '');

interface Writing {
  readonly accountId: Id<'Account'>;
  readonly now: Temporal.Instant;
  /** The recorded periods and the draft, read under the Market's lock. */
  readonly current: readonly OwnRegistrationRecord[];
}

/** The shared frame of every write: the admin, the unit, the lock and the refusals. */
async function writeOwnRegistration(
  deps: TaxDependencies,
  context: CallContext,
  change: (writing: Writing) => Promise<Result<OwnRegistrationChanged, OwnRegistrationFailure>>,
): Promise<Result<OwnRegistrationChanged, OwnRegistrationFailure>> {
  const { market } = context;
  const actor = adminOf(context);
  if (actor === null) return err({ code: 'access.denied' });
  try {
    return await deps.unitOfWork.run<OwnRegistrationChanged, OwnRegistrationFailure>(
      market,
      async () => {
        await deps.versions.lock(market, deps.clock.now());
        return change({
          accountId: actor.accountId,
          now: deps.clock.now(),
          current: await deps.ownRegistrations.current(market),
        });
      },
    );
  } catch (error) {
    if (error instanceof StaleAggregateError || refusedByDatabase(error)) {
      return err({ code: 'conflict.stale' });
    }
    return fault(context, 'write-failed', error, 'access.unavailable');
  }
}

export interface OwnRegistrationInput {
  readonly periodId: unknown;
  readonly version: unknown;
}
export interface OwnRegistrationDecisionInput extends OwnRegistrationInput {
  readonly reason: unknown;
}

/** The stored period an admin names, at the row version the admin saw. */
async function seenPeriod(
  deps: TaxDependencies,
  market: MarketContext,
  input: OwnRegistrationInput,
  status: OwnRegistrationStatus,
): Promise<Result<OwnRegistrationRecord, OwnRegistrationFailure>> {
  const id =
    typeof input.periodId === 'string' ? parseId<'TaxOwnRegistration'>(input.periodId) : null;
  if (id?.ok !== true) return err(invalid('periodId', 'format'));
  if (typeof input.version !== 'number' || !Number.isSafeInteger(input.version)) {
    return err(invalid('version', 'range'));
  }
  const record = await deps.ownRegistrations.find(market, id.value);
  if (record === null) return err({ code: 'tax.own-registration-not-found' });
  if (record.version !== input.version) return err({ code: 'conflict.stale' });
  return record.status === status ? ok(record) : err({ code: 'tax.own-registration-state' });
}

const auditPeriod = ({
  registered,
  startsAt,
  replacesId,
  ordersAffected,
  version,
}: Pick<
  OwnRegistrationRecord,
  'registered' | 'startsAt' | 'replacesId' | 'ordersAffected' | 'version'
>) => ({ registered, startsAt, replacesId, ordersAffected, version });

const auditStatus = (periods: readonly OwnPeriod[], now: Temporal.Instant) => {
  const inForce = ownPeriodAt(periods, now);
  return { ownStatus: ownStatusOf(inForce), inForcePeriodId: inForce?.id ?? null } as const;
};

/**
 * An admin prepares a period, or the correction of a recorded one. It is checked beside the recorded
 * ones, and the paid orders of the time it changes are counted (decision 2.7): without that number
 * nothing is prepared. The status does not change.
 */
export async function createOwnRegistration(
  deps: TaxDependencies,
  context: CallContext,
  { body }: { readonly body: unknown },
): Promise<Result<OwnRegistrationChanged, OwnRegistrationFailure>> {
  const { market } = context;
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  const now = deps.clock.now();
  const parsed = parseOwnRegistration(body, settings.timeZone, now);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
  const id = deps.ids.next<'TaxOwnRegistration'>();
  const content = { ...parsed.value, id };

  /** The time the period changes, beside the recorded ones of this moment. */
  const touched = (
    current: readonly OwnRegistrationRecord[],
  ): Result<readonly TimeSpan[], OwnRegistrationFailure> => {
    if (draftOf(current) !== null) return err({ code: 'tax.own-registration-prepared' });
    const recorded = recordedOf(current);
    const chain = withPeriod(recorded, content);
    return chain.ok
      ? ok(changedSpans(recorded, chain.value, now))
      : err({ code: 'validation.failed', fields: [chain.error] });
  };
  let ordersAffected: number;
  let counted: string;
  try {
    // `ordering` is asked outside a unit (units do not nest).
    const spans = await deps.unitOfWork.run<readonly TimeSpan[], OwnRegistrationFailure>(
      market,
      async () => touched(await deps.ownRegistrations.current(market)),
      { readOnly: true },
    );
    if (!spans.ok) return spans;
    counted = JSON.stringify(spans.value);
    const count = await ordersIn(deps, context, spans.value);
    if (count === null) return err({ code: 'tax.unavailable' });
    ordersAffected = count;
  } catch (error) {
    return fault(context, 'unreadable', error, 'tax.unavailable');
  }
  return writeOwnRegistration(deps, context, async ({ accountId, current }) => {
    const spans = touched(current);
    if (!spans.ok) return spans;
    if (JSON.stringify(spans.value) !== counted) return err({ code: 'conflict.stale' });
    await deps.ownRegistrations.insertDraft(market, {
      ...content,
      ordersAffected,
      at: now,
      by: accountId,
    });
    await deps.audit.record(
      context,
      TaxOwnRegistrationCreated.entry(id, {
        after: auditPeriod({ ...content, ordersAffected, version: 1 }),
      }),
    );
    return ok({ id, version: 1 });
  });
}

/** An admin discards a prepared period. */
export function discardOwnRegistration(
  deps: TaxDependencies,
  context: CallContext,
  input: OwnRegistrationInput,
): Promise<Result<OwnRegistrationChanged, OwnRegistrationFailure>> {
  return writeOwnRegistration(deps, context, async () => {
    const seen = await seenPeriod(deps, context.market, input, 'draft');
    if (!seen.ok) return seen;
    const { id, version } = seen.value;
    await deps.ownRegistrations.removeDraft(context.market, id);
    await deps.audit.record(
      context,
      TaxOwnRegistrationDiscarded.entry(id, { before: auditPeriod(seen.value) }),
    );
    return ok({ id, version });
  });
}

/**
 * An admin records a prepared period. While a second admin is required, the one who prepared it cannot
 * (decision 10.2). A correction ends the period it replaces, which is kept.
 */
export async function recordOwnRegistration(
  deps: TaxDependencies,
  context: CallContext,
  input: OwnRegistrationDecisionInput,
): Promise<Result<OwnRegistrationChanged, OwnRegistrationFailure>> {
  const { market } = context;
  // settings' and identity's own reads, before the unit (units do not nest).
  const rule = await deps.secondAdmin.rule(context);
  // Counted again: orders were placed since the page was read, or the period was prepared days ago.
  const counted = await ordersOfDecision(deps, context, input.periodId);
  if (counted === null) return err({ code: 'tax.unavailable' });
  return writeOwnRegistration(deps, context, async ({ accountId, now, current }) => {
    const reason = parseReason(input.reason);
    if (reason === null) return err(invalid('reason', 'length'));
    const seen = await seenPeriod(deps, market, input, 'draft');
    if (!seen.ok) return seen;
    if (chainOf(current) !== counted.chain) return err({ code: 'conflict.stale' });
    const record = seen.value;
    const issue = secondAdminIssue(rule, accountId, record.createdBy);
    if (issue !== null) return err({ code: issue });
    const before = recordedOf(current);
    // Nothing is recorded or withdrawn beside a draft, so this only fails on a fault.
    const after = withPeriod(before, record);
    if (!after.ok) return err({ code: 'conflict.stale' });
    const replaced = before.find(({ id }) => id === record.replacesId) ?? null;

    const by = { at: now, by: accountId };
    if (replaced !== null) {
      await deps.ownRegistrations.end(market, { id: replaced.id, ...by, reason: null });
    }
    await deps.ownRegistrations.record(market, { id: record.id, ...by, reason });
    const spent = await spendCode(deps, context, TAX_OWN_REGISTRATION_RECORD_STEP_UP, record);
    if (!spent.ok) return spent;
    const version = record.version + 1;
    await deps.audit.record(
      context,
      TaxOwnRegistrationRecorded.entry(record.id, {
        before: {
          ...auditStatus(before, now),
          replacedRegistered: replaced?.registered ?? null,
          replacedStartsAt: replaced?.startsAt ?? null,
        },
        after: {
          ...auditPeriod({ ...record, ordersAffected: counted.count, version }),
          ...auditStatus(after.value, now),
          ...approved(
            spent.value,
            record.createdBy === accountId ? 'single-admin' : 'second-admin',
          ),
        },
      }),
    );
    return ok({ id: record.id, version });
  });
}

/**
 * An admin withdraws the last recorded period, started or not: the one before it holds again, and
 * without one the status is unknown. It has no proposal step, so it is refused while a second admin is
 * required (decision 10.2).
 */
export async function withdrawOwnRegistration(
  deps: TaxDependencies,
  context: CallContext,
  input: OwnRegistrationDecisionInput,
): Promise<Result<OwnRegistrationChanged, OwnRegistrationFailure>> {
  const { market } = context;
  const rule = await deps.secondAdmin.rule(context);
  // Counted again: orders were placed since the page was read, or the period was prepared days ago.
  const counted = await ordersOfDecision(deps, context, input.periodId);
  if (counted === null) return err({ code: 'tax.unavailable' });
  return writeOwnRegistration(deps, context, async ({ accountId, now, current }) => {
    const reason = parseReason(input.reason);
    if (reason === null) return err(invalid('reason', 'length'));
    const seen = await seenPeriod(deps, market, input, 'recorded');
    if (!seen.ok) return seen;
    if (chainOf(current) !== counted.chain) return err({ code: 'conflict.stale' });
    const record = seen.value;
    const issue = secondAdminIssue(rule, accountId, null);
    if (issue !== null) return err({ code: issue });
    if (draftOf(current) !== null) return err({ code: 'tax.own-registration-prepared' });
    const before = recordedOf(current);
    const after = before.filter(({ id }) => id !== record.id);
    const last = after.every(
      ({ startsAt }) => Temporal.Instant.compare(startsAt, record.startsAt) < 0,
    );
    if (!last) return err({ code: 'tax.own-registration-state' });

    await deps.ownRegistrations.end(market, { id: record.id, at: now, by: accountId, reason });
    const spent = await spendCode(deps, context, TAX_OWN_REGISTRATION_WITHDRAW_STEP_UP, record);
    if (!spent.ok) return spent;
    const version = record.version + 1;
    await deps.audit.record(
      context,
      TaxOwnRegistrationWithdrawn.entry(record.id, {
        before: { ...auditPeriod(record), ...auditStatus(before, now) },
        after: {
          version,
          ordersAffected: counted.count,
          ...auditStatus(after, now),
          ...approved(spent.value, 'single-admin'),
        },
      }),
    );
    return ok({ id: record.id, version });
  });
}
