import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { unmergeCategory } from '../taxonomy-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.unmerge-category`: Undoes the merge of a category. */
export class UnmergeBlogCategory extends UseCase<
  FlowInput<typeof unmergeCategory>,
  FlowValue<typeof unmergeCategory>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.unmerge-category',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof unmergeCategory>) {
    return unmergeCategory(this.deps, context, input);
  }
}
