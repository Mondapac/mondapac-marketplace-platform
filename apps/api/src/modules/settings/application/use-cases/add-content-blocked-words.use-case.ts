import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { manage } from '../content-access';
import {
  addContentWords,
  type AddContentWordsInput,
  type AddedContentWords,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';

/** `settings.add-content-blocked-words`: 1 to 50 words to a language, in a category. */
export class AddContentBlockedWords extends UseCase<
  AddContentWordsInput,
  AddedContentWords,
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = manage('settings.add-content-blocked-words');
  protected handle(context: CallContext, input: AddContentWordsInput) {
    return addContentWords(this.deps, context, input ?? {});
  }
}
