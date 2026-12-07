import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  syncPageTexts,
  type PageSyncReport,
  type PageTextsInput,
  type TranslationsFailure,
} from '../translations-flow';

export type { PageSyncReport, PageTextsInput } from '../translations-flow';

/** `languages.sync-page-texts`: storefront's page sync. Under the Market's key-sync lock, the `page` keys under one page's prefix become exactly the page's published texts: new texts added, a text whose English changed marks its translations Changed, a text gone from the page becomes Obsolete with its translations. Nothing is deleted and no code key is touched; the same texts again change nothing. Rule `system` (storefront's subscriber). */
export class SyncPageTexts extends UseCase<PageTextsInput, PageSyncReport, TranslationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.sync-page-texts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: PageTextsInput,
  ): Promise<Result<PageSyncReport, TranslationsFailure>> {
    return syncPageTexts(this.deps, context, input);
  }
}
