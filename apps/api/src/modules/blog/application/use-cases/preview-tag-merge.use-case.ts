import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_READ } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { previewTagMerge } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.preview-tag-merge`: What a merge of tags would give (the merge dialog). */
export class PreviewBlogTagMerge extends UseCase<
  FlowInput<typeof previewTagMerge>,
  FlowValue<typeof previewTagMerge>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.preview-tag-merge',
    rule: { kind: 'permissions', allOf: [BLOG_POST_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof previewTagMerge>) {
    return previewTagMerge(this.deps, context, input);
  }
}
