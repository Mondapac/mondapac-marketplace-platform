import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEO_VIEW } from '../../contracts/permissions';
import {
  readPreviewImage,
  type SeoImageBytes,
  type SeoImageFailure,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-seo-image-preview`: one stored file of an uploaded SEO image for the admin
 * panel's preview, before the picture is saved or chosen. Key `storefront.seo.view`.
 */
export class ViewStorefrontSeoImagePreview extends UseCase<
  { readonly imageId: unknown; readonly size: unknown },
  SeoImageBytes,
  SeoImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-seo-image-preview',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEO_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(
    context: CallContext,
    input: { readonly imageId: unknown; readonly size: unknown },
  ) {
    return readPreviewImage(this.deps, context, input);
  }
}
