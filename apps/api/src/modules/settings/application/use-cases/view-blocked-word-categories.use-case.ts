import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { view } from '../content-access';
import {
  viewBlockedWordCategories,
  type BlockedWordCategoryView,
  type ContentWordsDependencies,
  type ContentWordsFailure,
} from '../content-blocked-words';

/** `settings.view-blocked-word-categories`: the categories, their actions and word counts. */
export class ViewBlockedWordCategories extends UseCase<
  Record<string, never>,
  readonly BlockedWordCategoryView[],
  ContentWordsFailure
> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: ContentWordsDependencies,
  ) {
    super(gate);
  }
  static override readonly access = view('settings.view-blocked-word-categories');
  protected handle(context: CallContext) {
    return viewBlockedWordCategories(this.deps, context);
  }
}
