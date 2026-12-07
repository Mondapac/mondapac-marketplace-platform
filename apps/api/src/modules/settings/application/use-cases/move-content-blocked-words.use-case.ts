import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { manage } from '../content-access';
import {
  moveContentWords,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';

/** `settings.move-content-blocked-words`: up to 200 words moved to another category. */
export class MoveContentBlockedWords extends UseCase<
  { readonly ids?: unknown; readonly categoryId?: unknown },
  { readonly moved: number },
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = manage('settings.move-content-blocked-words');
  protected handle(
    context: CallContext,
    input: { readonly ids?: unknown; readonly categoryId?: unknown },
  ) {
    return moveContentWords(this.deps, context, input ?? {});
  }
}
