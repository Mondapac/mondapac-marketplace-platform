import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { reorderCategories } from '../taxonomy-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.reorder-categories`: Puts one level of the category tree in order, moving categories there from another level. */
export class ReorderBlogCategories extends UseCase<
  FlowInput<typeof reorderCategories>,
  FlowValue<typeof reorderCategories>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.reorder-categories',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof reorderCategories>) {
    return reorderCategories(this.deps, context, input);
  }
}
