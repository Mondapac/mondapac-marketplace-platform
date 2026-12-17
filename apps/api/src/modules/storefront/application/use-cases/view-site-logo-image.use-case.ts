import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readLogoImage,
  type LogoImageBytes,
  type SiteLogoFailure,
} from '../site-logo/site-logo-flow';
import type { SiteLogoDependencies } from '../storefront-dependencies';

/** `storefront.view-site-logo-image`: the bytes of one rendition of a site logo picture of the request's Market, with no session. The id is unguessable and the key is read from the stored rendition row, never built from the request. */
export class ViewStorefrontLogoImage extends UseCase<
  { readonly imageId: unknown; readonly size: unknown },
  LogoImageBytes,
  SiteLogoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-site-logo-image',
    rule: { kind: 'anonymous' },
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
