import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { duplicatePost } from '../edit-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.duplicate-post`: A new platform draft in the same Market, a full copy of a post. */
export class DuplicateBlogPost extends UseCase<
  FlowInput<typeof duplicatePost>,
  FlowValue<typeof duplicatePost>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.duplicate-post',
    rule: { kind: 'permissions', allOf: [BLOG_POST_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof duplicatePost>) {
    return duplicatePost(this.deps, context, input);
  }
}
