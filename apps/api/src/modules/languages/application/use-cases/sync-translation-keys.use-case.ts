import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import { judgeStoredClaims } from '../claim-rejudge-flow';
import {
  syncTranslationKeys,
  type KeySyncReport,
  type TranslationsFailure,
} from '../translations-flow';

export type { KeySyncReport } from '../translations-flow';

/** `languages.sync-translation-keys`: the release step. Per hosted Market, under the Market's sync lock and only for a release newer than the recorded one, brings the key catalogue to the build-time manifest: new keys added, a key whose English changed marks its translations Changed, a key that left the code becomes Obsolete with its translations. Nothing is deleted. Then the release's claim words judge the stored texts again. Rule `system` (worker job). */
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

  protected async handle(
    context: CallContext,
  ): Promise<Result<KeySyncReport, TranslationsFailure>> {
    const synced = await syncTranslationKeys(this.deps, context);
    // After the keys: a text is judged beside the English of the running release.
    if (synced.ok) await judgeStoredClaims(this.deps, context);
    return synced;
  }
}
