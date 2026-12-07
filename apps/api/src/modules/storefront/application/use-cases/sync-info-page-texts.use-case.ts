import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncInfoPageTexts,
  type PageTranslationFailure,
  type PageTranslationOutcome,
} from '../page-translation-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.sync-info-page-texts`: after an information page is published, its current published words become the page's translatable texts in the languages module (`page.<page>.*`, or `legal.<page>.*` for a legal page, whose translations a second person approves). Re-reads the page, so a late or repeated delivery converges. Rule `system` (storefront's subscriber). */
export class SyncInfoPageTexts extends UseCase<
  { readonly pageId: unknown },
  PageTranslationOutcome,
  PageTranslationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.sync-info-page-texts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly pageId: unknown },
  ): Promise<Result<PageTranslationOutcome, PageTranslationFailure>> {
    return syncInfoPageTexts(this.deps, context, input);
  }
}
