import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { archiveCategory } from '../taxonomy-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.archive-category`: Archives a category in use that has no successor. */
export class ArchiveBlogCategory extends UseCase<
  FlowInput<typeof archiveCategory>,
  FlowValue<typeof archiveCategory>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.archive-category',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof archiveCategory>) {
    return archiveCategory(this.deps, context, input);
  }
}
