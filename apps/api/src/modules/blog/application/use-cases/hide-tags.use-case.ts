import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { setTagsHidden } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.hide-tags`: The Hidden switch of one tag or many. */
export class HideBlogTags extends UseCase<
  FlowInput<typeof setTagsHidden>,
  FlowValue<typeof setTagsHidden>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.hide-tags',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof setTagsHidden>) {
    return setTagsHidden(this.deps, context, input);
  }
}
