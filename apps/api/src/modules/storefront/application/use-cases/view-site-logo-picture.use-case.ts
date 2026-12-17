import type { CallContext } from '@mondapac/shared-kernel';
import { STOREFRONT_APPEARANCE_VIEW } from '../../contracts/permissions';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readLogoImage,
  type LogoImageBytes,
  type SiteLogoFailure,
} from '../site-logo/site-logo-flow';
import type { SiteLogoDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-site-logo-picture`: the bytes of one rendition of a site logo picture, for the admin tab's
 * preview of a picture that is not yet shown to buyers (a fresh upload). Key `storefront.appearance.view`.
 */
export class ViewStorefrontLogoPicture extends UseCase<
  { readonly imageId: unknown; readonly size: unknown },
  LogoImageBytes,
  SiteLogoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-site-logo-picture',
    rule: { kind: 'permissions', allOf: [STOREFRONT_APPEARANCE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteLogoDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly imageId: unknown; readonly size: unknown },
  ) {
    return readLogoImage(this.deps, context, input);
  }
}
