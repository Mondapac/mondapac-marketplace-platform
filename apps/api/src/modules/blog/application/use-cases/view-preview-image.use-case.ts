import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BlogFailure } from '../failures';
import type { MediaBytes } from '../media-flow';
import { readPreviewImage, type PostPreviewDependencies } from '../preview-flow';

type Input = {
  readonly preview: unknown;
  readonly key: unknown;
  readonly media: unknown;
  readonly size: unknown;
};

/**
 * `blog.view-preview-image`: the bytes of one rendition of a picture of a previewed version (rule
 * `anonymous`: the picture key a spent preview link minted is the credential, for that version's
 * pictures only and for an hour; blog upgrade PR 4.5).
 */
export class ViewBlogPreviewImage extends UseCase<Input, MediaBytes, BlogFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.view-preview-image',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PostPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return readPreviewImage(this.deps, context, input);
  }
}
