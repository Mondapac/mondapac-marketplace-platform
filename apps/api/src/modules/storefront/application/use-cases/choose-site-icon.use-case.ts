import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEO_EDIT } from '../../contracts/permissions';
import {
  chooseSiteIcon,
  type SeoImageFailure,
  type SiteIconView,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.choose-site-icon`: which uploaded icon is the site icon, or none (the leaf icon), key `storefront.seo.edit`. */
export class ChooseStorefrontSiteIcon extends UseCase<unknown, SiteIconView, SeoImageFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.choose-site-icon',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEO_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(context: CallContext, input: unknown) {
    return chooseSiteIcon(this.deps, context, input);
  }
}
