import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { showCategory } from '../taxonomy-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.show-category`: Switches a category's "Shown on site" at once. */
export class ShowBlogCategory extends UseCase<
  FlowInput<typeof showCategory>,
  FlowValue<typeof showCategory>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.show-category',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof showCategory>) {
    return showCategory(this.deps, context, input);
  }
}
