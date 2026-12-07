import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { manage } from '../content-access';
import {
  changeBlockedWordCategory,
  type BlockedWordCategoryView,
  type ChangeCategoryInput,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';

/** `settings.change-blocked-word-category`: names, actions, archive (when empty) or restore. */
export class ChangeBlockedWordCategory extends UseCase<
  ChangeCategoryInput,
  BlockedWordCategoryView,
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = manage('settings.change-blocked-word-category');
  protected handle(context: CallContext, input: ChangeCategoryInput) {
    return changeBlockedWordCategory(this.deps, context, input ?? {});
  }
}
