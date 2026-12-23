import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { readPublicMedia } from '../media-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/**
 * `blog.view-public-image`: The bytes of one rendition of a blog picture for the buyer site, only
 * while the picture is the cover or an image block of the live version of a published post.
 */
export class ViewPublicBlogImage extends UseCase<
  FlowInput<typeof readPublicMedia>,
  FlowValue<typeof readPublicMedia>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.view-public-image',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof readPublicMedia>) {
    return readPublicMedia(this.deps, context, input);
  }
}
