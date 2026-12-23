import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_READ } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { listTags } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.list-tags`: The Tags super list: search, chips, sort, pages. */
export class ListBlogTags extends UseCase<
  FlowInput<typeof listTags>,
  FlowValue<typeof listTags>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.list-tags',
    rule: { kind: 'permissions', allOf: [BLOG_POST_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof listTags>) {
    return listTags(this.deps, context, input);
  }
}
