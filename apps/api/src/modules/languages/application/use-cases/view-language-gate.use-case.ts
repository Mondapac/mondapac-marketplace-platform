import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import {
  viewLanguageGate,
  type GateDependencies,
  type GateFailure,
  type LanguageGateView,
} from '../gate-flow';

export type { LanguageGateView } from '../gate-flow';

/** `languages.view-language-gate`: the publish gate of one language the Market has added (design 5.2): the six checks with their progress, the fixed lists per list, the lawyer's sign-off of the English legal pages (one for the Market) and which page's English voided it, and the native reviewer's sign-off. Rule `permissions [languages.language.view]`. */
export class ViewLanguageGate extends UseCase<
  { readonly language?: unknown },
  LanguageGateView,
  GateFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-language-gate',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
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
  ): Promise<Result<LanguageGateView, GateFailure>> {
    return viewLanguageGate(this.deps, context, input ?? {});
  }
}
