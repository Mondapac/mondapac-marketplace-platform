import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { restoreCategory } from '../taxonomy-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.restore-category`: Restores an archived category. */
export class RestoreBlogCategory extends UseCase<
  FlowInput<typeof restoreCategory>,
  FlowValue<typeof restoreCategory>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.restore-category',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof restoreCategory>) {
    return restoreCategory(this.deps, context, input);
  }
}
