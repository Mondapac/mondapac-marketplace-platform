import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_TYPE_VIEW } from '../../contracts/permissions';
import { adminOf, registryFailure, type RegistryDependencies } from '../registry/registry.shared';
import { typeApprovalRuleView, type TypeApprovalRuleView } from '../registry/type-approval-rule';

export type TypeApprovalRuleReadFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'conflict.stale' };

/**
 * `type-approval-rule.read`: whether a new or reactivated certificate type needs a second admin in
 * this Market. On (version 0) until an admin changes it. Rule: key `certification.type.view`, the
 * admin population.
 */
export class TypeApprovalRuleRead extends UseCase<
  Record<string, never>,
  TypeApprovalRuleView,
  TypeApprovalRuleReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.type-approval-rule-read',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_TYPE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegistryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<TypeApprovalRuleView, TypeApprovalRuleReadFailure>> {
    if (adminOf(context, { write: false }) === null) return err({ code: 'access.denied' });
    const { deps } = this;
    return deps.unitOfWork
      .run<TypeApprovalRuleView, never>(
        context.market,
        async () => ok(typeApprovalRuleView(await deps.registry.typeApprovalRule(context.market))),
        { readOnly: true },
      )
      .catch((error: unknown) =>
        registryFailure(context, 'certification.type-approval-rule-read', error),
      );
  }
}
