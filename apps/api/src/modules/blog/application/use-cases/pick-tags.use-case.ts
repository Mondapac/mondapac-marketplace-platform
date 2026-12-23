import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_READ } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { pickTags } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.pick-tags`: The post editor's tag picker: server search, exact name, similar names. */
export class PickBlogTags extends UseCase<
  FlowInput<typeof pickTags>,
  FlowValue<typeof pickTags>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.pick-tags',
    rule: { kind: 'permissions', allOf: [BLOG_POST_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof pickTags>) {
    return pickTags(this.deps, context, input);
  }
}
