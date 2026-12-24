import { Logger } from '@nestjs/common';
import { err, ok, parseId, parsePlainText } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { PlanCreated, PlanDraftSaved, ProgramCreated } from '../domain/audit';
import { parseDraftContent } from '../domain/draft-content';
import type { ValueIssue } from '../domain/entitlements';
import { PROGRAM_AUDIENCES, type ProgramAudience } from '../domain/programs';
import { plainContent, type VersionContent } from '../domain/version-content';
import { PROGRAMS_LIMIT } from './member-evaluation';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { MembershipsFailure } from './memberships-failure';
import { adminAccountId } from './memberships-flow';
import type { DraftRecord, PlanDetail, ProgramRecord } from './ports/plan-builder.repository';

// The admin side of the plan builder (ADR-0063; membership plan v5.2 section 17, build PR 0.1): the
// programs and plans of the Market, a new program (always off), a new plan with its first draft,
// and saving a draft. Nothing here reaches a member: only a published version does (build PR 0.4).

/** The most plans of one program (retired ones too). */
export const PLANS_LIMIT = 50;
const PROGRAM_NAME_MAX = 80;
const PLAN_NAME_MAX = 60;
/** The CHECKs of the migration. */
const KEY = /^[a-z][a-z0-9-]{1,31}$/;

export interface ProgramView {
  readonly program: ProgramRecord;
  readonly plans: readonly PlanDetail[];
}

const logger = new Logger('PlanBuilderFlow');

/** Ids and codes only. */
export function logOutcome(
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

export function idOf<T extends string>(raw: unknown): Id<T> | null {
  if (typeof raw !== 'string') return null;
  const parsed = parseId(raw);
  return parsed.ok ? (parsed.value as Id<T>) : null;
}

function nameOf(raw: unknown, max: number): string | null {
  const name = typeof raw === 'string' ? raw.trim() : '';
  return name !== '' && [...name].length <= max && parsePlainText(name).ok ? name : null;
}

export const invalid = (...fields: ValueIssue[]): Result<never, MembershipsFailure> =>
  err({ code: 'validation.failed', fields });

/** The programs of the Market, oldest first, each with its plans. */
export function listPrograms(
  deps: MembershipsDependencies,
  context: CallContext,
): Promise<Result<readonly ProgramView[], MembershipsFailure>> {
  return deps.unitOfWork.run<readonly ProgramView[], MembershipsFailure>(
    context.market,
    async () => {
      const programs = await deps.planBuilder.listPrograms(context.market, PROGRAMS_LIMIT);
      const plans = await deps.planBuilder.plansOf(
        context.market,
        programs.map((program) => program.id),
      );
      return ok(
        programs.map((program) => ({
          program,
          plans: plans.filter((plan) => plan.programId === program.id),
        })),
      );
    },
    { readOnly: true },
  );
}

/** One program with its plans, their live versions and drafts. */
export async function viewProgram(
  deps: MembershipsDependencies,
  context: CallContext,
  rawId: unknown,
): Promise<Result<ProgramView, MembershipsFailure>> {
  const programId = idOf<'MembershipProgram'>(rawId);
  if (programId === null) return invalid({ path: 'programId', code: 'type' });
  return deps.unitOfWork.run<ProgramView, MembershipsFailure>(
    context.market,
    async () => {
      const program = await deps.planBuilder.program(context.market, programId);
      if (program === null) return err({ code: 'memberships.not-found' });
      return ok({ program, plans: await deps.planBuilder.plansOf(context.market, [programId]) });
    },
    { readOnly: true },
  );
}

export interface CreateProgramInput {
  readonly key?: unknown;
  readonly name?: unknown;
  readonly audience?: unknown;
}

/** Adds a program, off, in the zone of the Market. A taken key is `validation.failed` on `key`. */
export async function createProgram(
  deps: MembershipsDependencies,
  context: CallContext,
  input: CreateProgramInput,
): Promise<Result<ProgramView, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const key = typeof input.key === 'string' && KEY.test(input.key) ? input.key : null;
  if (key === null) fields.push({ path: 'key', code: 'value' });
  const name = nameOf(input.name, PROGRAM_NAME_MAX);
  if (name === null) fields.push({ path: 'name', code: 'value' });
  const audience = (PROGRAM_AUDIENCES as readonly unknown[]).includes(input.audience)
    ? (input.audience as ProgramAudience)
    : null;
  if (audience === null) fields.push({ path: 'audience', code: 'value' });
  if (key === null || name === null || audience === null) return invalid(...fields);
  const program: ProgramRecord = {
    id: deps.ids.next<'MembershipProgram'>(),
    key,
    name,
    audience,
    timeZone: deps.marketFacts.of(context.market).timeZone,
    status: 'off',
    version: 1,
    createdAt: deps.clock.now(),
    createdBy: adminId,
  };
  const result = await deps.unitOfWork.run<ProgramView, MembershipsFailure>(
    context.market,
    async () => {
      const count = (await deps.planBuilder.listPrograms(context.market, PROGRAMS_LIMIT)).length;
      if (count >= PROGRAMS_LIMIT) return invalid({ path: '', code: 'too-many' });
      if (!(await deps.planBuilder.addProgram(context.market, program))) {
        return invalid({ path: 'key', code: 'taken' });
      }
      await deps.audit.record(context, ProgramCreated.entry(program.id, { after: { audience } }));
      return ok({ program, plans: [] });
    },
  );
  logOutcome(context, 'create-program', result);
  return result;
}

export interface CreatePlanInput {
  readonly programId?: unknown;
  readonly key?: unknown;
  readonly name?: unknown;
  /** A plan of the same program to start from: its live version, else its draft. */
  readonly copyOf?: unknown;
}

/**
 * Adds a plan above the program's other plans, with a first draft: empty, or a copy of another plan
 * of the program. The first plan of a program is its default. The plan gives nothing until its draft
 * is published.
 */
export async function createPlan(
  deps: MembershipsDependencies,
  context: CallContext,
  input: CreatePlanInput,
): Promise<Result<PlanDetail, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const programId = idOf<'MembershipProgram'>(input.programId);
  if (programId === null) fields.push({ path: 'programId', code: 'type' });
  const key = typeof input.key === 'string' && KEY.test(input.key) ? input.key : null;
  if (key === null) fields.push({ path: 'key', code: 'value' });
  const name = nameOf(input.name, PLAN_NAME_MAX);
  if (name === null) fields.push({ path: 'name', code: 'value' });
  const copies = input.copyOf !== undefined && input.copyOf !== null;
  const copyOf = copies ? idOf<'MembershipPlan'>(input.copyOf) : null;
  if (copies && copyOf === null) fields.push({ path: 'copyOf', code: 'type' });
  if (programId === null || key === null || name === null || fields.length > 0) {
    return invalid(...fields);
  }
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<PlanDetail, MembershipsFailure>(
    context.market,
    async () => {
      const program = await deps.planBuilder.program(context.market, programId);
      if (program === null) return err({ code: 'memberships.not-found' });
      if (program.status === 'retired') return err({ code: 'memberships.conflict' });
      const plans = await deps.planBuilder.plansOf(context.market, [programId]);
      if (plans.length >= PLANS_LIMIT) return invalid({ path: '', code: 'too-many' });
      if (plans.some((plan) => plan.key === key)) return invalid({ path: 'key', code: 'taken' });
      const source = copyOf === null ? null : plans.find((plan) => plan.id === copyOf);
      if (source === undefined) return invalid({ path: 'copyOf', code: 'value' });
      const from = source === null ? null : (source.live ?? source.draft);
      const plan = {
        id: deps.ids.next<'MembershipPlan'>(),
        programId,
        key,
        rank: Math.max(0, ...plans.map((other) => other.rank)) + 1,
        isDefault: !plans.some((other) => other.isDefault && other.retiredAt === null),
        retiredAt: null,
        version: 1,
        createdAt: now,
        createdBy: adminId,
      };
      const content: VersionContent = from?.content ?? plainContent(name, []);
      const draft: DraftRecord = {
        id: deps.ids.next<'MembershipPlanVersion'>(),
        planId: plan.id,
        revision: 1,
        basedOnNumber: null,
        // The copy keeps the texts of the source except its name.
        content: { ...content, presentation: { ...content.presentation, names: { en: name } } },
        offers: from?.offers ?? [],
        updatedAt: now,
        updatedBy: adminId,
      };
      // Another admin took the key, the rank or the default place at the same moment.
      if (
        !(await deps.planBuilder.addPlan(context.market, plan)) ||
        !(await deps.planBuilder.addDraft(context.market, draft))
      ) {
        return err({ code: 'memberships.conflict' });
      }
      await deps.audit.record(
        context,
        PlanCreated.entry(plan.id, {
          after: { programId, rank: plan.rank, copiedFrom: source?.id ?? null },
        }),
      );
      return ok({ ...plan, live: null, draft });
    },
  );
  logOutcome(context, 'create-plan', result);
  return result;
}

export interface SavePlanDraftInput {
  readonly planId?: unknown;
  /** The revision of the draft the admin saw; 0 when the plan had none. */
  readonly version?: unknown;
  readonly content?: unknown;
}

/**
 * Saves the whole content of a plan's draft, or makes the draft when the plan has none. A draft that
 * another admin saved, made or published in the meantime is `memberships.conflict`, and nothing is
 * written. The content is checked for shape and bounds, not for what may go live.
 */
export async function savePlanDraft(
  deps: MembershipsDependencies,
  context: CallContext,
  input: SavePlanDraftInput,
): Promise<Result<PlanDetail, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const planId = idOf<'MembershipPlan'>(input.planId);
  const seen =
    Number.isSafeInteger(input.version) && (input.version as number) >= 0
      ? (input.version as number)
      : null;
  if (planId === null || seen === null) {
    return invalid(
      ...(planId === null ? [{ path: 'planId', code: 'type' }] : []),
      ...(seen === null ? [{ path: 'version', code: 'type' }] : []),
    );
  }
  const { currency } = deps.marketFacts.of(context.market);
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<PlanDetail, MembershipsFailure>(
    context.market,
    async () => {
      const plan = await deps.planBuilder.plan(context.market, planId);
      const program =
        plan === null ? null : await deps.planBuilder.program(context.market, plan.programId);
      if (plan === null || program === null) return err({ code: 'memberships.not-found' });
      if (plan.retiredAt !== null || program.status === 'retired') {
        return err({ code: 'memberships.conflict' });
      }
      const parsed = parseDraftContent(input.content, program.audience, { currency });
      if (!parsed.ok) return invalid(...parsed.issues);
      if ((plan.draft?.revision ?? 0) !== seen) return err({ code: 'memberships.conflict' });
      const { offers, ...content } = parsed.value;
      const draft: DraftRecord = {
        id: plan.draft?.id ?? deps.ids.next<'MembershipPlanVersion'>(),
        planId,
        revision: seen + 1,
        basedOnNumber: plan.draft === null ? (plan.live?.number ?? null) : plan.draft.basedOnNumber,
        content,
        offers,
        updatedAt: now,
        updatedBy: adminId,
      };
      const written =
        plan.draft === null
          ? await deps.planBuilder.addDraft(context.market, draft)
          : await deps.planBuilder.saveDraft(context.market, draft, seen);
      if (!written) return err({ code: 'memberships.conflict' });
      await deps.audit.record(
        context,
        PlanDraftSaved.entry(planId, { after: { revision: draft.revision } }),
      );
      return ok({ ...plan, draft });
    },
  );
  logOutcome(context, 'save-plan-draft', result);
  return result;
}
