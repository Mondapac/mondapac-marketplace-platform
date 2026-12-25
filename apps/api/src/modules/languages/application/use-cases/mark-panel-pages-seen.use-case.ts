import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import type { LanguagesFailure } from '../languages-flow';
import type { PanelLanguagesDependencies } from '../panel-languages-dependencies';
import { markPanelPagesSeen, type PanelLanguageView } from '../panel-languages-flow';

/** `languages.mark-panel-pages-seen`: an admin ticks, or takes back, that they looked at a panel's pages in a language. Audited; refused in acting-as and while the language is published there. Rule `permissions [languages.language.manage]` (protected). */
export class MarkPanelPagesSeen extends UseCase<
  {
    readonly language?: unknown;
    readonly surface?: unknown;
    readonly seen?: unknown;
    readonly expectedVersion?: unknown;
  },
  PanelLanguageView,
  LanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.mark-panel-pages-seen',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PanelLanguagesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: {
      readonly language?: unknown;
      readonly surface?: unknown;
      readonly seen?: unknown;
      readonly expectedVersion?: unknown;
    },
  ): Promise<Result<PanelLanguageView, LanguagesFailure>> {
    return markPanelPagesSeen(this.deps, context, input ?? {});
  }
}
