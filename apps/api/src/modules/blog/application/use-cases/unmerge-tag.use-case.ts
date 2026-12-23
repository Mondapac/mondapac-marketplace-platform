import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { unmergeTag } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.unmerge-tag`: Undoes the merge of a tag. */
export class UnmergeBlogTag extends UseCase<
  FlowInput<typeof unmergeTag>,
  FlowValue<typeof unmergeTag>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.unmerge-tag',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof unmergeTag>) {
    return unmergeTag(this.deps, context, input);
  }
}
