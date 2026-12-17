import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEO_EDIT } from '../../contracts/permissions';
import {
  uploadSiteIcon,
  type SeoImageFailure,
  type SeoImageUploadView,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.upload-site-icon`: a new site icon that takes effect at once, key `storefront.seo.edit`. */
export class UploadStorefrontSiteIcon extends UseCase<
  unknown,
  SeoImageUploadView,
  SeoImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.upload-site-icon',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEO_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(context: CallContext, input: unknown) {
    return uploadSiteIcon(this.deps, context, input);
  }
}
