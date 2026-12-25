import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { Panel } from '@mondapac/translation-kit';
import { surfaceOfPanel } from '../../domain/surfaces';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { readPanelTexts } from '../panel-texts-flow';
import type { TranslationCatalogueView } from '../translations-flow';

/** `languages.read-panel-sign-in-texts`: the Reviewed texts of a panel's pages before sign-in, from the closed list of `domain/panel-sign-in.ts`, in a language published on that panel; else null. Rule `anonymous`: no other panel text is public. */
export class ReadPanelSignInTexts extends UseCase<
  { readonly panel: Panel; readonly language?: unknown },
  TranslationCatalogueView | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-panel-sign-in-texts',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PanelLanguagesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly panel: Panel; readonly language?: unknown },
  ): Promise<Result<TranslationCatalogueView | null, never>> {
    return ok(await readPanelTexts(this.deps, context, surfaceOfPanel(input.panel), input, true));
  }
}
