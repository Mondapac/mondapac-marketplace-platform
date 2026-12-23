import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_READ } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { viewTag } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.view-tag`: One tag (the side panel of the Tags list). */
export class ViewBlogTag extends UseCase<
  FlowInput<typeof viewTag>,
  FlowValue<typeof viewTag>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.view-tag',
    rule: { kind: 'permissions', allOf: [BLOG_POST_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof viewTag>) {
    return viewTag(this.deps, context, input);
  }
}
