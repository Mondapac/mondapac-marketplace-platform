import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { type ContentInput, view } from '../content-access';
import {
  countContentWords,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';
import type { BlockedWordView } from '../../domain/blocked-word-list';

/** `settings.count-content-blocked-words`: the counts of the views for the filters on show. */
export class CountContentBlockedWords extends UseCase<
  ContentInput,
  { readonly counts: Readonly<Record<BlockedWordView, number>> },
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = view('settings.count-content-blocked-words');
  protected handle(context: CallContext, input: ContentInput) {
    return countContentWords(this.deps, context, input);
  }
}
