import { ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_MEMBER_VIEW, LOYALTY_POINTS_CORRECT } from '../../contracts/permissions';

/**
 * `loyalty.points-correct-probe`: asks the gate whether the caller may correct points, for the actions
 * of a member. It reads and writes nothing; the correction checks its keys again when it runs.
 */
export class PointsCorrectProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.points-correct-probe',
    rule: {
      kind: 'permissions',
      allOf: [LOYALTY_MEMBER_VIEW.key, LOYALTY_POINTS_CORRECT.key],
    },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    return Promise.resolve(ok({ held: true }));
  }
}
