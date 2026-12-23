import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { viewPublicCategory } from '../public-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.view-public-category`: One category page of the site by address: a category on the site, or where an old or merged address lives now. */
export class ViewPublicBlogCategory extends UseCase<
  FlowInput<typeof viewPublicCategory>,
  FlowValue<typeof viewPublicCategory>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.view-public-category',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof viewPublicCategory>) {
    return viewPublicCategory(this.deps, context, input);
  }
}
