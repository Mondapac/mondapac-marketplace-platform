import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import {
  flagFixedTexts,
  type FixedTextFlagsDependencies,
  type FixedTextFlagsFailure,
  type FlagFixedTextsInput,
} from '../fixed-text-flags-flow';

/** `languages.flag-fixed-texts`: puts the flag "Needs human review" on every name of one fixed list in a language, after AI drafts were imported there. Refused in acting-as. Rule `permissions [languages.translation.approve]`. */
export class FlagFixedTexts extends UseCase<
  FlagFixedTextsInput,
  { readonly flagged: number },
  FixedTextFlagsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.flag-fixed-texts',
    rule: { kind: 'permissions', allOf: [LANGUAGES_TRANSLATION_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FixedTextFlagsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: FlagFixedTextsInput,
  ): Promise<Result<{ readonly flagged: number }, FixedTextFlagsFailure>> {
    return flagFixedTexts(this.deps, context, input);
  }
}
