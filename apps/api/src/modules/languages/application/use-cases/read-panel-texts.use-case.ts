import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { ownPanel, readPanelTexts } from '../panel-texts-flow';
import type { TranslationCatalogueView } from '../translations-flow';

/** `languages.read-panel-texts`: the Reviewed texts of the reader's own panel in a language published there, with their version; null otherwise (the reader sees English). The panel is the signed-in user's, never one a request names. Rule `own-resources`, also while a seller is not approved: the panel is open to them. */
export class ReadPanelTexts extends UseCase<
  { readonly language?: unknown },
  TranslationCatalogueView | null,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-panel-texts',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
    // The words of the panel, no data of the store (ADR-0088).
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PanelLanguagesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly language?: unknown },
  ): Promise<Result<TranslationCatalogueView | null, { readonly code: 'access.denied' }>> {
    const surface = ownPanel(context);
    if (surface === null) return err({ code: 'access.denied' });
    return ok(await readPanelTexts(this.deps, context, surface, input ?? {}, false));
  }
}
