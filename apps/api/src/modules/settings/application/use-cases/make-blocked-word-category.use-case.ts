import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { manage } from '../content-access';
import {
  makeBlockedWordCategory,
  type BlockedWordCategoryView,
  type ContentWordsDependencies,
  type ContentWordsFailure,
  type MakeCategoryInput,
} from '../content-blocked-words';

/** `settings.make-blocked-word-category`: a new category with its names and actions. */
export class MakeBlockedWordCategory extends UseCase<
  MakeCategoryInput,
  BlockedWordCategoryView,
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = manage('settings.make-blocked-word-category');
  protected handle(context: CallContext, input: MakeCategoryInput) {
    return makeBlockedWordCategory(this.deps, context, input ?? {});
  }
}
