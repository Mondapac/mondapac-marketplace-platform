import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import {
  syncTranslationKeys,
  type KeySyncReport,
  type TranslationsFailure,
} from '../translations-flow';

export type { KeySyncReport } from '../translations-flow';

/** `languages.sync-translation-keys`: the release step. Per hosted Market, under the Market's sync lock and only for a release newer than the recorded one, brings the key catalogue to the build-time manifest: new keys added, a key whose English changed marks its translations Changed, a key that left the code becomes Obsolete with its translations. Nothing is deleted. Rule `system` (worker job). */
export class SyncTranslationKeys extends UseCase<
  Record<string, never>,
  KeySyncReport,
  TranslationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.sync-translation-keys',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<KeySyncReport, TranslationsFailure>> {
    return syncTranslationKeys(this.deps, context);
  }
}
