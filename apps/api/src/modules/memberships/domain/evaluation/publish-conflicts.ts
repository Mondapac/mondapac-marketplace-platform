import { benefitPiece } from '../library/benefits';
import type { PieceContext } from '../library/piece';
import type { ProgramAudience } from '../programs';
import { planConflicts, type CandidatePlan, type PlanConflict } from './plan-conflicts';

// Which conflicts stop a publish and which stop a program from being turned on (build brief, fixed
// decision 2: published is not live). While a program is off, a version may hold a piece that does
// not work yet; the program can only be turned on when everything in its live versions works.

export interface PublishConflict extends Omit<PlanConflict, 'code'> {
  readonly code:
    | PlanConflict['code']
    /** A pass, a fee or an invite: nothing can sell or give one yet. */
    | 'offer-planned'
    /** The platform pays a benefit of buyers and the tax ruling is not there yet. */
    | 'gst-ruling-missing';
}

export interface ProgramState {
  /** The program is on, or is being turned on. */
  readonly on: boolean;
  readonly gstRulingConfirmed: boolean;
}

/** Not a fault of the plan itself: it only matters once members can get it. */
const ONLY_WHEN_ON: readonly PublishConflict['code'][] = [
  'benefit-planned',
  'condition-planned',
  'offer-planned',
  'gst-ruling-missing',
  'no-default-plan',
];

/**
 * The conflicts of the plans with, for each, whether it blocks. With `planId` (a publish of that
 * plan) a conflict between other plans is only shown: this publish does not make it.
 */
export function publishConflicts(
  candidates: readonly CandidatePlan[],
  audience: ProgramAudience,
  context: PieceContext,
  { on, gstRulingConfirmed }: ProgramState,
  planId: string | null,
): readonly PublishConflict[] {
  const conflicts: PublishConflict[] = [...planConflicts(candidates, audience, context)];
  for (const { id, retired, content } of candidates) {
    if (retired || content === null) continue;
    content.offers.forEach((_, index) => {
      conflicts.push({
        code: 'offer-planned',
        blocking: true,
        planId: id,
        path: `offers.${index}`,
      });
    });
    if (audience !== 'buyer' || gstRulingConfirmed) continue;
    content.benefits.forEach(({ key }, index) => {
      if (benefitPiece(key)?.payer === 'platform') {
        conflicts.push({
          code: 'gst-ruling-missing',
          blocking: true,
          planId: id,
          path: `benefits.${index}`,
        });
      }
    });
  }
  return conflicts.map((conflict) => ({
    ...conflict,
    blocking:
      conflict.blocking &&
      (on || !ONLY_WHEN_ON.includes(conflict.code)) &&
      (planId === null ||
        conflict.planId === null ||
        conflict.planId === planId ||
        conflict.otherPlanId === planId),
  }));
}
