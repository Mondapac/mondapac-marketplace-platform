import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type StepUpRefusal,
  type UseCaseGate,
} from '../../../../platform/authz';
import { CERTIFICATION_TYPE_EDIT } from '../../contracts/permissions';
import { CERTIFICATION_TYPE_APPROVAL_RULE_STEP_UP } from '../../contracts/step-up';
import { TypeApprovalRuleChangedAudit } from '../../domain/audit';
import {
  adminOf,
  invalid,
  registryFailure,
  versionIn,
  type RegistryDependencies,
  type ValidationFailure,
} from '../registry/registry.shared';
import { typeApprovalRuleView, type TypeApprovalRuleView } from '../registry/type-approval-rule';

export interface TypeApprovalRuleChangeInput {
  readonly secondAdminRequired: unknown;
  /** The version the admin read; 0 while the rule was never changed. */
  readonly version: unknown;
}

export type TypeApprovalRuleChangeFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'conflict.stale' }
  | StepUpRefusal
  | ValidationFailure;

/**
 * `type-approval-rule.change`: sets the Market's rule "New certificate types need a second admin"
 * (owner decision 24 Dec 2026). Off lets a proposer approve their own new type or reactivation,
 * and nothing else (`approvalMode`). It is certification's own setting, not the `certification`
 * area of the review policy. One unit: the row under the version read, a two-step code spent, and
 * `certification.type-approval-rule.changed`. A save that changes nothing needs no code and leaves
 * no trace. Rule: key `certification.type.edit` (protected), not acting-as.
 */
export class TypeApprovalRuleChange extends UseCase<
  TypeApprovalRuleChangeInput,
  TypeApprovalRuleView,
  TypeApprovalRuleChangeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.type-approval-rule-change',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_TYPE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegistryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TypeApprovalRuleChangeInput,
  ): Promise<Result<TypeApprovalRuleView, TypeApprovalRuleChangeFailure>> {
    const admin = adminOf(context, { write: true });
    if (admin === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const { secondAdminRequired } = input;
    if (typeof secondAdminRequired !== 'boolean') return invalid('secondAdminRequired', 'type');
    const version =
      input.version === 0 ? { ok: true as const, value: 0 } : versionIn(input.version);
    if (!version.ok) return err(version.error);
    const { deps } = this;
    const { market } = context;
    const now = deps.clock.now();
    return deps.unitOfWork
      .run<TypeApprovalRuleView, TypeApprovalRuleChangeFailure>(market, async () => {
        const before = typeApprovalRuleView(await deps.registry.typeApprovalRule(market));
        if (before.version !== version.value) return err({ code: 'conflict.stale' } as const);
        if (before.secondAdminRequired === secondAdminRequired) return ok(before);
        await deps.registry.setTypeApprovalRule(market, {
          secondAdminRequired,
          expectedVersion: before.version,
          updatedByAccountId: admin.accountId,
          updatedAt: now,
        });
        // After the row is locked at the version read, so a lost race never costs the admin a code.
        const spent = await deps.stepUp.consume(context, CERTIFICATION_TYPE_APPROVAL_RULE_STEP_UP);
        if (!spent.ok) return err(spent.error);
        const after = {
          secondAdminRequired,
          version: before.version + 1,
          updatedAt: now,
          updatedByAccountId: admin.accountId,
        };
        await deps.audit.record(
          context,
          TypeApprovalRuleChangedAudit.entry('market', {
            before: { secondAdminRequired: before.secondAdminRequired },
            after: {
              secondAdminRequired,
              version: after.version,
              stepUpSessionId: spent.value.sessionId,
              stepUpVerifiedAt: spent.value.verifiedAt,
            },
          }),
        );
        return ok(typeApprovalRuleView(after));
      })
      .catch((error: unknown) =>
        registryFailure(context, 'certification.type-approval-rule-change', error),
      );
  }
}
