import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_READ } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { similarTags } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.similar-tags`: Tags that look like a name (the duplicate warning). */
export class FindSimilarBlogTags extends UseCase<
  FlowInput<typeof similarTags>,
  FlowValue<typeof similarTags>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.similar-tags',
    rule: { kind: 'permissions', allOf: [BLOG_POST_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof similarTags>) {
    return similarTags(this.deps, context, input);
  }
}
