import { err, minorUnitExponent, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import { LOYALTY_PROGRAM_STEP_UP } from '../contracts/step-up';
import {
  ProgramChangeCancelled,
  ProgramPublished,
  ProgramRenamed,
  RedemptionSwitched,
} from '../domain/audit';
import {
  activitiesJson,
  activityLossesOf,
  monthOf,
  waysOn,
  type ActivityLoss,
} from '../domain/activities';
import { costOf, highestReturnBps, type ProgramCost } from '../domain/program-cost';
import {
  earliestStart,
  earliestWorseStart,
  readProgramDraft,
  readProgramName,
  readStart,
  type PlanColumn,
  type ProgramDraft,
} from '../domain/program-draft';
import { lossesOf, type ProgramLoss } from '../domain/program-losses';
import { rateRowsJson, type ProgramVersion, type RateRow } from '../domain/program-terms';
import { rewardJson, type FieldIssue } from '../domain/rewards';
import { adminOf } from './caller';
import type { ProgramSettings } from './ports/loyalty-policy';
import type { ProgramName } from './ports/program.repository';
import type { RedemptionSwitch } from './ports/redemption.repository';
import type { ProgramDependencies, ProgramFailure } from './program-dependencies';

// The points program as an admin sets it (marketing plan PR 6.2): rates, rewards and the life of
// points are published together, as versions that never change. One that takes something away from
// buyers starts the days of the law and tax rule `points-notice` or more after it is published (R20),
// so that they are told first; a later change of the rule leaves its start as it was told. At most
// one version waits to start: every change is compared with what buyers have today.

const VERSIONS_PAGE = 20;
/** The audited program: a Market has one. */
const TARGET = 'points-program';

export const invalid = (fields: readonly FieldIssue[]) =>
  err({ code: 'validation.failed', fields: fields.slice(0, 50) } as const);

interface Opened {
  readonly accountId: Id<'Account'>;
  readonly settings: ProgramSettings;
  readonly plans: readonly PlanColumn[];
  readonly noticeDays: number;
}

/** Outside the unit: memberships, settings and the limits in force answer in their own. */
async function opened(
  deps: ProgramDependencies,
  context: CallContext,
): Promise<Result<Opened, ProgramFailure>> {
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const settings = await deps.policy.inForce(context.market);
  const plans = settings === null ? null : await deps.peers.plans(context);
  const noticeDays = plans === null ? null : await deps.notice.days(context);
  if (settings === null || plans === null || noticeDays === null) {
    return err({ code: 'loyalty.unavailable' });
  }
  return ok({ accountId, settings, plans, noticeDays });
}

/** The number the admin's page was filled from; 0 before the first. */
function expectedOf(raw: unknown): Result<number, ProgramFailure> {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0
    ? ok(raw)
    : invalid([{ path: 'expectedVersion', code: 'value' }]);
}

/** Spends a fresh two-step code in the open unit, right before the change it allows. */
export async function spendProof(
  deps: Pick<ProgramDependencies, 'stepUp'>,
  context: CallContext,
  action: string = LOYALTY_PROGRAM_STEP_UP,
): Promise<Result<ConsumedStepUp, ProgramFailure>> {
  const spent = await deps.stepUp.consume(context, action);
  if (spent.ok) return ok(spent.value);
  const { error } = spent;
  if (
    error.code === 'second-factor.required' ||
    error.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: error.code, actionKey: error.actionKey });
  }
  return err({
    code: error.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied',
  });
}

/** The proof as the audit row of the change names it. */
export const proofOf = ({ sessionId, verifiedAt }: ConsumedStepUp) => ({
  stepUpSessionId: sessionId,
  stepUpVerifiedAt: verifiedAt,
});

export interface ProgramView {
  readonly current: ProgramVersion | null;
  /** The change that waits to start, with what it takes away from buyers. */
  readonly scheduled: {
    readonly version: ProgramVersion;
    readonly losses: readonly ProgramLoss[];
  } | null;
  /** What `expectedVersion` of the next publication has to be. */
  readonly lastVersion: number;
  readonly name: ProgramName | null;
  /** Whether buyers can turn points into rewards, by the admins' own switch. */
  readonly redemption: RedemptionSwitch;
  readonly plans: readonly PlanColumn[];
  readonly settings: ProgramSettings;
  /** Whether the tax answer on rewards is in; nothing is earned without it. */
  readonly taxConfirmed: boolean;
  /** The points of activities and missions the Market gave this month so far. */
  readonly activitiesGiven: number;
  /** The first day a change that takes something away may start, published now. */
  readonly earliestWorseStart: Temporal.PlainDate;
  /** How many days before such a change buyers are told. */
  readonly noticeDays: number;
}

export async function viewProgram(
  deps: ProgramDependencies,
  context: CallContext,
): Promise<Result<ProgramView, ProgramFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { settings, plans, noticeDays } = open.value;
  const { market } = context;
  const taxConfirmed = await deps.policy.taxConfirmed(context).catch(() => false);
  return deps.unitOfWork.run<ProgramView, ProgramFailure>(
    market,
    async () => {
      const now = deps.clock.now();
      const current = await deps.programs.inForce(market, now);
      const scheduled = await deps.programs.scheduled(market, now);
      return ok({
        current,
        scheduled: scheduled && {
          version: scheduled,
          losses: current === null ? [] : lossesOf(current, scheduled),
        },
        lastVersion: await deps.programs.lastVersion(market),
        name: await deps.programs.name(market),
        redemption: await deps.redemptions.switchState(market),
        plans,
        settings,
        taxConfirmed,
        activitiesGiven: await deps.activities.givenIn(market, monthOf(now, settings.timeZone)),
        earliestWorseStart: earliestWorseStart(now, settings.timeZone, noticeDays),
        noticeDays,
      });
    },
    { readOnly: true },
  );
}

export interface ProgramVersions {
  readonly items: readonly {
    readonly version: ProgramVersion;
    /** Null when the admin cannot be named any more. */
    readonly publishedByName: string | null;
  }[];
  /** The `before` of the next page; null on the last one. */
  readonly next: number | null;
}

/** Every published version, the newest first, a page at a time. */
export async function listProgramVersions(
  deps: ProgramDependencies,
  context: CallContext,
  input: { readonly before?: unknown },
): Promise<Result<ProgramVersions, ProgramFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const raw = input.before;
  if (raw !== undefined && (typeof raw !== 'string' || !/^[1-9]\d{0,8}$/.test(raw))) {
    return invalid([{ path: 'before', code: 'value' }]);
  }
  const before = raw === undefined ? null : Number(raw);
  const read = await deps.unitOfWork.run<readonly ProgramVersion[], ProgramFailure>(
    context.market,
    async () => ok(await deps.programs.list(context.market, before, VERSIONS_PAGE + 1)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const page = read.value.slice(0, VERSIONS_PAGE);
  // Outside the unit: identity answers in its own.
  const names = await deps.peers.adminNames(context, [
    ...new Set(page.map(({ publishedBy }) => publishedBy)),
  ]);
  return ok({
    items: page.map((version) => ({
      version,
      publishedByName: names.get(version.publishedBy) ?? null,
    })),
    next: read.value.length > VERSIONS_PAGE ? page.at(-1)!.version : null,
  });
}

export interface DraftInput {
  readonly rates?: unknown;
  readonly rewards?: unknown;
  readonly expiryMonths?: unknown;
  readonly activities?: unknown;
}

interface CheckedDraft {
  readonly draft: ProgramDraft;
  readonly issues: readonly FieldIssue[];
  /** Null while something is wrong, and without a reward that gives money. */
  readonly cost: ProgramCost | null;
  readonly losses: readonly ProgramLoss[];
  readonly activityLosses: readonly ActivityLoss[];
  readonly unchanged: boolean;
}

/** The promise as text: two that read the same are the same. */
const textOf = ({ rows, rewards, expiryMonths, activities }: ProgramDraft): string =>
  JSON.stringify([
    rows.map((row) => [
      ...Object.values(rateRowsJson([row]).rows[0]!).slice(0, 3),
      [...row.plans].sort(([a], [b]) => (a < b ? -1 : 1)),
    ]),
    rewards.map((reward) =>
      Object.entries(rewardJson(reward)).sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
    expiryMonths,
    activities && activitiesJson(activities),
  ]);

interface Published {
  readonly current: ProgramVersion | null;
  /** The rates buyers have earned at so far. */
  readonly started: readonly RateRow[];
}

/** Inside a unit. */
const publishedAt = async (
  { programs }: ProgramDependencies,
  market: MarketContext,
  now: Temporal.Instant,
): Promise<Published> => ({
  current: await programs.inForce(market, now),
  started: await programs.startedRates(market, now),
});

function checkDraft(
  input: DraftInput,
  open: Opened,
  { current, started }: Published,
): CheckedDraft {
  const { settings, plans } = open;
  const { draft, issues } = readProgramDraft(input, { ...settings, plans, current });
  if (issues.length > 0) {
    return { draft, issues, cost: null, losses: [], activityLosses: [], unchanged: false };
  }
  const exponent = minorUnitExponent(settings.currency);
  const tooMuch = (rows: readonly RateRow[]) =>
    highestReturnBps(draft.rewards, rows, exponent) > settings.maxReturnBps;
  return {
    draft,
    issues: tooMuch(draft.rows)
      ? [{ path: 'rates', code: 'return-too-high' }]
      : tooMuch(started)
        ? [{ path: 'rewards', code: 'held-points-too-high' }]
        : [],
    cost: costOf(draft, exponent),
    losses: current === null ? [] : lossesOf(current, draft),
    activityLosses: activityLossesOf(current?.activities ?? null, draft.activities),
    unchanged: current !== null && textOf(current) === textOf(draft),
  };
}

const takesOf = ({ losses, activityLosses }: CheckedDraft) => ({
  worse: losses.length > 0,
  missions: activityLosses.length > 0,
});

export interface ProgramPreview {
  /** What must change before it can be published; empty: it can be. */
  readonly fields: readonly FieldIssue[];
  /** What it takes away from buyers, who are told first. */
  readonly losses: readonly ProgramLoss[];
  /** What it takes away from the missions: it then starts with a month. */
  readonly activityLosses: readonly ActivityLoss[];
  readonly unchanged: boolean;
  /** Null: at once. */
  readonly earliestStart: Temporal.PlainDate | null;
  readonly cost: ProgramCost | null;
  /** The cost against the sales of the last 30 days; null when those are not known. */
  readonly month: {
    readonly salesMinor: bigint;
    readonly lowMinor: bigint;
    readonly highMinor: bigint;
  } | null;
}

/** What a draft would cost and take away. Saves nothing. */
export async function previewProgram(
  deps: ProgramDependencies,
  context: CallContext,
  input: DraftInput,
): Promise<Result<ProgramPreview, ProgramFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { settings, noticeDays } = open.value;
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<Published, ProgramFailure>(
    market,
    async () => ok(await publishedAt(deps, market, now)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const checked = checkDraft(input, open.value, read.value);
  const { issues, losses, activityLosses, unchanged, cost } = checked;
  const sales = cost === null ? null : await deps.peers.salesOfLastMonth(context);
  const share = (salesMinor: bigint, bps: number) => (salesMinor * BigInt(bps) + 9999n) / 10000n;
  return ok({
    fields: issues,
    losses,
    activityLosses,
    unchanged,
    earliestStart: earliestStart(takesOf(checked), now, settings.timeZone, noticeDays),
    cost,
    month:
      cost === null || sales === null
        ? null
        : {
            salesMinor: sales,
            lowMinor: share(sales, cost.lowBps),
            highMinor: share(sales, cost.highBps),
          },
  });
}

/**
 * Publishes the next version, with a fresh two-step code. `startsOn` is a day of the Market, or
 * nothing for now. The server decides whether it takes something away; the same promise again
 * changes nothing and answers the version in force.
 */
export async function publishProgram(
  deps: ProgramDependencies,
  context: CallContext,
  input: DraftInput & { readonly startsOn?: unknown; readonly expectedVersion?: unknown },
): Promise<Result<ProgramVersion, ProgramFailure>> {
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const expected = expectedOf(input.expectedVersion);
  if (!expected.ok) return expected;
  const { settings, accountId, noticeDays } = open.value;
  const { market } = context;
  return deps.unitOfWork.run<ProgramVersion, ProgramFailure>(market, async () => {
    const now = deps.clock.now();
    const waiting = await deps.programs.scheduled(market, now);
    const published = await publishedAt(deps, market, now);
    // Read last: when nothing was published until here, the two above are what the admin saw too.
    if ((await deps.programs.lastVersion(market)) !== expected.value) {
      return err({ code: 'loyalty.program-changed' });
    }
    if (waiting !== null) return err({ code: 'loyalty.change-scheduled' });
    if ((await deps.programs.name(market)) === null) return err({ code: 'loyalty.name-missing' });
    const checked = checkDraft(input, open.value, published);
    const { draft, issues, unchanged } = checked;
    const { current } = published;
    if (issues.length > 0) return invalid(issues);
    if (current !== null && unchanged) return ok(current);
    const takes = takesOf(checked);
    const { worse } = takes;
    if (worse && !settings.lossNoticeOn) return err({ code: 'loyalty.loss-notice-off' });
    const start = readStart(input.startsOn, takes, now, settings.timeZone, noticeDays);
    if ('issue' in start) return invalid([start.issue]);
    const proof = await spendProof(deps, context);
    if (!proof.ok) return proof;
    const next: ProgramVersion = {
      version: expected.value + 1,
      currency: settings.currency,
      effectiveFrom: start.at,
      rows: draft.rows,
      rewards: draft.rewards.map((reward) => ({
        ...reward,
        id: reward.id ?? deps.ids.next<'LoyaltyReward'>(),
      })),
      expiryMonths: draft.expiryMonths,
      activities: draft.activities,
      worse,
      publishedAt: now,
      publishedBy: accountId,
      cancelledAt: null,
    };
    if (!(await deps.programs.insert(market, next))) {
      return err({ code: 'loyalty.program-changed' });
    }
    await deps.audit.record(
      context,
      ProgramPublished.entry(TARGET, {
        before: { version: current?.version ?? null },
        after: {
          version: next.version,
          startsAt: next.effectiveFrom,
          worse,
          baseRate: next.rows[0]!.base,
          rateRows: next.rows.length,
          rewardsOn: next.rewards.filter(({ on }) => on).length,
          expiryMonths: next.expiryMonths,
          activitiesOn: waysOn(next.activities).length,
          activitiesBudget: next.activities?.monthBudget ?? null,
          activitiesMonthCap: next.activities?.monthCap ?? null,
          ...proofOf(proof.value),
        },
      }),
    );
    return ok(next);
  });
}

/** Takes the version that waits back, with a fresh two-step code: buyers keep what they have. */
export async function cancelProgramChange(
  deps: ProgramDependencies,
  context: CallContext,
  input: { readonly version?: unknown },
): Promise<Result<ProgramVersion, ProgramFailure>> {
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const { version } = input;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return invalid([{ path: 'version', code: 'value' }]);
  }
  const { market } = context;
  return deps.unitOfWork.run<ProgramVersion, ProgramFailure>(market, async () => {
    const now = deps.clock.now();
    const waiting = await deps.programs.scheduled(market, now);
    if (waiting?.version !== version) return err({ code: 'loyalty.not-scheduled' });
    const proof = await spendProof(deps, context);
    if (!proof.ok) return proof;
    if (!(await deps.programs.cancel(market, version, now, accountId))) {
      return err({ code: 'loyalty.not-scheduled' });
    }
    await deps.audit.record(
      context,
      ProgramChangeCancelled.entry(TARGET, {
        after: {
          version,
          startsAt: waiting.effectiveFrom,
          worse: waiting.worse,
          ...proofOf(proof.value),
        },
      }),
    );
    return ok({ ...waiting, cancelledAt: now });
  });
}

/** Names the points. The name counts at once, everywhere; the same name again changes nothing. */
export async function renameProgram(
  deps: ProgramDependencies,
  context: CallContext,
  input: { readonly name?: unknown; readonly expectedVersion?: unknown },
): Promise<Result<ProgramName, ProgramFailure>> {
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const expected = expectedOf(input.expectedVersion);
  if (!expected.ok) return expected;
  const name = readProgramName(input.name);
  if (name === null) return invalid([{ path: 'name', code: 'value' }]);
  const { market } = context;
  return deps.unitOfWork.run<ProgramName, ProgramFailure>(market, async () => {
    const before = await deps.programs.name(market);
    if ((before?.version ?? 0) !== expected.value) return err({ code: 'loyalty.program-changed' });
    if (before?.name === name) return ok(before);
    const next: ProgramName = {
      version: expected.value + 1,
      name,
      setAt: deps.clock.now(),
      setBy: accountId,
    };
    if (!(await deps.programs.insertName(market, next))) {
      return err({ code: 'loyalty.program-changed' });
    }
    await deps.audit.record(
      context,
      ProgramRenamed.entry(TARGET, { after: { version: next.version } }),
    );
    return ok(next);
  });
}

/** How often a stop is written again when another admin's press took its number. */
const STOP_TRIES = 3;

/**
 * Stops buyers from turning points into rewards, or lets them again. A stop holds at once and asks no
 * code: it is for when something is wrong. A reward that is being made is not taken back. Every stop is
 * written, also when it is off: so it meets an admin who starts it at the same moment, and comes last.
 */
export async function switchRedemption(
  deps: ProgramDependencies,
  context: CallContext,
  input: { readonly on?: unknown; readonly expectedVersion?: unknown },
): Promise<Result<RedemptionSwitch, ProgramFailure>> {
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const { on } = input;
  if (typeof on !== 'boolean') return invalid([{ path: 'on', code: 'type' }]);
  const expected = on ? expectedOf(input.expectedVersion) : ok(null);
  if (!expected.ok) return expected;
  const { market } = context;
  if (deps.policy.program(market) === null) return err({ code: 'loyalty.unavailable' });
  const write = () =>
    deps.unitOfWork.run<RedemptionSwitch, ProgramFailure>(market, async () => {
      const before = await deps.redemptions.switchState(market);
      if (on && before.on) return ok(before);
      if (on && before.version !== expected.value) return err({ code: 'loyalty.program-changed' });
      const proof = on ? await spendProof(deps, context) : null;
      if (proof !== null && !proof.ok) return proof;
      const next: RedemptionSwitch = { version: before.version + 1, on };
      if (!(await deps.redemptions.setSwitch(market, next, accountId, deps.clock.now()))) {
        return err({ code: 'loyalty.program-changed' });
      }
      await deps.audit.record(
        context,
        RedemptionSwitched.entry(TARGET, {
          before: { on: before.on },
          after: {
            ...next,
            ...(proof === null
              ? { stepUpSessionId: null, stepUpVerifiedAt: null }
              : proofOf(proof.value)),
          },
        }),
      );
      return ok(next);
    });
  let result = await write();
  for (let again = 0; !on && !result.ok && again < STOP_TRIES; again += 1) {
    if (result.error.code !== 'loyalty.program-changed') break;
    result = await write();
  }
  return result;
}
