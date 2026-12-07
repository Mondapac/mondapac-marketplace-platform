import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { manage } from '../content-access';
import {
  importContentWords,
  type ContentWordsDependencies,
  type ContentWordsFailure,
  type ImportContentWordsInput,
  type ImportContentWordsReport,
} from '../content-blocked-words';

/** `settings.import-content-blocked-words`: the language's sheet of an XLSX, or only a check. */
export class ImportContentBlockedWords extends UseCase<
  ImportContentWordsInput,
  ImportContentWordsReport,
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = manage('settings.import-content-blocked-words');
  protected handle(context: CallContext, input: ImportContentWordsInput) {
    return importContentWords(this.deps, context, input ?? {});
  }
}
