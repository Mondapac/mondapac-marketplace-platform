import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import {
  viewTurnOffImpact,
  type GateDependencies,
  type GateFailure,
  type TurnOffImpact,
} from '../gate-flow';

export type { TurnOffImpact } from '../gate-flow';

/** `languages.view-turn-off-impact`: how many active buyers keep the language on their profile, for the Turn off dialog (design 5.3, "N buyers will see English"). A count only; null when it could not be read. Rule `permissions [languages.language.manage]`. */
export class ViewTurnOffImpact extends UseCase<
  { readonly language?: unknown },
  TurnOffImpact,
  GateFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-turn-off-impact',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: GateDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown },
  ): Promise<Result<TurnOffImpact, GateFailure>> {
    return viewTurnOffImpact(this.deps, context, input ?? {});
  }
}
