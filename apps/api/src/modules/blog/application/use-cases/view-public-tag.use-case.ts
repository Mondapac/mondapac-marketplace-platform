import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { viewPublicTag } from '../public-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.view-public-tag`: One tag page of the site by address: a tag on the site, or where an old or merged address lives now. */
export class ViewPublicBlogTag extends UseCase<
  FlowInput<typeof viewPublicTag>,
  FlowValue<typeof viewPublicTag>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.view-public-tag',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof viewPublicTag>) {
    return viewPublicTag(this.deps, context, input);
  }
}
