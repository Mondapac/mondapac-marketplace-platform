import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEO_VIEW } from '../../contracts/permissions';
import {
  viewSiteIcon,
  type SeoImageFailure,
  type SiteIconView,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.view-site-icon`: the icon in force for the SEO tab, key `storefront.seo.view`. */
export class ViewStorefrontSiteIcon extends UseCase<
  Record<string, never>,
  SiteIconView,
  SeoImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-site-icon',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEO_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(context: CallContext) {
    return viewSiteIcon(this.deps, context);
  }
}
