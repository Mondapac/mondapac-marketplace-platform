import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { deleteTags } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.delete-tags`: The bulk Delete of the Tags list, with the skipped tags and why. */
export class DeleteBlogTags extends UseCase<
  FlowInput<typeof deleteTags>,
  FlowValue<typeof deleteTags>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.delete-tags',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof deleteTags>) {
    return deleteTags(this.deps, context, input);
  }
}
