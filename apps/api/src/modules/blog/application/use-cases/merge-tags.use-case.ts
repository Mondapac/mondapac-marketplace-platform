import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_TAXONOMY_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { mergeTags } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.merge-tags`: Merges tags into one target (one step; versions untouched). */
export class MergeBlogTags extends UseCase<
  FlowInput<typeof mergeTags>,
  FlowValue<typeof mergeTags>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.merge-tags',
    rule: { kind: 'permissions', allOf: [BLOG_TAXONOMY_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof mergeTags>) {
    return mergeTags(this.deps, context, input);
  }
}
