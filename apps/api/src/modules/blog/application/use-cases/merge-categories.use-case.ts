import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { mergeCategories } from '../taxonomy-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.merge-categories`: Merges categories into one target (one step; versions untouched). */
export class MergeBlogCategories extends UseCase<
  FlowInput<typeof mergeCategories>,
  FlowValue<typeof mergeCategories>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.merge-categories',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof mergeCategories>) {
    return mergeCategories(this.deps, context, input);
  }
}
