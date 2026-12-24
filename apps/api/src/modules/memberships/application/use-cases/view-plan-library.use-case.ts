import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_VIEW } from '../../contracts/permissions';
import { BENEFITS, type BenefitPiece } from '../../domain/library/benefits';
import { CONDITIONS } from '../../domain/library/conditions';
import type { Piece } from '../../domain/library/piece';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';

export interface PlanLibraryView {
  readonly conditions: readonly Piece[];
  readonly benefits: readonly BenefitPiece[];
  /** The currency of every money field, and the language a text falls back to. */
  readonly currency: string;
  readonly defaultLocale: string;
}

/** `memberships.view-plan-library`: the conditions and benefits a plan may use, with the shape of their values, from which the admin form is drawn (ADR-0063 decision 2). Rule `permissions [memberships.plan.view]` (protected). */
export class ViewPlanLibrary extends UseCase<
  Record<string, never>,
  PlanLibraryView,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.view-plan-library',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<PlanLibraryView, MembershipsFailure>> {
    const { currency, defaultLocale } = this.deps.marketFacts.of(context.market);
    return Promise.resolve(
      ok({ conditions: CONDITIONS, benefits: BENEFITS, currency, defaultLocale }),
    );
  }
}
