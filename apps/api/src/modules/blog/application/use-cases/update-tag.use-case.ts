import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { updateTag } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.update-tag`: Renames a tag: names per language, descriptions, optional new address. */
export class UpdateBlogTag extends UseCase<
  FlowInput<typeof updateTag>,
  FlowValue<typeof updateTag>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.update-tag',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof updateTag>) {
    return updateTag(this.deps, context, input);
  }
}
