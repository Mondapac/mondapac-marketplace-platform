import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PagePreviewRead } from '../../contracts/storefront.facade';
import { redeemPagePreview, type PagePreviewDependencies } from '../page-preview-flow';

/**
 * `storefront.redeem-page-preview`: the buyer site's server spends a page preview link and reads
 * the version it was made for (rule `anonymous`: the token is the only credential, and it is spent
 * by this first read). In-process only, through the facade: search draws the page's showcases
 * and answers the site (`POST search/page-preview`).
 */
export class RedeemStorefrontPagePreview extends UseCase<
  { readonly token?: unknown },
  PagePreviewRead,
  { readonly code: 'storefront.preview-invalid' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.redeem-page-preview',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PagePreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly token?: unknown }) {
    return redeemPagePreview(this.deps, context, input);
  }
}
