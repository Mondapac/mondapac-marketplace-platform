import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { createTagInline } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.create-tag-inline`: Creates a tag from the post editor: any writer (john, Q2), audited with source "editor". */
export class CreateBlogTagInline extends UseCase<
  FlowInput<typeof createTagInline>,
  FlowValue<typeof createTagInline>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.create-tag-inline',
    rule: { kind: 'permissions', allOf: [BLOG_POST_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof createTagInline>) {
    return createTagInline(this.deps, context, input);
  }
}
