import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEO_EDIT } from '../../contracts/permissions';
import {
  removeSiteIcon,
  type SeoImageFailure,
  type SiteIconView,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.remove-site-icon`: back to the leaf icon, key `storefront.seo.edit`. */
export class RemoveStorefrontSiteIcon extends UseCase<
  Record<string, never>,
  SiteIconView,
  SeoImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.remove-site-icon',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEO_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(context: CallContext) {
    return removeSiteIcon(this.deps, context);
  }
}
