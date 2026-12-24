import { parseDraftContent } from '../draft-content';
import { benefitPiece } from '../library/benefits';
import { conditionPiece } from '../library/conditions';
import type { PieceContext } from '../library/piece';
import type { ProgramAudience } from '../programs';
import type { DraftContent } from '../version-content';
import { conditionsOf } from './conditions';

// What is wrong with the plans of a program taken together (membership plan v5.2 section 14; build PR
// 0.2). The publish step (build PR 0.4) refuses while there is a blocking conflict and shows the
// others; it hands in, for each plan, the version that would be live.

export interface CandidatePlan {
  readonly id: string;
  readonly rank: number;
  readonly isDefault: boolean;
  readonly retired: boolean;
  /** Null for a plan that has nothing to publish and nothing live. */
  readonly content: DraftContent | null;
}

export interface PlanConflict {
  readonly code:
    /** A higher plan asks more for free delivery than `otherPlanId` below it, or gives none. */
    | 'free-delivery-above-lower-plan'
    /** `path` is outside its bounds, or can no longer be read. */
    | 'value-invalid'
    | 'benefit-planned'
    | 'condition-planned'
    /** The program has no default plan with content: a member could be on no plan at all. */
    | 'no-default-plan'
    /** No condition, no offer and not the default: only an admin can put a member on it. */
    | 'unreachable';
  readonly blocking: boolean;
  /** Null for a conflict of the program itself. */
  readonly planId: string | null;
  readonly otherPlanId?: string;
  readonly path?: string;
}

const freeDeliveryMinimum = (content: DraftContent): number | null => {
  const value = content.benefits.find((benefit) => benefit.key === 'delivery.free')?.value as
    { readonly minimum?: { readonly amountMinor?: unknown } | null } | undefined;
  const amount = value?.minimum?.amountMinor;
  return typeof amount === 'number' ? amount : null;
};

export function planConflicts(
  candidates: readonly CandidatePlan[],
  audience: ProgramAudience,
  context: PieceContext,
): readonly PlanConflict[] {
  const conflicts: PlanConflict[] = [];
  const plans = candidates
    .filter((plan) => !plan.retired)
    .flatMap((plan) => (plan.content === null ? [] : [{ ...plan, content: plan.content }]))
    .sort((a, b) => a.rank - b.rank);
  if (!plans.some((plan) => plan.isDefault)) {
    conflicts.push({ code: 'no-default-plan', blocking: true, planId: null });
  }
  let lowest: { readonly planId: string; readonly minimum: number } | null = null;
  for (const { id: planId, isDefault, content } of plans) {
    const parsed = parseDraftContent(content, audience, context);
    if (!parsed.ok) {
      for (const { path } of parsed.issues) {
        conflicts.push({ code: 'value-invalid', blocking: true, planId, path });
      }
      continue;
    }
    content.benefits.forEach(({ key }, index) => {
      if (benefitPiece(key)?.state !== 'available') {
        conflicts.push({
          code: 'benefit-planned',
          blocking: true,
          planId,
          path: `benefits.${index}`,
        });
      }
    });
    for (const path of ['audience', 'entryConditions', 'stayConditions'] as const) {
      if (
        conditionsOf(content[path]).some(({ key }) => conditionPiece(key)?.state !== 'available')
      ) {
        conflicts.push({ code: 'condition-planned', blocking: true, planId, path });
      }
    }
    if (!isDefault && content.entryConditions.items.length === 0 && content.offers.length === 0) {
      conflicts.push({ code: 'unreachable', blocking: false, planId });
    }
    const minimum = freeDeliveryMinimum(content);
    if (lowest !== null && (minimum === null || minimum > lowest.minimum)) {
      conflicts.push({
        code: 'free-delivery-above-lower-plan',
        blocking: true,
        planId,
        otherPlanId: lowest.planId,
        path: 'benefits',
      });
    } else if (minimum !== null) lowest = { planId, minimum };
  }
  return conflicts;
}
