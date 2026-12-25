import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { Panel } from '@mondapac/translation-kit';
import { surfaceOfPanel } from '../../domain/surfaces';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { readPanelLanguages } from '../panel-languages-flow';

/** `languages.read-panel-languages`: the languages the users of a panel may choose: English, then those published on that panel; English alone when the store cannot be read. Rule `anonymous`: the sign-in page offers them. */
export class ReadPanelLanguages extends UseCase<
  { readonly panel: Panel },
  readonly string[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-panel-languages',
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
    input: { readonly panel: Panel },
  ): Promise<Result<readonly string[], never>> {
    return ok(await readPanelLanguages(this.deps, context, surfaceOfPanel(input.panel)));
  }
}
