import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { listLinked } from '../public-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/**
 * `blog.view-linked-posts`: "From the blog" on a product or brand page, the newest live posts that
 * link it (at most three).
 */
export class ListLinkedBlogPosts extends UseCase<
  FlowInput<typeof listLinked>,
  FlowValue<typeof listLinked>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.view-linked-posts',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof listLinked>) {
    return listLinked(this.deps, context, input);
  }
}
