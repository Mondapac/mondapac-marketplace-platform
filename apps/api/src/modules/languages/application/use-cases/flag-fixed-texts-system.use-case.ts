import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  flagFixedTextRefs,
  type FixedTextFlagsDependencies,
  type FixedTextFlagsFailure,
} from '../fixed-text-flags-flow';

/** `languages.flag-fixed-texts-system`: a load of AI drafts flags the names it has just written, by ref. Rule `system`. */
export class FlagFixedTextsSystem extends UseCase<
  { readonly language: string; readonly refs: readonly string[] },
  { readonly flagged: number; readonly unknown: readonly string[] },
  FixedTextFlagsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.flag-fixed-texts-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FixedTextFlagsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language: string; readonly refs: readonly string[] },
  ): Promise<
    Result<{ readonly flagged: number; readonly unknown: readonly string[] }, FixedTextFlagsFailure>
  > {
    return flagFixedTextRefs(this.deps, context, input);
  }
}
