import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { manage } from '../content-access';
import {
  removeContentWords,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';

/** `settings.remove-content-blocked-words`: up to 200 words removed at once. */
export class RemoveContentBlockedWords extends UseCase<
  { readonly ids?: unknown },
  { readonly removed: number },
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = manage('settings.remove-content-blocked-words');
  protected handle(context: CallContext, input: { readonly ids?: unknown }) {
    return removeContentWords(this.deps, context, input ?? {});
  }
}
