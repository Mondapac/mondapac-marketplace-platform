import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEO_EDIT } from '../../contracts/permissions';
import {
  uploadShareImage,
  type SeoImageFailure,
  type SeoImageUploadView,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.upload-seo-share-image`: the default share picture, key `storefront.seo.edit`. */
export class UploadStorefrontSeoShareImage extends UseCase<
  unknown,
  SeoImageUploadView,
  SeoImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.upload-seo-share-image',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEO_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(context: CallContext, input: unknown) {
    return uploadShareImage(this.deps, context, input);
  }
}
