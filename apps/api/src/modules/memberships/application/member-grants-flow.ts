import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  ApplyOutcome,
  ChangeReviewValues,
  RevertRequest,
} from '../../../platform/change-review/change-review';
import { heldKeys } from '../../../platform/list-query';
import { MEMBERSHIPS_MEMBER_GRANT } from '../contracts/permissions';
import { MEMBERSHIPS_MEMBER_GRANT_STEP_UP } from '../contracts/step-up';
import type { PlanRef } from '../contracts/memberships.facade';
import {
  MemberGranted,
  MemberPaused,
  MemberResumed,
  MembersMoved,
  MembersMoveUndone,
} from '../domain/audit';
import type { ValueIssue } from '../domain/entitlements';
import { decideMembership } from '../domain/evaluation/decide-membership';
import { GRANT_MAX_DAYS, GRANTS_PER_DAY, MOVE_MAX_MEMBERS } from '../domain/member-list';
import { parseReason } from '../domain/reason';
import {
  decideWithGrant,
  evaluateMember,
  grantsOf,
  snapshotOf,
  snapshotsOf,
  writeDecision,
  writeGrant,
  type MemberSnapshot,
  type ProgramPlans,
} from './member-evaluation';
import {
  allPrograms,
  isGrantable,
  namesOfMembers,
  planNameOf,
  programOptions,
  rowsOf,
  type MemberRow,
  type ProgramOption,
} from './member-list-flow';
import type { MembersDependencies } from './members-dependencies';
import type { MembershipsFailure } from './memberships-failure';
import { adminAccountId, stepUpFailure } from './memberships-flow';
import type { MoveItem, MoveRecord } from './ports/member-moves.repository';
import type { MemberId, MemberKey, SourceRecord } from './ports/members.repository';
import type { PlanDetail } from './ports/plan-builder.repository';

// What an admin does to members (membership plan v5.2 section 14; build PR 1.2): give a buyer a plan
// until a day, move several buyers at once and take that back, pause and resume a buyer. Buyers only:
// a seller's plan is what its entitlements rest on and stays on the seller's own route.
//
// - Everything that gives something spends a fresh two-step code in the same unit.
// - An admin gives a plan to at most GRANTS_PER_DAY members a day, one by one or in a move. What goes
//   over that is not done: it becomes a request a second admin approves in System requests.
// - A grant that would change nothing for a member is skipped and not counted.

const logger = new Logger('MemberGrantsFlow');

/** The area whose reviewers approve what goes over the daily limit: a plan is worth money. */
export const MEMBER_MOVE_REVIEW_AREA = 'money';
export const MEMBER_MOVE_SUBJECT_KIND = 'memberships.member-move';
/** The newest bulk moves the page lists, to take one back. */
export const RECENT_MOVES_LIMIT = 20;
const CHANGES_LIMIT = 20;
/** A move of 100 members writes some hundreds of rows. */
const MOVE_TIMEOUT_MS = 20_000;

const invalid = (...fields: ValueIssue[]): Result<never, MembershipsFailure> =>
  err({ code: 'validation.failed', fields });

function logOutcome(
  context: CallContext,
  operation: string,
  result: Result<unknown, MembershipsFailure>,
) {
  logger.log({
    msg: `memberships.${operation}`,
    outcome: result.ok ? 'done' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * Works out the level of a member after a change that is already written. A failure is logged and
 * left to the review job: the change stands.
 */
async function reviewAfter(
  deps: MembersDependencies,
  context: CallContext,
  key: MemberKey,
): Promise<void> {
  try {
    await evaluateMember(deps, context.market, key);
  } catch (error) {
    logger.warn({
      msg: 'memberships.review-after-change',
      outcome: 'failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

function idOf<T extends string>(raw: unknown): Id<T> | null {
  const parsed = typeof raw === 'string' ? parseId<T>(raw) : null;
  return parsed?.ok === true ? parsed.value : null;
}

/** A calendar day, `YYYY-MM-DD`. */
function dayOf(raw: unknown): Temporal.PlainDate | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  try {
    return Temporal.PlainDate.from(raw, { overflow: 'reject' });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// What a grant would do

interface Asked {
  readonly planId: Id<'MembershipPlan'>;
  /** The last day the plan lasts, in the program's zone. */
  readonly lastDay: Temporal.PlainDate;
}

interface GrantTarget extends Asked {
  readonly program: ProgramPlans;
  readonly plan: PlanDetail;
  /** The first instant after the last day. */
  readonly endsAt: Temporal.Instant;
}

/** Why a member of a move is left as it is. */
export const MOVE_SKIPS = ['paused', 'has-as-much'] as const;
export type MoveSkip = (typeof MOVE_SKIPS)[number];

interface Effect {
  readonly snapshot: MemberSnapshot;
  readonly from: Id<'MembershipPlan'> | null;
  readonly kind: 'up' | 'down' | 'new-end' | MoveSkip;
}

/** The plan and the end of a grant, checked inside a unit. */
async function grantTarget(
  deps: MembersDependencies,
  context: CallContext,
  asked: Asked,
  now: Temporal.Instant,
): Promise<Result<GrantTarget, MembershipsFailure>> {
  const programs = await allPrograms(deps, context.market);
  const program = programs.find(({ plans }) => plans.some((plan) => plan.id === asked.planId));
  const plan = program?.plans.find((entry) => entry.id === asked.planId);
  if (program === undefined || plan === undefined) return err({ code: 'memberships.not-found' });
  if (program.program.status === 'retired' || !isGrantable(program.program.audience, plan)) {
    return invalid({ path: 'planId', code: 'not-grantable' });
  }
  const zone = program.program.timeZone;
  const today = now.toZonedDateTimeISO(zone).toPlainDate();
  const { lastDay } = asked;
  if (
    Temporal.PlainDate.compare(lastDay, today) < 0 ||
    Temporal.PlainDate.compare(lastDay, today.add({ days: GRANT_MAX_DAYS })) > 0
  ) {
    return invalid({ path: 'until', code: 'range' });
  }
  const endsAt = lastDay.add({ days: 1 }).toZonedDateTime(zone).toInstant();
  return ok({ ...asked, program, plan, endsAt });
}

const grantRecord = (
  deps: MembersDependencies,
  { program: { program }, planId, endsAt }: GrantTarget,
  memberId: MemberId,
  now: Temporal.Instant,
  by: Id<'Account'> | null,
  reason: string | null,
): SourceRecord => ({
  id: deps.ids.next<'MembershipSource'>(),
  programId: program.id,
  memberId,
  planId,
  planVersionId: null,
  kind: 'admin',
  startsAt: now,
  endsAt,
  reason,
  createdAt: now,
  createdBy: by,
});

/** What the grant would do to each member, inside a unit. Members in id order, so locks are too. */
async function effectsOf(
  deps: MembersDependencies,
  context: CallContext,
  target: GrantTarget,
  memberIds: readonly MemberId[],
  now: Temporal.Instant,
): Promise<readonly Effect[]> {
  const { program, plan, planId, endsAt } = target;
  const rankOf = (id: string | null) => program.plans.find((entry) => entry.id === id)?.rank ?? 0;
  const sorted = [...memberIds].sort();
  const snapshots = await snapshotsOf(deps, context.market, program, sorted, now);
  return snapshots.map((snapshot): Effect => {
    const { member } = snapshot.state;
    const from = member?.plan?.id ?? null;
    if (member?.pause != null) return { snapshot, from, kind: 'paused' };
    const grant = grantRecord(deps, target, snapshot.state.memberId, now, null, null);
    const { effective } = decideWithGrant(snapshot, grant);
    const has = grantsOf(snapshot.state).some(
      (source) => source.planId === planId && source.endsAt?.equals(endsAt) === true,
    );
    // The member has a higher plan by another way in, or this one for longer: the grant adds nothing.
    if (has || effective?.sourceId !== grant.id) return { snapshot, from, kind: 'has-as-much' };
    if (from === planId) return { snapshot, from, kind: 'new-end' };
    return { snapshot, from, kind: plan.rank > rankOf(from) ? 'up' : 'down' };
  });
}

const isSkip = (effect: Effect): boolean => (MOVE_SKIPS as readonly string[]).includes(effect.kind);

/** Writes the grants of a move in the caller's unit; null when a member changed meanwhile. */
async function writeGrants(
  deps: MembersDependencies,
  context: CallContext,
  target: GrantTarget,
  effects: readonly Effect[],
  write: { readonly now: Temporal.Instant; readonly by: Id<'Account'>; readonly reason: string },
): Promise<readonly MoveItem[] | null> {
  const items: MoveItem[] = [];
  for (const { snapshot } of effects) {
    const { memberId } = snapshot.state;
    const grant = grantRecord(deps, target, memberId, write.now, write.by, write.reason);
    if (!(await writeGrant(deps, context.market, snapshot, grant, { by: write.by }))) return null;
    const [replaced] = grantsOf(snapshot.state);
    items.push({ memberId, sourceId: grant.id, replacedSourceId: replaced?.id ?? null });
  }
  return items;
}

/** Records a bulk move with its items and audit row, in the caller's unit. */
async function recordMove(
  deps: MembersDependencies,
  context: CallContext,
  target: GrantTarget,
  items: readonly MoveItem[],
  move: Pick<MoveRecord, 'id' | 'reason' | 'movedAt' | 'movedBy' | 'requestId'>,
): Promise<void> {
  const { id: programId } = target.program.program;
  const { planId, endsAt } = target;
  const record: MoveRecord = {
    ...move,
    programId,
    planId,
    endsAt,
    members: items.length,
    undone: null,
  };
  await deps.moves.add(context.market, record, items);
  await deps.audit.record(
    context,
    MembersMoved.entry(move.id, {
      after: { programId, planId, endsAt, members: items.length, requestId: move.requestId },
    }),
  );
}

/**
 * Whether every buyer is there: one with a row in a program is (erasure removes it), another is asked
 * for at identity, by the admin's own right to see customers. Called outside any unit.
 */
async function knownBuyers(
  deps: MembersDependencies,
  context: CallContext,
  memberIds: readonly Id<'Account'>[],
): Promise<Result<null, MembershipsFailure>> {
  const read = await deps.unitOfWork.run<ReadonlySet<string>, never>(
    context.market,
    async () => {
      const members = new Set<string>();
      for (const { program } of await allPrograms(deps, context.market)) {
        if (program.audience !== 'buyer') continue;
        for (const { member, memberId } of await deps.members.states(
          context.market,
          program.id,
          memberIds,
        )) {
          if (member !== null) members.add(memberId);
        }
      }
      return ok(members);
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const strangers = memberIds.filter((id) => !read.value.has(id));
  if (strangers.length === 0) return ok(null);
  const names = await deps.buyers.names(context, strangers).catch(() => 'unavailable' as const);
  if (names === 'denied') return err({ code: 'access.denied' });
  if (names === 'unavailable') return err({ code: 'memberships.unavailable' });
  return strangers.every((id) => names.has(id)) ? ok(null) : err({ code: 'memberships.not-found' });
}

// ---------------------------------------------------------------------------------------------
// Grants and moves

/** Filed for a second admin: nothing was given yet. */
export interface ReviewRef {
  readonly id: Id<'SystemRequest'>;
  readonly number: number;
}
export interface GrantOutcome {
  readonly moveId: Id<'MembershipMove'> | null;
  readonly moved: number;
  readonly skipped: number;
  readonly request: ReviewRef | null;
}

export interface MoveInput {
  readonly planId?: unknown;
  readonly until?: unknown;
  readonly reason?: unknown;
  readonly memberIds?: unknown;
}

const plannedValues = (
  deps: MembersDependencies,
  context: CallContext,
  target: GrantTarget,
  effects: readonly Effect[],
  reason: string,
): ChangeReviewValues => ({
  action: 'grant',
  plan: planNameOf(deps, context.market, target.plan).name,
  planId: target.planId,
  until: target.lastDay.toString(),
  reason,
  members: effects.map(({ snapshot }) => snapshot.state.memberId),
});

/** The move a request's values ask for, read again as strictly as a body; null: not one of ours. */
function plannedMove(values: ChangeReviewValues) {
  const planId = idOf<'MembershipPlan'>(values.planId);
  const lastDay = dayOf(values.until);
  const reason = parseReason(values.reason);
  const members = memberIdsOf(values.members);
  if (values.action !== 'grant' || planId === null || lastDay === null || reason === null) {
    return null;
  }
  return members === null ? null : { planId, lastDay, reason, members };
}

/** 1 to MOVE_MAX_MEMBERS ids, each once. */
function memberIdsOf(raw: unknown): readonly Id<'Account'>[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MOVE_MAX_MEMBERS) return null;
  const ids = (raw as unknown[]).flatMap((entry) => idOf<'Account'>(entry) ?? []);
  return ids.length === raw.length ? [...new Set(ids)] : null;
}

function parseMove(input: MoveInput) {
  const fields: ValueIssue[] = [];
  const planId = idOf<'MembershipPlan'>(input.planId);
  if (planId === null) fields.push({ path: 'planId', code: 'format' });
  const lastDay = dayOf(input.until);
  if (lastDay === null) fields.push({ path: 'until', code: 'format' });
  const memberIds = memberIdsOf(input.memberIds);
  if (memberIds === null) fields.push({ path: 'memberIds', code: 'value' });
  return { fields, planId, lastDay, memberIds };
}

/** Gives the members the plan, or files a request when that goes over the admin's day. */
async function giveMembers(
  deps: MembersDependencies,
  context: CallContext,
  input: MoveInput,
  bulk: boolean,
): Promise<Result<GrantOutcome, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  if (Array.isArray(input.memberIds) && input.memberIds.length > MOVE_MAX_MEMBERS) {
    return err({ code: 'batch.too-large', max: MOVE_MAX_MEMBERS });
  }
  const { fields, planId, lastDay, memberIds } = parseMove(input);
  const reason = parseReason(input.reason);
  if (reason === null) fields.push({ path: 'reason', code: 'value' });
  if (planId === null || lastDay === null || memberIds === null || reason === null) {
    return err({ code: 'validation.failed', fields });
  }
  const known = await knownBuyers(deps, context, memberIds);
  if (!known.ok) return known;
  const { market } = context;
  const now = deps.clock.now();
  const today = now.toZonedDateTimeISO(deps.marketFacts.of(market).timeZone).toPlainDate();
  return deps.unitOfWork.run<GrantOutcome, MembershipsFailure>(
    market,
    async () => {
      const target = await grantTarget(deps, context, { planId, lastDay }, now);
      if (!target.ok) return target;
      const effects = await effectsOf(deps, context, target.value, memberIds, now);
      const changes = effects.filter((effect) => !isSkip(effect));
      const skipped = effects.length - changes.length;
      if (changes.length === 0) {
        const only = effects.length === 1 ? effects[0]?.kind : undefined;
        return invalid({ path: bulk ? 'memberIds' : 'planId', code: only ?? 'no-effect' });
      }
      const spent = await deps.stepUp.consume(context, MEMBERSHIPS_MEMBER_GRANT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const moveId = deps.ids.next<'MembershipMove'>();
      if (!(await deps.moves.take(market, adminId, today, changes.length, GRANTS_PER_DAY))) {
        const proposed = await deps.proposer.proposeChange(context, {
          area: MEMBER_MOVE_REVIEW_AREA,
          subjectKind: MEMBER_MOVE_SUBJECT_KIND,
          subjectRef: moveId,
          before: { given: false },
          after: plannedValues(deps, context, target.value, changes, reason),
          note: reason,
          risk: 'high',
        });
        if (!proposed.ok) {
          return proposed.error.code === 'system-requests.already-pending'
            ? err({ code: 'memberships.conflict' })
            : err(proposed.error);
        }
        // The Market reviews nothing in this area, so nobody can be the second person.
        if (proposed.value === null) {
          const used = await deps.moves.usedOn(market, adminId, today);
          return err({ code: 'memberships.grant-limit', limit: GRANTS_PER_DAY, used });
        }
        const { id, number } = proposed.value;
        return ok({ moveId: null, moved: 0, skipped, request: { id, number } });
      }
      const write = { now, by: adminId, reason };
      const items = await writeGrants(deps, context, target.value, changes, write);
      if (items === null) return err({ code: 'memberships.conflict' });
      if (bulk) {
        await recordMove(deps, context, target.value, items, {
          id: moveId,
          reason,
          movedAt: now,
          movedBy: adminId,
          requestId: null,
        });
      } else {
        await deps.audit.record(
          context,
          MemberGranted.entry(items[0]!.memberId, {
            before: { planId: changes[0]!.from },
            after: {
              programId: target.value.program.program.id,
              planId,
              endsAt: target.value.endsAt,
            },
          }),
        );
      }
      return ok({ moveId: bulk ? moveId : null, moved: items.length, skipped, request: null });
    },
    { timeoutMs: MOVE_TIMEOUT_MS },
  );
}

export type GrantMemberInput = Omit<MoveInput, 'memberIds'> & { readonly memberId?: unknown };

/** Gives one buyer a plan until a day, with a reason. */
export async function grantMember(
  deps: MembersDependencies,
  context: CallContext,
  { memberId, ...input }: GrantMemberInput,
): Promise<Result<GrantOutcome, MembershipsFailure>> {
  if (idOf(memberId) === null) return invalid({ path: 'memberId', code: 'format' });
  const result = await giveMembers(deps, context, { ...input, memberIds: [memberId] }, false);
  logOutcome(context, 'grant-member', result);
  return result;
}

/** Puts up to 100 buyers on a plan until a day at once; all of them or none. */
export async function moveMembers(
  deps: MembersDependencies,
  context: CallContext,
  input: MoveInput,
): Promise<Result<GrantOutcome, MembershipsFailure>> {
  const result = await giveMembers(deps, context, input, true);
  logOutcome(context, 'move-members', result);
  return result;
}

export interface MovePreview {
  readonly plan: PlanRef;
  readonly endsAt: Temporal.Instant;
  readonly members: number;
  readonly up: number;
  readonly down: number;
  /** On the plan already, now until the new day. */
  readonly newEnd: number;
  readonly skipped: Readonly<Record<MoveSkip, number>>;
  /** From which plan how many come; null: from no plan. */
  readonly from: readonly { readonly plan: PlanRef | null; readonly members: number }[];
  readonly limit: { readonly perDay: number; readonly used: number };
  /** The move would go to a second admin. */
  readonly needsReview: boolean;
}

/** What {@link moveMembers} would do now; writes nothing and spends no code. */
export async function previewMove(
  deps: MembersDependencies,
  context: CallContext,
  input: MoveInput,
): Promise<Result<MovePreview, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  if (Array.isArray(input.memberIds) && input.memberIds.length > MOVE_MAX_MEMBERS) {
    return err({ code: 'batch.too-large', max: MOVE_MAX_MEMBERS });
  }
  const { fields, planId, lastDay, memberIds } = parseMove(input);
  if (planId === null || lastDay === null || memberIds === null) {
    return err({ code: 'validation.failed', fields });
  }
  const known = await knownBuyers(deps, context, memberIds);
  if (!known.ok) return known;
  const { market } = context;
  const now = deps.clock.now();
  const today = now.toZonedDateTimeISO(deps.marketFacts.of(market).timeZone).toPlainDate();
  return deps.unitOfWork.run<MovePreview, MembershipsFailure>(
    market,
    async () => {
      const target = await grantTarget(deps, context, { planId, lastDay }, now);
      if (!target.ok) return target;
      const effects = await effectsOf(deps, context, target.value, memberIds, now);
      const count = (kind: Effect['kind']) => effects.filter((e) => e.kind === kind).length;
      const changes = effects.filter((effect) => !isSkip(effect));
      const used = await deps.moves.usedOn(market, adminId, today);
      const { plans } = target.value.program;
      return ok({
        plan: planNameOf(deps, market, target.value.plan),
        endsAt: target.value.endsAt,
        members: changes.length,
        up: count('up'),
        down: count('down'),
        newEnd: count('new-end'),
        skipped: { paused: count('paused'), 'has-as-much': count('has-as-much') },
        from: [...new Set(changes.map(({ from }) => from))].map((from) => {
          const plan = plans.find((entry) => entry.id === from);
          return {
            plan: plan === undefined ? null : planNameOf(deps, market, plan),
            members: changes.filter((effect) => effect.from === from).length,
          };
        }),
        limit: { perDay: GRANTS_PER_DAY, used },
        needsReview: used + changes.length > GRANTS_PER_DAY,
      });
    },
    { readOnly: true },
  );
}

/** Whether the buyers of a filed move are still there; asked before the approval's unit opens. */
export async function checkPlannedMove(
  deps: MembersDependencies,
  context: CallContext,
  request: RevertRequest,
): Promise<boolean> {
  const planned = plannedMove(request.after);
  return planned !== null && (await knownBuyers(deps, context, planned.members)).ok;
}

/**
 * Makes the move a second admin approved, in the open unit of the approval. What it would do is
 * worked out again: a member that has as much by now is left alone, and a plan that cannot be given
 * any more, or an end that has passed, is `changed-since`. It counts for nobody's day.
 */
export async function applyPlannedMove(
  deps: MembersDependencies,
  context: CallContext,
  request: RevertRequest,
): Promise<ApplyOutcome> {
  const adminId = adminAccountId(context);
  if (adminId === null) return 'not-permitted';
  const id = idOf<'MembershipMove'>(request.subjectRef);
  const planned = plannedMove(request.after);
  if (id === null || planned === null) return 'gone';
  const now = deps.clock.now();
  const target = await grantTarget(deps, context, planned, now);
  if (!target.ok) return 'changed-since';
  const effects = await effectsOf(deps, context, target.value, planned.members, now);
  const changes = effects.filter((effect) => !isSkip(effect));
  if (changes.length === 0) return 'changed-since';
  const { reason } = planned;
  const write = { now, by: adminId, reason };
  const items = await writeGrants(deps, context, target.value, changes, write);
  if (items === null) return 'changed-since';
  await recordMove(deps, context, target.value, items, {
    id,
    reason,
    movedAt: now,
    movedBy: adminId,
    requestId: request.requestId,
  });
  return 'applied';
}

// ---------------------------------------------------------------------------------------------
// The newest moves, and taking one back

export interface MoveView extends Omit<MoveRecord, 'programId' | 'planId'> {
  readonly program: { readonly id: string; readonly name: string } | null;
  readonly plan: PlanRef | null;
}

/** The newest bulk moves of the Market. */
export async function recentMoves(
  deps: MembersDependencies,
  context: CallContext,
): Promise<Result<readonly MoveView[], MembershipsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  return deps.unitOfWork.run<readonly MoveView[], MembershipsFailure>(
    market,
    async () => {
      const programs = await allPrograms(deps, market);
      const moves = await deps.moves.recent(market, RECENT_MOVES_LIMIT);
      return ok(
        moves.map(({ programId, planId, ...move }) => {
          const program = programs.find((entry) => entry.program.id === programId);
          const plan = program?.plans.find((entry) => entry.id === planId);
          return {
            ...move,
            program: program === undefined ? null : { id: programId, name: program.program.name },
            plan: plan === undefined ? null : planNameOf(deps, market, plan),
          };
        }),
      );
    },
    { readOnly: true },
  );
}

export interface UndoOutcome {
  /** The members the move no longer gives anything. */
  readonly undone: number;
  /** Left alone: their grant ended or another one took its place since. */
  readonly left: number;
}

/**
 * Takes a bulk move back at once: its grants end, and a grant it had replaced comes back for the time
 * it had left. A member whose grant is no longer the move's own is left alone.
 */
export async function undoMove(
  deps: MembersDependencies,
  context: CallContext,
  input: { readonly moveId?: unknown },
): Promise<Result<UndoOutcome, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const moveId = idOf<'MembershipMove'>(input.moveId);
  if (moveId === null) return invalid({ path: 'moveId', code: 'format' });
  const { market } = context;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<
    UndoOutcome & {
      readonly keys: readonly { programId: MoveRecord['programId']; memberId: MemberId }[];
    },
    MembershipsFailure
  >(
    market,
    async () => {
      const move = await deps.moves.find(market, moveId);
      if (move === null) return err({ code: 'memberships.not-found' });
      if (move.undone !== null) return err({ code: 'memberships.move-undone' });
      const spent = await deps.stepUp.consume(context, MEMBERSHIPS_MEMBER_GRANT_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      if (!(await deps.moves.markUndone(market, moveId, now, adminId))) {
        return err({ code: 'memberships.move-undone' });
      }
      const programs = await allPrograms(deps, market);
      const program = programs.find((entry) => entry.program.id === move.programId);
      if (program === undefined) return err({ code: 'memberships.not-found' });
      const items = await deps.moves.items(market, moveId);
      const replaced = await deps.members.sourcesById(
        market,
        items.flatMap((item) => item.replacedSourceId ?? []),
      );
      const snapshots = await snapshotsOf(
        deps,
        market,
        program,
        items.map((item) => item.memberId),
        now,
      );
      const keys: { programId: MoveRecord['programId']; memberId: MemberId }[] = [];
      for (const [index, snapshot] of snapshots.entries()) {
        const item = items[index]!;
        if (!grantsOf(snapshot.state).some((source) => source.id === item.sourceId)) continue;
        const old = replaced.find((source) => source.id === item.replacedSourceId);
        const lasts =
          old !== undefined &&
          (old.endsAt === null || Temporal.Instant.compare(old.endsAt, now) > 0);
        const back: SourceRecord | null = lasts
          ? { ...old, id: deps.ids.next<'MembershipSource'>(), createdAt: now }
          : null;
        const written = await writeGrant(deps, market, snapshot, back, {
          by: adminId,
          replacedAs: 'undone',
        });
        if (!written) return err({ code: 'memberships.conflict' });
        keys.push({ programId: move.programId, memberId: item.memberId });
      }
      const left = items.length - keys.length;
      await deps.audit.record(
        context,
        MembersMoveUndone.entry(moveId, { after: { members: keys.length, left } }),
      );
      return ok({ undone: keys.length, left, keys });
    },
    { timeoutMs: MOVE_TIMEOUT_MS },
  );
  logOutcome(context, 'undo-member-move', result);
  if (!result.ok) return result;
  const { keys, ...outcome } = result.value;
  // The purchases were not read above: a buyer may have a level by them, or the plan everyone has.
  for (const key of keys) await reviewAfter(deps, context, key);
  return ok(outcome);
}

// ---------------------------------------------------------------------------------------------
// Pause and resume

export interface PauseInput {
  readonly memberId?: unknown;
  readonly programId?: unknown;
  readonly paused?: unknown;
  /** Needed to pause, refused with a resume. */
  readonly reason?: unknown;
}

/**
 * Stops a program for one buyer, or lets it go on. While paused the buyer has no plan of it; levels
 * and grants run on, so a resume brings back what is left of them. Pausing asks for no code: it takes
 * access away, and may be urgent.
 */
export async function pauseMember(
  deps: MembersDependencies,
  context: CallContext,
  input: PauseInput,
): Promise<Result<{ readonly paused: boolean }, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const memberId = idOf<'Account'>(input.memberId);
  if (memberId === null) fields.push({ path: 'memberId', code: 'format' });
  const programId = idOf<'MembershipProgram'>(input.programId);
  if (programId === null) fields.push({ path: 'programId', code: 'format' });
  const { paused } = input;
  if (typeof paused !== 'boolean') fields.push({ path: 'paused', code: 'type' });
  const reason = paused === true ? parseReason(input.reason) : null;
  if (paused === true ? reason === null : input.reason !== undefined) {
    fields.push({ path: 'reason', code: 'value' });
  }
  if (fields.length > 0 || memberId === null || programId === null) {
    return err({ code: 'validation.failed', fields });
  }
  const known = await knownBuyers(deps, context, [memberId]);
  if (!known.ok) return known;
  const { market } = context;
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<{ readonly paused: boolean }, MembershipsFailure>(
    market,
    async () => {
      const programs = await allPrograms(deps, market);
      const program = programs.find((entry) => entry.program.id === programId);
      if (program?.program.audience !== 'buyer') return err({ code: 'memberships.not-found' });
      const snapshot = await snapshotOf(deps, market, program, memberId, now);
      const { member } = snapshot.state;
      if ((member?.pause != null) === (reason !== null)) {
        return invalid({ path: 'paused', code: 'unchanged' });
      }
      if (reason === null) {
        const spent = await deps.stepUp.consume(context, MEMBERSHIPS_MEMBER_GRANT_STEP_UP);
        if (!spent.ok) return err(stepUpFailure(spent.error));
      }
      const pause = reason === null ? null : { at: now, by: adminId, reason };
      const decision = decideMembership({ ...snapshot.input, paused: pause !== null }, () => null);
      const written = await writeDecision(
        deps,
        market,
        { programId, memberId },
        snapshot.state,
        decision,
        { now, by: adminId, pause },
      );
      if (!written) return err({ code: 'memberships.conflict' });
      await deps.audit.record(
        context,
        pause === null
          ? MemberResumed.entry(memberId, { after: { programId } })
          : MemberPaused.entry(memberId, {
              before: { planId: member?.plan?.id ?? null },
              after: { programId },
            }),
      );
      return ok({ paused: pause !== null });
    },
  );
  logOutcome(context, 'pause-member', result);
  if (result.ok && !result.value.paused) {
    await reviewAfter(deps, context, { programId, memberId });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// One member

export interface MemberView {
  readonly memberId: string;
  readonly audience: 'buyer' | 'seller';
  readonly name: string | null;
  /** Its row in each program it is in. */
  readonly rows: readonly MemberRow[];
  /** The programs of its audience, with the plans that may be given. */
  readonly programs: readonly ProgramOption[];
  /** The plans it was given or reached that have not ended, oldest first. */
  readonly sources: readonly {
    readonly programId: string;
    readonly plan: PlanRef | null;
    readonly kind: SourceRecord['kind'];
    readonly startsAt: Temporal.Instant;
    readonly endsAt: Temporal.Instant | null;
    readonly reason: string | null;
  }[];
  readonly changes: readonly {
    readonly from: PlanRef | null;
    readonly to: PlanRef | null;
    readonly at: Temporal.Instant;
    /** An admin did it, not the evaluation. */
    readonly byAdmin: boolean;
  }[];
  /** What the admin may do to a buyer that is in no program yet. */
  readonly mayGrant: boolean;
}

/** One buyer or seller with its plans, what gives them and the last changes, for its page. */
export async function viewMember(
  deps: MembersDependencies,
  context: CallContext,
  input: { readonly memberId?: unknown; readonly audience?: unknown },
): Promise<Result<MemberView, MembershipsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const memberId = idOf<'Account'>(input.memberId);
  if (memberId === null) return invalid({ path: 'memberId', code: 'format' });
  const audience = input.audience ?? 'buyer';
  if (audience !== 'buyer' && audience !== 'seller') {
    return invalid({ path: 'audience', code: 'value' });
  }
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const programs = (await allPrograms(deps, market)).filter(
        ({ program }) => program.audience === audience,
      );
      const states = [];
      for (const { program } of programs) {
        states.push(await deps.members.state(market, { programId: program.id, memberId }));
      }
      const changes = await deps.members.changesOf(market, memberId, CHANGES_LIMIT);
      return ok({ programs, states, changes });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { programs, states, changes } = read.value;
  const members = states.flatMap(({ member }) => member ?? []);
  const [names, granted] = await Promise.all([
    namesOfMembers(deps, context, [{ memberId, audience }]),
    heldKeys(context, deps.probes),
  ]);
  const name =
    audience === 'buyer' ? names.buyers.get(memberId)?.displayName : names.stores.get(memberId);
  // A stranger is only told apart from a customer without a plan when its owner knows it.
  const found = audience === 'buyer' ? names.buyers.has(memberId) : name != null;
  if (members.length === 0 && !found) return err({ code: 'memberships.not-found' });
  const plans = programs.flatMap((entry) => entry.plans);
  const planOf = (id: string | null): PlanRef | null => {
    const plan = plans.find((entry) => entry.id === id);
    return plan === undefined ? null : planNameOf(deps, market, plan);
  };
  const rows = rowsOf(deps, market, members, programs, names, granted);
  return ok({
    memberId,
    audience,
    name: name ?? null,
    rows,
    programs: programOptions(deps, market, programs, []),
    sources: states.flatMap(({ sources }) =>
      sources.map(({ programId, planId, kind, startsAt, endsAt, reason }) => ({
        programId,
        plan: planOf(planId),
        kind,
        startsAt,
        endsAt,
        reason,
      })),
    ),
    changes: changes.map(({ from, to, at, by }) => ({
      from: planOf(from),
      to: planOf(to),
      at,
      byAdmin: by !== null,
    })),
    mayGrant: audience === 'buyer' && granted.has(MEMBERSHIPS_MEMBER_GRANT.key),
  });
}
