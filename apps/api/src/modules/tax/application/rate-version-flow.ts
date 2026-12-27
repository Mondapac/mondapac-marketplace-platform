import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import {
  TAX_RATE_VERSION_CANCEL_STEP_UP,
  TAX_RATE_VERSION_SCHEDULE_STEP_UP,
} from '../contracts/step-up';
import {
  TaxRateVersionCancelled,
  TaxRateVersionCreated,
  TaxRateVersionDiscarded,
  TaxRateVersionScheduled,
  TaxRateVersionUpdated,
} from '../domain/audit';
import {
  hasStarted,
  inForceAt,
  parseReason,
  parseVersionDraft,
  startIssue,
  stateOf,
  tableOf,
  versionSubject,
  type FieldIssue,
  type RateTable,
  type VersionDraft,
  type VersionState,
} from '../domain/rate-version';
import { isActingAsSession } from './acting-as';
import {
  secondAdminIssue,
  type TaxSecondAdminIssue,
  type TaxSecondAdminRule,
} from '../../settings';
import type { RateVersionRecord } from './ports/rate-version.repository';
import type { TaxSettings } from './ports/tax-policy';
import type { TaxDependencies } from './tax-dependencies';

// The rate versions of a Market, for admins (ADR-0073 decision 1). Anybody with the key prepares a
// draft; scheduling one, or cancelling it before its start, takes a reason and a two-step code given
// for that version of that row. Every write first takes the Market's lock row, so what a version
// follows cannot change under it. A placed order is never touched: it keeps the rates it was given.

/** How many versions the page shows, newest first. */
const LIST_LIMIT = 200;
/** Drafts of one Market side by side: more is a mistake, not a plan. */
export const MAX_DRAFTS = 20;

export type RateVersionFailure =
  | { readonly code: 'access.denied' | 'access.unavailable' | 'tax.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  /** The row, or the version it follows, is not what the admin saw. */
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'tax.rate-version-not-found' }
  /** The version is not in the state the change needs. */
  | { readonly code: 'tax.rate-version-state' }
  /** A started version cannot be cancelled: schedule another one. */
  | { readonly code: 'tax.rate-version-started' }
  /** The start of the draft is no longer ahead. */
  | { readonly code: 'tax.rate-version-start-passed' }
  /** Another scheduled version starts at the same moment. */
  | { readonly code: 'tax.rate-version-start-taken' }
  | { readonly code: 'tax.rate-version-too-many-drafts' }
  /** A second admin is required, and this one prepared the draft or does not count yet. */
  | { readonly code: TaxSecondAdminIssue };

export interface DecisionView {
  readonly at: Temporal.Instant;
  /** Null when the admin cannot be named. */
  readonly by: string | null;
  readonly reason: string;
}

export interface RateVersionView {
  readonly id: Id<'TaxStrategy'>;
  readonly version: number;
  readonly name: string;
  readonly state: VersionState;
  /** Null: a draft that starts when it is scheduled, or a start nobody recorded (`takenOver`). */
  readonly startsAt: Temporal.Instant | null;
  readonly startsNow: boolean;
  /** Made before versions had a start: in force since an unknown date, or never used again. */
  readonly takenOver: boolean;
  /** What it charges in every tax category of the Market; null when the stored rates are damaged. */
  readonly rates: RateTable | null;
  /**
   * Of a draft or a version that is or was scheduled: the version in force up to its start (a null
   * id: the built-in rates). Null for one that never starts.
   */
  readonly follows: { readonly versionId: Id<'TaxStrategy'> | null } | null;
  /** What the two-step code of a change to this version is given for. */
  readonly subject: string;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: string | null;
  /** Of a draft: what stops the admin who reads it from scheduling it; null: nothing. */
  readonly blockedBy: TaxSecondAdminIssue | null;
  readonly scheduled: DecisionView | null;
  readonly cancelled: DecisionView | null;
}

export interface RateVersionListView {
  readonly now: Temporal.Instant;
  readonly timeZone: string;
  readonly currency: string;
  readonly pricesIncludeTax: boolean;
  /** The Market's usual commission, only to fill in "Try an amount"; null when it has none. */
  readonly usualCommissionBps: number | null;
  readonly categories: TaxSettings['categories'];
  readonly builtIn: RateTable;
  /** Null: the built-in rates are in force. */
  readonly inForceId: Id<'TaxStrategy'> | null;
  readonly versions: readonly RateVersionView[];
}

const logger = new Logger('TaxRateVersions');

const invalid = (path: string, code: string): RateVersionFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

/** An admin in a session of their own; nobody changes tax while signed in as a seller. */
export function adminOf({ actor }: CallContext) {
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') return null;
  return isActingAsSession(actor) ? null : actor;
}

function idOf(value: unknown): Id<'TaxStrategy'> | null {
  const parsed = typeof value === 'string' ? parseId<'TaxStrategy'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/** The version in force up to the start of `version`, among the scheduled ones. */
export function followedBy(
  version: Pick<RateVersionRecord, 'id' | 'startsAt' | 'startsNow'>,
  scheduled: readonly RateVersionRecord[],
  now: Temporal.Instant,
): RateVersionRecord | null {
  const start = version.startsAt ?? (version.startsNow ? now : null);
  // Taken over from the release before: nothing is known of what came earlier.
  if (start === null) return null;
  const before = scheduled.filter(
    ({ id, startsAt }) =>
      id !== version.id && (startsAt === null || Temporal.Instant.compare(startsAt, start) < 0),
  );
  return inForceAt(before, start);
}

function viewOf(
  record: RateVersionRecord,
  settings: TaxSettings,
  scheduled: readonly RateVersionRecord[],
  now: Temporal.Instant,
  names: ReadonlyMap<string, string>,
  blockedBy: (record: RateVersionRecord) => TaxSecondAdminIssue | null,
): RateVersionView {
  const nameOf = (id: Id<'Account'> | null) => (id === null ? null : (names.get(id) ?? null));
  const takenOver = record.unnamedCategoryRateBps !== null;
  const starts = record.status === 'draft' || record.status === 'scheduled';
  const { scheduledAt, scheduleReason, cancelledAt, cancelReason } = record;
  return {
    id: record.id,
    version: record.version,
    name: record.name,
    state: stateOf(record, inForceAt(scheduled, now)?.id ?? null, now),
    startsAt: record.startsAt,
    startsNow: record.startsNow,
    takenOver,
    rates: tableOf(record, settings.builtIn),
    follows:
      starts && !takenOver ? { versionId: followedBy(record, scheduled, now)?.id ?? null } : null,
    subject: versionSubject(record),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    updatedBy: nameOf(record.updatedBy),
    blockedBy: blockedBy(record),
    scheduled:
      scheduledAt === null || scheduleReason === null
        ? null
        : { at: scheduledAt, by: nameOf(record.scheduledBy), reason: scheduleReason },
    cancelled:
      cancelledAt === null || cancelReason === null
        ? null
        : { at: cancelledAt, by: nameOf(record.cancelledBy), reason: cancelReason },
  };
}

/** An admin reads the built-in rates and every version, with the one in force. */
export async function listRateVersions(
  deps: TaxDependencies,
  context: CallContext,
): Promise<Result<RateVersionListView, RateVersionFailure>> {
  const { market } = context;
  const reader = adminOf(context);
  if (reader === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  const now = deps.clock.now();
  const rule = await deps.secondAdmin.rule(context);
  const usualCommissionBps = await deps.usualCommission.rateBps(context);
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        records: await deps.versions.list(market, LIST_LIMIT),
        scheduled: await deps.versions.scheduled(market),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { records, scheduled } = read.value;
  const people = records.flatMap((record) =>
    [record.updatedBy, record.scheduledBy, record.cancelledBy].filter((id) => id !== null),
  );
  const names = await deps.adminNames.namesOf(context, people);
  const blockedBy = (record: RateVersionRecord) =>
    record.status === 'draft' ? preparedBySecond(rule, reader.accountId, record) : null;
  return ok({
    now,
    timeZone: settings.timeZone,
    currency: settings.currency,
    pricesIncludeTax: settings.pricesIncludeTax,
    usualCommissionBps,
    categories: settings.categories,
    builtIn: settings.builtIn,
    inForceId: inForceAt(scheduled, now)?.id ?? null,
    versions: records.map((record) => viewOf(record, settings, scheduled, now, names, blockedBy)),
  });
}

const auditRates = (rates: RateTable) => ({
  categoryRatesBps: Object.keys(rates.categoryRatesBps)
    .sort()
    .map((code) => rates.categoryRatesBps[code]!),
  deliveryRateBps: rates.deliveryRateBps,
  commissionRateBps: rates.commissionRateBps,
  defaultRateBps: rates.defaultRateBps,
});

const auditDraft = ({ rates, start }: Omit<VersionDraft, 'name'>, version: number) => ({
  ...auditRates(rates),
  version,
  startsAt: start.now ? null : start.at,
});

/** The draft a stored row holds; null when its rates are damaged. */
function draftOf(record: RateVersionRecord): Omit<VersionDraft, 'name'> | null {
  if (record.rates === null) return null;
  if (record.startsNow) return { rates: record.rates, start: { now: true } };
  return record.startsAt === null
    ? null
    : { rates: record.rates, start: { now: false, at: record.startsAt } };
}

/** What one write knows: who, when, the Market's rates and an open unit that holds the lock. */
interface Writing {
  readonly accountId: Id<'Account'>;
  readonly settings: TaxSettings;
  readonly now: Temporal.Instant;
}

export interface VersionChanged {
  readonly id: Id<'TaxStrategy'>;
  readonly version: number;
}

/**
 * The guard trigger or the unique start said no. Both are checked here first, so either answers only
 * when the clock of the node and the clock of the database differ: the admin looks again.
 */
const refusedByDatabase = (error: unknown): boolean =>
  ['23001', '23505'].includes(reduceDatabaseError(error)?.sqlState ?? '');

/** The shared frame of every write: the admin, the settings, the unit, the lock and the refusals. */
async function writeVersions(
  deps: TaxDependencies,
  context: CallContext,
  change: (writing: Writing) => Promise<Result<VersionChanged, RateVersionFailure>>,
): Promise<Result<VersionChanged, RateVersionFailure>> {
  const { market } = context;
  const actor = adminOf(context);
  if (actor === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  try {
    return await deps.unitOfWork.run<VersionChanged, RateVersionFailure>(market, async () => {
      await deps.versions.lock(market, deps.clock.now());
      // Read again: the lock may have been waited for, and a start "now" must follow the one before.
      return change({ accountId: actor.accountId, settings, now: deps.clock.now() });
    });
  } catch (error) {
    if (error instanceof StaleAggregateError || refusedByDatabase(error)) {
      return err({ code: 'conflict.stale' });
    }
    logger.error({
      msg: 'tax.rate-version-write-failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}

/** The stored version an admin names, at the row version the admin saw. */
async function seenVersion(
  deps: TaxDependencies,
  context: CallContext,
  input: { readonly versionId: unknown; readonly version: unknown },
): Promise<Result<RateVersionRecord, RateVersionFailure>> {
  const id = idOf(input.versionId);
  if (id === null) return err(invalid('versionId', 'format'));
  const { version } = input;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    return err(invalid('version', 'range'));
  }
  const record = await deps.versions.find(context.market, id);
  if (record === null) return err({ code: 'tax.rate-version-not-found' });
  return record.version === version ? ok(record) : err({ code: 'conflict.stale' });
}

/** Spends the two-step code given for this version of the row, in the open unit. */
async function spendCode(
  deps: TaxDependencies,
  context: CallContext,
  actionKey: string,
  record: RateVersionRecord,
): Promise<Result<ConsumedStepUp, RateVersionFailure>> {
  const spent = await deps.stepUp.consume(context, actionKey, versionSubject(record));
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

/** The last admin who changed a draft proposed it: another one approves while that is required. */
const preparedBySecond = (
  rule: TaxSecondAdminRule,
  approver: Id<'Account'>,
  { updatedBy }: Pick<RateVersionRecord, 'updatedBy'>,
): TaxSecondAdminIssue | null => secondAdminIssue(rule, approver, updatedBy);

const approved = (
  spent: ConsumedStepUp,
  decision: 'single-admin' | 'second-admin' = 'single-admin',
) => ({
  decision,
  reasonGiven: true,
  stepUpSessionId: spent.sessionId,
  stepUpVerifiedAt: spent.verifiedAt,
});

export interface DraftInput {
  readonly body: unknown;
}
export interface VersionInput {
  readonly versionId: unknown;
  readonly version: unknown;
}
export interface DecisionInput extends VersionInput {
  readonly reason: unknown;
}

/** An admin prepares a version: a draft that charges nothing until it is scheduled. */
export function createRateVersion(
  deps: TaxDependencies,
  context: CallContext,
  { body }: DraftInput,
): Promise<Result<VersionChanged, RateVersionFailure>> {
  const { market } = context;
  return writeVersions(deps, context, async ({ accountId, settings, now }) => {
    const draft = parseVersionDraft(body, settings, now);
    if (!draft.ok) return err({ code: 'validation.failed', fields: draft.error });
    if ((await deps.versions.countDrafts(market)) >= MAX_DRAFTS) {
      return err({ code: 'tax.rate-version-too-many-drafts' });
    }
    const id = deps.ids.next<'TaxStrategy'>();
    await deps.versions.insertDraft(market, { ...draft.value, id, at: now, by: accountId });
    await deps.audit.record(
      context,
      TaxRateVersionCreated.entry(id, { after: auditDraft(draft.value, 1) }),
    );
    return ok({ id, version: 1 });
  });
}

/** An admin changes a draft. */
export function updateRateVersion(
  deps: TaxDependencies,
  context: CallContext,
  input: DraftInput & VersionInput,
): Promise<Result<VersionChanged, RateVersionFailure>> {
  const { market } = context;
  return writeVersions(deps, context, async ({ accountId, settings, now }) => {
    const seen = await seenVersion(deps, context, input);
    if (!seen.ok) return seen;
    const { id, status, version } = seen.value;
    if (status !== 'draft') return err({ code: 'tax.rate-version-state' });
    const draft = parseVersionDraft(input.body, settings, now);
    if (!draft.ok) return err({ code: 'validation.failed', fields: draft.error });
    const before = draftOf(seen.value);
    if (before === null) return err({ code: 'tax.unavailable' });
    await deps.versions.saveDraft(market, {
      ...draft.value,
      id,
      expectedVersion: version,
      at: now,
      by: accountId,
    });
    await deps.audit.record(
      context,
      TaxRateVersionUpdated.entry(id, {
        before: auditDraft(before, version),
        after: auditDraft(draft.value, version + 1),
      }),
    );
    return ok({ id, version: version + 1 });
  });
}

/** An admin discards a draft. */
export function discardRateVersion(
  deps: TaxDependencies,
  context: CallContext,
  input: VersionInput,
): Promise<Result<VersionChanged, RateVersionFailure>> {
  return writeVersions(deps, context, async () => {
    const seen = await seenVersion(deps, context, input);
    if (!seen.ok) return seen;
    const { id, status, version } = seen.value;
    if (status !== 'draft') return err({ code: 'tax.rate-version-state' });
    const before = draftOf(seen.value);
    if (before === null) return err({ code: 'tax.unavailable' });
    await deps.versions.removeDraft(context.market, { id, expectedVersion: version });
    await deps.audit.record(
      context,
      TaxRateVersionDiscarded.entry(id, { before: auditDraft(before, version) }),
    );
    return ok({ id, version });
  });
}

/**
 * An admin schedules a draft. `followsId` is the version the admin compared it with (null: the built-in
 * rates): when another one was scheduled or started since, the admin looks again. While a second admin is
 * required, the one who prepared the draft cannot (decision 10.2). Cancelling before a start stays with
 * one admin.
 */
export async function scheduleRateVersion(
  deps: TaxDependencies,
  context: CallContext,
  input: DecisionInput & { readonly followsId: unknown },
): Promise<Result<VersionChanged, RateVersionFailure>> {
  const { market } = context;
  // settings' and identity's own reads, before the unit (units do not nest).
  const rule = await deps.secondAdmin.rule(context);
  return writeVersions(deps, context, async ({ accountId, settings, now }) => {
    const reason = parseReason(input.reason);
    if (reason === null) return err(invalid('reason', 'length'));
    const followsId = input.followsId === null ? null : idOf(input.followsId);
    if (followsId === null && input.followsId !== null) return err(invalid('followsId', 'format'));
    const seen = await seenVersion(deps, context, input);
    if (!seen.ok) return seen;
    const record = seen.value;
    const { id, version, startsNow } = record;
    if (record.status !== 'draft') return err({ code: 'tax.rate-version-state' });
    const issue = preparedBySecond(rule, accountId, record);
    if (issue !== null) return err({ code: issue });
    // A draft names every category of the Market; one added since the draft was made is a new decision.
    if (settings.categoryCodes.some((code) => record.rates?.categoryRatesBps[code] === undefined)) {
      return err(invalid('categoryRatesBps', 'missing-category'));
    }
    const rates = tableOf(record, settings.builtIn);
    const startsAt = startsNow ? now : record.startsAt;
    if (rates === null || startsAt === null) return err({ code: 'tax.unavailable' });
    if (!startsNow && startIssue(startsAt, now) !== null) {
      return err({ code: 'tax.rate-version-start-passed' });
    }
    const scheduled = await deps.versions.scheduled(market);
    const taken = scheduled.some(
      (other) =>
        other.startsAt !== null && Temporal.Instant.compare(other.startsAt, startsAt) === 0,
    );
    if (taken) return err({ code: 'tax.rate-version-start-taken' });
    const follows = followedBy(record, scheduled, now);
    if ((follows?.id ?? null) !== followsId) return err({ code: 'conflict.stale' });
    const before = follows === null ? settings.builtIn : tableOf(follows, settings.builtIn);
    if (before === null) return err({ code: 'tax.unavailable' });

    await deps.versions.schedule(market, {
      id,
      expectedVersion: version,
      at: now,
      by: accountId,
      startsAt,
      reason,
    });
    const spent = await spendCode(deps, context, TAX_RATE_VERSION_SCHEDULE_STEP_UP, record);
    if (!spent.ok) return spent;
    await deps.audit.record(
      context,
      TaxRateVersionScheduled.entry(id, {
        before: {
          ...auditRates(before),
          followedVersionId: follows?.id ?? null,
        },
        after: {
          ...auditRates(rates),
          version: version + 1,
          startsAt,
          startsNow,
          ...approved(
            spent.value,
            record.updatedBy === accountId ? 'single-admin' : 'second-admin',
          ),
        },
      }),
    );
    return ok({ id, version: version + 1 });
  });
}

/** An admin cancels a scheduled version before its start; the one before it stays in force. */
export function cancelRateVersion(
  deps: TaxDependencies,
  context: CallContext,
  input: DecisionInput,
): Promise<Result<VersionChanged, RateVersionFailure>> {
  const { market } = context;
  return writeVersions(deps, context, async ({ accountId, settings, now }) => {
    const reason = parseReason(input.reason);
    if (reason === null) return err(invalid('reason', 'length'));
    const seen = await seenVersion(deps, context, input);
    if (!seen.ok) return seen;
    const record = seen.value;
    const { id, version, startsAt } = record;
    if (record.status !== 'scheduled') return err({ code: 'tax.rate-version-state' });
    if (startsAt === null || hasStarted(startsAt, now)) {
      return err({ code: 'tax.rate-version-started' });
    }
    const follows = followedBy(record, await deps.versions.scheduled(market), now);
    const rates = tableOf(record, settings.builtIn);
    const after = follows === null ? settings.builtIn : tableOf(follows, settings.builtIn);
    if (rates === null || after === null) return err({ code: 'tax.unavailable' });

    await deps.versions.cancel(market, {
      id,
      expectedVersion: version,
      at: now,
      by: accountId,
      reason,
    });
    const spent = await spendCode(deps, context, TAX_RATE_VERSION_CANCEL_STEP_UP, record);
    if (!spent.ok) return spent;
    await deps.audit.record(
      context,
      TaxRateVersionCancelled.entry(id, {
        before: { ...auditRates(rates), startsAt },
        after: {
          ...auditRates(after),
          version: version + 1,
          followedVersionId: follows?.id ?? null,
          ...approved(spent.value),
        },
      }),
    );
    return ok({ id, version: version + 1 });
  });
}
