import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LanguagesDependencies } from '../languages-dependencies';
import { readMarketLanguages } from '../languages-flow';

export interface ReadMarketLanguagesInput {
  /** `published`: what buyers may choose; `writable`: Draft and Published, to write texts in. */
  readonly scope: 'published' | 'writable';
}

/**
 * `languages.read-market-languages`: the facade's read for other modules' ports (identity's
 * profile language, sellers' area names). The default language first, then the Published ones
 * (or the Draft and Published ones). Never fails: a store that cannot be read answers the default
 * language alone (the safe value, ADR-0057 decision 6). Rule `anonymous`: the Market's languages
 * are no secret, and any caller of a request may ask.
 */
export class ReadMarketLanguages extends UseCase<
  ReadMarketLanguagesInput,
  readonly string[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-market-languages',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LanguagesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReadMarketLanguagesInput,
  ): Promise<Result<readonly string[], never>> {
    const states =
      input.scope === 'writable' ? (['draft', 'published'] as const) : (['published'] as const);
    return ok(await readMarketLanguages(this.deps, context, states));
  }
}
