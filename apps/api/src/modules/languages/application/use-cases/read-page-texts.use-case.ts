import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import { readPageTextsOf, type PageTextsView } from '../translations-flow';

export type { PageTextsView } from '../translations-flow';

/** `languages.read-page-texts`: the Reviewed texts of one storefront page (`page.<page>.`), or of up to 8 showcases (`showcase.<id>.`, one read for a page's showcases), in a Published language of the Market. Answers null for the default language, a language that is not Published or a prefix that is not a page's; a legal page has none, it is read in English (the buyer reads the page's English). Rule `anonymous`: published texts are no secret. */
export class ReadPageTexts extends UseCase<
  { readonly language?: unknown; readonly prefix?: unknown; readonly prefixes?: unknown },
  PageTextsView | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-page-texts',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly language?: unknown; readonly prefix?: unknown; readonly prefixes?: unknown },
  ): Promise<Result<PageTextsView | null, never>> {
    return ok(await readPageTextsOf(this.deps, context, input ?? {}));
  }
}
