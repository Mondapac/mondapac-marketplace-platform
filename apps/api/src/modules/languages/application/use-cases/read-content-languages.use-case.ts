import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ContentLanguage } from '../../../../platform/languages/content-languages';
import type { MarketLocales } from '../../../../platform/languages/market-locales';
import type { LanguagesDependencies } from '../languages-dependencies';
import { contentLanguagesOf, viewMarketLanguages } from '../languages-flow';

export type ReadContentLanguagesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface ReadContentLanguagesDependencies extends Pick<
  LanguagesDependencies,
  'unitOfWork' | 'languages' | 'defaults'
> {
  /** What texts may be written in now, as every text check of the API asks it. */
  readonly locales: Pick<MarketLocales, 'writable'>;
}

/**
 * `languages.read-content-languages`: every language of the Market (Draft, Published and Turned
 * off) with its names, direction and state, for another module's admin page that keeps a text per
 * language (brands upgrade PR 3.1). A language the Market file lists without a row is a Draft. A
 * store that cannot be read is `access.unavailable`, never a shorter list. Rule `own-resources`,
 * narrowed here to a signed-in admin: it holds no key of its own, because the asking module checks
 * its key first (`catalog.brand.read` for the brand page).
 */
export class ReadContentLanguages extends UseCase<
  void,
  readonly ContentLanguage[],
  ReadContentLanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-content-languages',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ReadContentLanguages');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadContentLanguagesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly ContentLanguage[], ReadContentLanguagesFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    try {
      const read = await viewMarketLanguages(this.deps, context);
      if (read.ok) {
        return ok(contentLanguagesOf(read.value.languages, this.deps.locales.writable(market)));
      }
    } catch {
      // Answered below, like a read the unit refused.
    }
    this.#logger.warn({
      msg: 'languages.content-languages-unavailable',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}
