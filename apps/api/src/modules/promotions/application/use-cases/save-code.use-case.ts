import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { saveCode, type SaveCodeAnswer, type SaveCodeInput } from '../saved-code-flow';

export type { SaveCodeAnswer };

/** `promotions.save-code`: a customer adds a code to their own account. Rule `own-resources` (customers only). */
export class SaveCode extends UseCase<SaveCodeInput, SaveCodeAnswer, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.save-code',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SaveCodeInput,
  ): Promise<Result<SaveCodeAnswer, PromotionsFailure>> {
    return saveCode(this.deps, context, input);
  }
}
