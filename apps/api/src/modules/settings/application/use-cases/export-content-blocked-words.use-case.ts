import type { CallContext } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../../platform/list-export';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { type ContentInput, view } from '../content-access';
import {
  exportContentWords,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';

/** `settings.export-content-blocked-words`: the list (or chosen rows) as CSV or XLSX. */
export class ExportContentBlockedWords extends UseCase<
  ContentInput,
  ExportFile,
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = view('settings.export-content-blocked-words');
  protected handle(context: CallContext, input: ContentInput) {
    return exportContentWords(this.deps, context, input);
  }
}
