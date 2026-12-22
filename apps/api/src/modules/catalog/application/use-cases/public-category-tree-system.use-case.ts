import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readPublicCategoryTree,
  type PublicCategoryTreeAnswer,
  type PublicCategoryTreeDependencies,
  type PublicCategoryTreeFailure,
  type PublicCategoryTreeInput,
} from './public-category-tree.use-case';

/**
 * `catalog.public-category-tree-system`: the same public category tree for the system actor
 * (search's showcase health job checks category showcases; the `anonymous` rule never admits the
 * system actor). Same read, same answer. In-process only, never over HTTP.
 */
export class PublicCategoryTreeSystemQuery extends UseCase<
  PublicCategoryTreeInput,
  PublicCategoryTreeAnswer,
  PublicCategoryTreeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.public-category-tree-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicCategoryTreeDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: PublicCategoryTreeInput,
  ): Promise<Result<PublicCategoryTreeAnswer, PublicCategoryTreeFailure>> {
    return readPublicCategoryTree(this.deps, context, input);
  }
}
