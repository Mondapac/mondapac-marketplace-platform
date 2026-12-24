import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  ContentLanguage,
  ContentLanguages,
} from '../../../../platform/languages/content-languages';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';

export interface BrandLanguagesOutput {
  /** The Market's default language first; Draft, Published and Turned off ones. */
  readonly languages: readonly ContentLanguage[];
}

export type BrandLanguagesFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.languages-unavailable' };

export interface BrandLanguagesDependencies {
  readonly contentLanguages: ContentLanguages;
}

/**
 * `brand.languages` (brands upgrade PR 3.1): the languages the Translations tab lists, from the
 * languages module, never a fixed list. When they cannot be read the answer is
 * `brand.languages-unavailable`, so the page says so and never shows a shorter list as the whole.
 * Rule: the key `catalog.brand.read` and the admin population.
 */
export class BrandLanguages extends UseCase<void, BrandLanguagesOutput, BrandLanguagesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-languages',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandLanguages');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandLanguagesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<BrandLanguagesOutput, BrandLanguagesFailure>> {
    const result = await this.#read(context);
    this.#logger.log({
      msg: 'catalog.brand-languages',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(context: CallContext): Promise<Result<BrandLanguagesOutput, BrandLanguagesFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const languages = await this.deps.contentLanguages.contentLanguages(context);
    return languages === null ? err({ code: 'brand.languages-unavailable' }) : ok({ languages });
  }
}
