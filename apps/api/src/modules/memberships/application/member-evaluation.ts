import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { PurchaseTotals } from '../domain/counting/purchase-totals';
import type { Purchases } from '../domain/evaluation/conditions';
import {
  activityQuestion,
  decideMembership,
  questionKey,
  questionsOf,
  type Decision,
  type DecisionInput,
  type EndReason,
  type Source,
} from '../domain/evaluation/decide-membership';
import { versionRules, type PlanRules } from '../domain/evaluation/plan-rules';
import { SELLER_PROGRAM_KEY } from '../domain/programs';
import type { EvaluationDependencies } from './memberships-dependencies';
import type { MembershipsFailure } from './memberships-failure';
import type {
  MemberActivity,
  MemberId,
  MemberKey,
  MemberPause,
  MemberState,
  PlanChangeRecord,
  SourceRecord,
} from './ports/members.repository';
import type { SellerPlanRecord } from './ports/memberships.repository';
import type { LiveVersion, PlanDetail, ProgramRecord } from './ports/plan-builder.repository';

// Reading and writing a member's plan (membership plan v5.2 section 17; build PR 0.2). The rules are
// in `domain/evaluation/decide-membership.ts`; this file reads what they need, asks for the purchases
// outside any unit, and writes the outcome. Every write of a member's rows first moves the version of
// its `members` row, so of two evaluations at once one writes and the other reads again.

/** The most programs a Market may have. */
export const PROGRAMS_LIMIT = 50;

/** How often an evaluation reads again after another one wrote the member first. */
const ATTEMPTS = 4;

export interface ProgramPlans {
  readonly program: ProgramRecord;
  readonly plans: readonly PlanDetail[];
}

/** Everything known of a member in one program at `input.now`. */
export interface MemberSnapshot extends ProgramPlans {
  readonly state: MemberState;
  /** The published versions the member's sources hold. */
  readonly held: ReadonlyMap<string, LiveVersion>;
  /** By plan: the newest version whose benefits also go to who holds an older one (build PR 0.4). */
  readonly forMembers: ReadonlyMap<Id<'MembershipPlan'>, LiveVersion>;
  readonly input: DecisionInput;
}

export interface EvaluatedMember extends MemberSnapshot {
  readonly purchases: Purchases;
  readonly decision: Decision;
  /** The purchases to show, as read now; null when they were not read. */
  readonly activity: MemberActivity | null;
}

/** The programs of an audience with their plans, inside a unit. */
export async function programsOf(
  deps: Pick<EvaluationDependencies, 'planBuilder'>,
  market: MarketContext,
  audience: ProgramRecord['audience'],
): Promise<readonly ProgramPlans[]> {
  const programs = (await deps.planBuilder.listPrograms(market, PROGRAMS_LIMIT)).filter(
    (program) => program.audience === audience,
  );
  if (programs.length === 0) return [];
  const plans = await deps.planBuilder.plansOf(
    market,
    programs.map((program) => program.id),
  );
  return programs.map((program) => ({
    program,
    plans: plans.filter((plan) => plan.programId === program.id),
  }));
}

/** Reads a member of a program, inside a unit. */
export async function snapshotOf(
  deps: EvaluationDependencies,
  market: MarketContext,
  program: ProgramPlans,
  memberId: MemberId,
  now: Temporal.Instant,
): Promise<MemberSnapshot> {
  const [snapshot] = await snapshotsOf(deps, market, program, [memberId], now);
  return snapshot!;
}

/** Reads several members of a program, inside a unit; the answers in the order asked. */
export async function snapshotsOf(
  deps: EvaluationDependencies,
  market: MarketContext,
  program: ProgramPlans,
  memberIds: readonly MemberId[],
  now: Temporal.Instant,
): Promise<readonly MemberSnapshot[]> {
  const states = await deps.members.states(market, program.program.id, memberIds);
  return snapshotsFrom(deps, market, program, states, now);
}

/** The snapshots of states that were read already, inside a unit; the answers in their order. */
export async function snapshotsFrom(
  deps: EvaluationDependencies,
  market: MarketContext,
  { program, plans }: ProgramPlans,
  states: readonly MemberState[],
  now: Temporal.Instant,
): Promise<readonly MemberSnapshot[]> {
  const held = new Map(
    (
      await deps.planBuilder.publishedVersions(market, [
        ...new Set(
          states.flatMap((state) => state.sources.flatMap((source) => source.planVersionId ?? [])),
        ),
      ])
    ).map((version) => [version.id as string, version]),
  );
  const forMembers = await deps.planBuilder.versionsForMembers(market, [
    ...new Set(
      states.flatMap((state) =>
        state.sources.flatMap((source) => (source.planVersionId === null ? [] : [source.planId])),
      ),
    ),
  ]);
  const context = { currency: deps.marketFacts.of(market).currency };
  const rulesOf = (version: LiveVersion) =>
    versionRules(version.id, version.content, program.audience, context);
  const rules: PlanRules[] = plans.map((plan) => ({
    id: plan.id,
    rank: plan.rank,
    isDefault: plan.isDefault,
    retired: plan.retiredAt !== null,
    live: plan.live === null ? null : rulesOf(plan.live),
  }));
  return states.map((state) => {
    const sources: Source[] = state.sources.map((source) => {
      const version = source.planVersionId === null ? undefined : held.get(source.planVersionId);
      return { ...source, version: version === undefined ? null : rulesOf(version) };
    });
    return {
      program,
      plans,
      state,
      held,
      forMembers,
      input: {
        now,
        zone: program.timeZone,
        open: program.status === 'on',
        paused: state.member?.pause != null,
        plans: rules,
        sources,
      },
    };
  });
}

/** Reads the purchases the decision needs, outside any unit, and decides. */
export async function decide(
  deps: EvaluationDependencies,
  market: MarketContext,
  snapshot: MemberSnapshot,
): Promise<EvaluatedMember> {
  const { program, state, input } = snapshot;
  const known = new Map<string, PurchaseTotals>();
  // Only buyers purchase; a program that is off starts and reviews nothing.
  const questions = program.audience === 'buyer' && input.open ? questionsOf(input) : [];
  const memberId = state.memberId as Id<'Account'>;
  await Promise.all(
    questions.map(async (question) => {
      let totals: PurchaseTotals | 'unavailable';
      try {
        totals = await deps.purchases.totals(market, memberId, input.zone, question);
      } catch {
        totals = 'unavailable';
      }
      if (totals !== 'unavailable') known.set(questionKey(question), totals);
    }),
  );
  const purchases: Purchases = (question) => known.get(questionKey(question)) ?? null;
  const shown = activityQuestion(input);
  const bought = shown === null ? null : purchases(shown);
  return {
    ...snapshot,
    purchases,
    decision: decideMembership(input, purchases),
    activity:
      shown === null || bought === null
        ? null
        : { days: shown.days, spendMinor: bought.earned.spend, orders: bought.earned.orders },
  };
}

interface Write {
  readonly now: Temporal.Instant;
  /** The admin behind it; null for the evaluator. */
  readonly by: Id<'Account'> | null;
  /** Grants this write adds itself, already part of the decision's sources. */
  readonly add?: readonly SourceRecord[];
  /** Sources a grant takes the place of, already left out of the decision's sources. */
  readonly replace?: readonly SourceRecord[];
  /** Why the replaced sources ended; `replaced` when left out. */
  readonly replacedAs?: EndReason;
  /** The pause from now on; the member's own when left out. */
  readonly pause?: MemberPause | null;
  /** The purchases read for this write; the stored ones stay when there are none. */
  readonly activity?: MemberActivity | null;
}

/** Writes a decision inside the caller's unit; false when the member changed since it was read. */
export async function writeDecision(
  deps: EvaluationDependencies,
  market: MarketContext,
  key: MemberKey,
  state: MemberState,
  decision: Decision,
  { now, by, add = [], replace = [], replacedAs = 'replaced', ...write }: Write,
): Promise<boolean> {
  const before = state.member?.plan ?? null;
  const { effective, starts, ends } = decision;
  const planId = (effective?.planId ?? null) as Id<'MembershipPlan'> | null;
  const beganAt =
    [...state.sources, ...add].find((source) => source.id === effective?.sourceId)?.startsAt ??
    starts.find((start) => start.planId === planId && effective?.kind === 'orders')?.startsAt ??
    now;
  const saved = await deps.members.save(
    market,
    {
      ...key,
      plan:
        effective === null || planId === null
          ? null
          : {
              id: planId,
              kind: effective.kind,
              since: before?.id === planId ? before.since : beganAt,
              until: effective.until,
            },
      pause: write.pause === undefined ? (state.member?.pause ?? null) : write.pause,
      activity: write.activity ?? state.member?.activity ?? null,
      reviewAt: decision.reviewAt,
      evaluatedAt: now,
      version: (state.member?.version ?? 0) + 1,
    },
    state.member?.version ?? null,
  );
  if (!saved) return false;
  const endings = [...replace.map((source) => ({ source, at: now, reason: replacedAs })), ...ends];
  for (const { source, at, reason } of endings) {
    const ended = await deps.members.endSource(
      market,
      source.id as Id<'MembershipSource'>,
      at,
      reason,
    );
    if (!ended) return false;
  }
  for (const source of add) await deps.members.addSource(market, source);
  for (const start of starts) {
    await deps.members.addSource(market, {
      ...key,
      id: deps.ids.next<'MembershipSource'>(),
      planId: start.planId as Id<'MembershipPlan'>,
      planVersionId: start.version.id as Id<'MembershipPlanVersion'>,
      kind: 'orders',
      startsAt: start.startsAt,
      endsAt: start.endsAt,
      reason: null,
      createdAt: now,
      createdBy: null,
    });
  }
  if ((before?.id ?? null) !== planId) {
    const change: PlanChangeRecord = {
      ...key,
      id: deps.ids.next<'MembershipChange'>(),
      from: before?.id ?? null,
      to: planId,
      kind: effective?.kind ?? null,
      at: now,
      by,
    };
    await deps.members.addChange(market, change);
  }
  return true;
}

/** Whether the member's row already says what the decision does. */
function isRecorded({ member }: MemberState, { starts, ends, effective, reviewAt }: Decision) {
  if (member === null || starts.length > 0 || ends.length > 0) return false;
  const same = (a: Temporal.Instant | null, b: Temporal.Instant | null) =>
    a === null || b === null ? a === b : a.equals(b);
  const { plan } = member;
  return (
    same(member.reviewAt, reviewAt) &&
    (plan === null || effective === null
      ? plan === null && effective === null
      : plan.id === effective.planId &&
        plan.kind === effective.kind &&
        same(plan.until, effective.until))
  );
}

/**
 * Evaluates one member of a program and writes what changed. `memberships.not-found` for a program
 * the Market does not have; `memberships.conflict` when others kept writing the member first. With
 * `knownOnly` a member without a row gets none: its account was erased since the caller saw it.
 */
export async function evaluateMember(
  deps: EvaluationDependencies,
  market: MarketContext,
  key: MemberKey,
  { knownOnly = false }: { readonly knownOnly?: boolean } = {},
): Promise<Result<Decision, MembershipsFailure>> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const now = deps.clock.now();
    const read = await deps.unitOfWork.run<MemberSnapshot, MembershipsFailure>(
      market,
      async () => {
        const program = await deps.planBuilder.program(market, key.programId);
        if (program === null) return err({ code: 'memberships.not-found' });
        const plans = await deps.planBuilder.plansOf(market, [program.id]);
        return ok(await snapshotOf(deps, market, { program, plans }, key.memberId, now));
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { state, input } = read.value;
    const { decision, activity } = await decide(deps, market, read.value);
    // A program that is off takes nobody in, so it keeps no row of who only passed by.
    const stranger = state.member === null && state.sources.length === 0;
    if (stranger && (knownOnly || !input.open)) return ok(decision);
    // Another evaluation wrote first and this one, read again, finds the same: nothing to add. So any
    // number at once agree, instead of using up the attempts against each other.
    if (attempt > 0 && isRecorded(state, decision)) return ok(decision);
    const written = await deps.unitOfWork.run<Decision, MembershipsFailure>(market, async () =>
      (await writeDecision(deps, market, key, state, decision, { now, by: null, activity }))
        ? ok(decision)
        : err({ code: 'memberships.conflict' }),
    );
    if (written.ok || written.error.code !== 'memberships.conflict') return written;
  }
  return err({ code: 'memberships.conflict' });
}

/**
 * Evaluates buyers in every program for buyers that is on, after their purchases changed. Answers
 * how many could not be evaluated; what was written for the others stays.
 */
export async function evaluateBuyers(
  deps: EvaluationDependencies,
  market: MarketContext,
  accountIds: readonly Id<'Account'>[],
): Promise<number> {
  const programs = await deps.unitOfWork.run<readonly ProgramRecord[], never>(
    market,
    async () => ok(await deps.planBuilder.listPrograms(market, PROGRAMS_LIMIT)),
    { readOnly: true },
  );
  if (!programs.ok) return accountIds.length;
  const open = programs.value.filter(
    ({ audience, status }) => audience === 'buyer' && status === 'on',
  );
  let failed = 0;
  for (const memberId of accountIds) {
    let whole = true;
    for (const { id: programId } of open) {
      try {
        whole = (await evaluateMember(deps, market, { programId, memberId })).ok && whole;
      } catch {
        whole = false;
      }
    }
    if (!whole) failed += 1;
  }
  return failed;
}

/** The open grants by an admin; at most one (a partial unique index). */
export const grantsOf = (state: MemberState): readonly SourceRecord[] =>
  state.sources.filter((source) => source.kind === 'admin');

/**
 * What the member has with `grant` in place of its open grant (null: with none). The purchases are
 * left unknown, which starts and ends nothing by conditions: that is for the next evaluation.
 */
export const decideWithGrant = ({ input }: MemberSnapshot, grant: SourceRecord | null): Decision =>
  decideMembership(
    {
      ...input,
      sources: [
        ...input.sources.filter((source) => source.kind !== 'admin'),
        // What an admin gives is always the live version.
        ...(grant === null ? [] : [{ ...grant, version: null }]),
      ],
    },
    () => null,
  );

/** Puts `grant` in the place of the member's open grant, in the caller's unit; false: read again. */
export function writeGrant(
  deps: EvaluationDependencies,
  market: MarketContext,
  snapshot: MemberSnapshot,
  grant: SourceRecord | null,
  { by, replacedAs = 'replaced' }: { by: Id<'Account'> | null; replacedAs?: EndReason },
): Promise<boolean> {
  const { program, state, input } = snapshot;
  const key = { programId: program.id, memberId: state.memberId };
  return writeDecision(deps, market, key, state, decideWithGrant(snapshot, grant), {
    now: input.now,
    by,
    add: grant === null ? [] : [grant],
    replace: grantsOf(state),
    replacedAs,
  });
}

/**
 * Puts a seller on the plan its `seller_plans` row names, in the caller's unit: the bridge while
 * that table lives. The caller reads `snapshot` before the row, so a change between the two reads is
 * a `conflict` (write nothing), never an old plan over a new one. `skipped` when there is nothing to
 * write: the seller is on it already, or the Market does not have the plan.
 */
export async function putSellerOnPlan(
  deps: EvaluationDependencies,
  market: MarketContext,
  snapshot: MemberSnapshot,
  row: SellerPlanRecord,
): Promise<'written' | 'skipped' | 'conflict'> {
  const { program, plans, state, input } = snapshot;
  const plan = plans.find((entry) => entry.key === row.planCode);
  if (plan === undefined) return 'skipped';
  if (grantsOf(state).some((source) => source.planId === plan.id)) return 'skipped';
  const add: SourceRecord = {
    programId: program.id,
    memberId: row.sellerId,
    id: deps.ids.next<'MembershipSource'>(),
    planId: plan.id,
    // A seller on a plan an admin chose always has what the plan gives now, as before.
    planVersionId: null,
    kind: 'admin',
    startsAt: row.changedAt,
    endsAt: null,
    reason: row.reason,
    createdAt: input.now,
    createdBy: row.changedBy,
  };
  return (await writeGrant(deps, market, snapshot, add, { by: row.changedBy }))
    ? 'written'
    : 'conflict';
}

/** The seller program of the Market with its plans, inside a unit; null while it is not seeded. */
export async function sellerProgram(
  deps: EvaluationDependencies,
  market: MarketContext,
): Promise<ProgramPlans | null> {
  const programs = await programsOf(deps, market, 'seller');
  return programs.find(({ program }) => program.key === SELLER_PROGRAM_KEY) ?? null;
}
