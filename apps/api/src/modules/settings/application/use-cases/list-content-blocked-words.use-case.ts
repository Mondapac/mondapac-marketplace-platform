import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { type ContentInput, view } from '../content-access';
import {
  listContentWords,
  type BlockedWordPage,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';

/** `settings.list-content-blocked-words`: one language's words as a super list. */
export class ListContentBlockedWords extends UseCase<
  ContentInput,
  BlockedWordPage,
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = view('settings.list-content-blocked-words');
  protected handle(context: CallContext, input: ContentInput) {
    return listContentWords(this.deps, context, input);
  }
}
