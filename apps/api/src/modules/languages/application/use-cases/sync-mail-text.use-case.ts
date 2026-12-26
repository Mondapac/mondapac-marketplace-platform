import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncMailText,
  type MailTextSyncFailure,
  type MailTextSyncInput,
  type MailTextSyncReport,
} from '../mail-text-sync-flow';
import type { TranslationsDependencies } from '../translations-dependencies';

/** `languages.sync-mail-text`: the keys of one mail follow its text in force (email texts plan PR 1.3). Under the Market's key-sync lock: the parts an admin may write take over the words, the code's own English is kept beside them, and the translations become Changed or, after small fixes alone, go on with the new words. An older revision than the followed one changes nothing. Rule `system` (the subscriber and the daily job of `notifications`). */
export class SyncMailText extends UseCase<
  MailTextSyncInput,
  MailTextSyncReport,
  MailTextSyncFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.sync-mail-text',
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
    input: MailTextSyncInput,
  ): Promise<Result<MailTextSyncReport, MailTextSyncFailure>> {
    return syncMailText(this.deps, context, input);
  }
}
