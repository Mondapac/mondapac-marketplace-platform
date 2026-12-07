import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { type ContentInput, view } from '../content-access';
import {
  testBlockedText,
  type ContentWordsDependencies,
  type ContentWordsFailure,
  type TestTextResult,
} from '../content-blocked-words';

/** `settings.test-blocked-text`: which live words a text holds and what that does per area. */
export class TestBlockedText extends UseCase<ContentInput, TestTextResult, ContentWordsFailure> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = view('settings.test-blocked-text');
  protected handle(context: CallContext, input: ContentInput) {
    return testBlockedText(this.deps, context, input);
  }
}
