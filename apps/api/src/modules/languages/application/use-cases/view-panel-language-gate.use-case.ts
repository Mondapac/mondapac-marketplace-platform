import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import type { LanguagesFailure } from '../languages-flow';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { viewPanelLanguageGate, type PanelLanguageGateView } from '../panel-languages-flow';

export type { PanelLanguageGateView } from '../panel-languages-flow';

/** `languages.view-panel-language-gate`: the publish gate of an added language on one panel: its texts, the sensitive ones among them, and whether a person looked at the pages. Rule `permissions [languages.language.view]`. */
export class ViewPanelLanguageGate extends UseCase<
  { readonly language?: unknown; readonly surface?: unknown },
  PanelLanguageGateView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.view-panel-language-gate',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PanelLanguagesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown; readonly surface?: unknown },
  ): Promise<Result<PanelLanguageGateView, LanguagesFailure>> {
    return viewPanelLanguageGate(this.deps, context, input ?? {});
  }
}
