import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import {
  viewFixedTextFlags,
  type FixedTextFlagsDependencies,
  type FixedTextFlagsFailure,
  type FixedTextFlagsView,
} from '../fixed-text-flags-flow';

/** `languages.view-fixed-text-flags`: the names of the fixed lists in one language with the flag "Needs human review", and how many per list. Rule `permissions [languages.language.view]`. */
export class ViewFixedTextFlags extends UseCase<
  { readonly language?: unknown },
  FixedTextFlagsView,
  FixedTextFlagsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-fixed-text-flags',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FixedTextFlagsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown },
  ): Promise<Result<FixedTextFlagsView, FixedTextFlagsFailure>> {
    return viewFixedTextFlags(this.deps, context, input);
  }
}
