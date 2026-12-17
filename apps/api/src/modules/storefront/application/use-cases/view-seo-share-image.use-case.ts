import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readShareImage,
  type SeoImageBytes,
  type SeoImageFailure,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.view-seo-share-image`: the share picture bytes, with no session (crawlers and chat apps fetch it). */
export class ViewStorefrontSeoShareImage extends UseCase<
  { readonly imageId: unknown },
  SeoImageBytes,
  SeoImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-seo-share-image',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(context: CallContext, input: { readonly imageId: unknown }) {
    return readShareImage(this.deps, context, input);
  }
}
