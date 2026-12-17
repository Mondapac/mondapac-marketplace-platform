import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_APPEARANCE_MANAGE } from '../../contracts/permissions';
import {
  uploadLogoImage,
  type LogoImageView,
  type SiteLogoFailure,
} from '../site-logo/site-logo-flow';
import type { SiteLogoDependencies } from '../storefront-dependencies';

/** `storefront.upload-site-logo-image`: an admin uploads one site logo picture for a slot (main, mark or footer). Key `storefront.appearance.manage`, admin population. The picture is decoded and written again as metadata-free PNG, WebP and AVIF; the upload is not kept. Audited. */
export class UploadStorefrontLogoImage extends UseCase<unknown, LogoImageView, SiteLogoFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.upload-site-logo-image',
    rule: { kind: 'permissions', allOf: [STOREFRONT_APPEARANCE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteLogoDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return uploadLogoImage(this.deps, context, input);
  }
}
