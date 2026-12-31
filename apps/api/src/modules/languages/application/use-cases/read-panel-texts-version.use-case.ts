import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { ownPanel, readPanelTextsVersion } from '../panel-texts-flow';

/** `languages.read-panel-texts-version`: the version of the texts of the reader's own panel, the cheap read before {@link ReadPanelTexts}. Same answers and rule. */
export class ReadPanelTextsVersion extends UseCase<
  { readonly language?: unknown },
  { readonly language: string; readonly version: number } | null,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-panel-texts-version',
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
  ): Promise<
    Result<
      { readonly language: string; readonly version: number } | null,
      { readonly code: 'access.denied' }
    >
  > {
    const surface = ownPanel(context);
    if (surface === null) return err({ code: 'access.denied' });
    return ok(await readPanelTextsVersion(this.deps, context, surface, input ?? {}));
  }
}
