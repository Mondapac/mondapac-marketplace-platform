import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { MEMBERSHIPS_CHANGE_STEP_UP } from '../../contracts/step-up';
import { ProgramStatusChanged } from '../../domain/audit';
import type { ValueIssue } from '../../domain/entitlements';
import { publishConflicts } from '../../domain/evaluation/publish-conflicts';
import { parseReason } from '../../domain/reason';
import type { MembershipsFailure } from '../memberships-failure';
import { adminAccountId, stepUpFailure } from '../memberships-flow';
import { idOf, invalid, logOutcome } from '../plan-builder-flow';
import type { ProgramRecord } from '../ports/plan-builder.repository';
import { candidatesWith } from './go-live';
import {
  MEMBERSHIPS_REVIEW_AREA,
  PROGRAM_STATUS_SUBJECT_KIND,
  requestRef,
  statusValues,
  type RequestRef,
} from './plan-review';
import type { PublishingDependencies } from './publishing-dependencies';

export interface ChangeProgramStatusInput {
  readonly programId?: unknown;
  /** `on` or `off`. */
  readonly status?: unknown;
  /** The version of the program the admin saw. */
  readonly version?: unknown;
  readonly reason?: unknown;
}

export interface ProgramStatusResult {
  readonly program: ProgramRecord;
  readonly request: RequestRef | null;
}

/**
 * Turns a program on or off, each with a fresh two-step code and a reason. On: only when every live
 * version works as a whole (no piece that is not built, no benefit of buyers the platform pays before
 * the tax ruling, a default plan) and a second person reviews it. Off is immediate: nobody new gets a
 * plan and nothing is renewed, and members keep what they hold to the end of its period.
 */
export async function changeProgramStatus(
  deps: PublishingDependencies,
  context: CallContext,
  input: ChangeProgramStatusInput,
): Promise<Result<ProgramStatusResult, MembershipsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: ValueIssue[] = [];
  const programId = idOf<'MembershipProgram'>(input.programId);
  if (programId === null) fields.push({ path: 'programId', code: 'type' });
  const status = input.status === 'on' || input.status === 'off' ? input.status : null;
  if (status === null) fields.push({ path: 'status', code: 'value' });
  const seen = Number.isSafeInteger(input.version) ? (input.version as number) : 0;
  if (seen < 1) fields.push({ path: 'version', code: 'type' });
  const reason = parseReason(input.reason);
  if (reason === null) fields.push({ path: 'reason', code: 'value' });
  if (programId === null || status === null || reason === null || fields.length > 0) {
    return invalid(...fields);
  }
  const { market } = context;
  const gstRulingConfirmed =
    status === 'on' && (await deps.marketFacts.taxConfirmed(context).catch(() => false));
  const result = await deps.unitOfWork.run<ProgramStatusResult, MembershipsFailure>(
    market,
    async () => {
      const program = await deps.planBuilder.program(market, programId);
      if (program === null) return err({ code: 'memberships.not-found' });
      if (program.version !== seen || program.status === 'retired') {
        return err({ code: 'memberships.conflict' });
      }
      if (program.status === status) return invalid({ path: 'status', code: 'unchanged' });
      const versions: string[] = [];
      if (status === 'on') {
        // Serializable: a version published at the same time is in these plans, or one of the two
        // units runs again.
        const plans = await deps.planBuilder.plansOf(market, [programId]);
        const { currency } = deps.marketFacts.of(market);
        const conflicts = publishConflicts(
          candidatesWith(plans, null, null),
          program.audience,
          { currency },
          { on: true, gstRulingConfirmed },
          null,
        );
        if (conflicts.some((conflict) => conflict.blocking)) {
          return err({ code: 'memberships.plan-conflicts', conflicts });
        }
        versions.push(
          ...plans.flatMap(({ key, live, retiredAt }) =>
            live === null || retiredAt !== null ? [] : [`${key} ${live.number}`],
          ),
        );
      }
      const spent = await deps.stepUp.consume(context, MEMBERSHIPS_CHANGE_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const next: ProgramRecord = { ...program, status, version: seen + 1 };
      if (
        !(await deps.planBuilder.setProgramStatus(market, next, adminId, deps.clock.now(), seen))
      ) {
        return err({ code: 'memberships.conflict' });
      }
      await deps.audit.record(
        context,
        ProgramStatusChanged.entry(programId, {
          before: { status: program.status },
          after: { status, version: next.version, requestId: null },
        }),
      );
      // Off gives nobody anything, so it waits for no one and is not reviewed.
      if (status === 'off') return ok({ program: next, request: null });
      const review = await deps.review.openReview(context, {
        area: MEMBERSHIPS_REVIEW_AREA,
        subjectKind: PROGRAM_STATUS_SUBJECT_KIND,
        subjectRef: programId,
        before: statusValues(program.status),
        after: statusValues(status, versions),
        note: reason,
        risk: 'high',
      });
      if (!review.ok) return err(review.error);
      return ok({ program: next, request: requestRef(review.value) });
    },
    { isolation: 'serializable' },
  );
  logOutcome(context, 'change-program-status', result);
  return result;
}
