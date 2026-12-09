import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { ChangeSetTarget, ChangeSource } from '../../domain/change-set';
import type { AssistantDependencies } from '../assistant-dependencies';
import { changeSourceOf } from '../change-set-flow';

export interface UseChangeSetRowInput {
  readonly changeSetId: unknown;
  readonly target: ChangeSetTarget;
  readonly saved: bigint;
}

/**
 * `assistant.use-seller-change-set-row`: after a seller's save committed, the owning module asks
 * where the saved value came from (design section 10). The change set id is the save's unverified
 * tag; a row of the caller's own open set with that target is used once. Rule:
 * `assistant.seller-assistant.use`; a caller without it, or any failure, is `manual`.
 */
export class UseSellerChangeSetRow extends UseCase<
  UseChangeSetRowInput,
  ChangeSource,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.use-seller-change-set-row',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: UseChangeSetRowInput) {
    return ok(await changeSourceOf(this.deps, context, input));
  }
}
