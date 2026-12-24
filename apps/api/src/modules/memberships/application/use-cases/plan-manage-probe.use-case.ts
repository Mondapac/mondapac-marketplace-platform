import { ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MEMBERSHIPS_PLAN_MANAGE } from '../../contracts/permissions';

/**
 * `memberships.plan-manage-probe`: asks the gate whether the caller holds `memberships.plan.manage`, for the row actions of the
 * Members list. It reads and writes nothing; the action checks its key again when it runs.
 */
export class PlanManageProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.plan-manage-probe',
    rule: { kind: 'permissions', allOf: [MEMBERSHIPS_PLAN_MANAGE.key] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    return Promise.resolve(ok({ held: true }));
  }
}
