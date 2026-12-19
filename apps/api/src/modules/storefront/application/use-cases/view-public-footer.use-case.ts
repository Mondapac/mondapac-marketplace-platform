import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewPublicFooter, type FooterFailure, type PublicFooterView } from '../footer/footer-flow';
import type { FooterDependencies } from '../storefront-dependencies';

/** `storefront.view-public-footer`: What the buyer site draws as its footer, with no session: the published footer (or the built-in one), hidden and not-live links left out, texts in the asked language where reviewed. */
export class ViewPublicStorefrontFooter extends UseCase<
  { readonly language?: unknown },
  PublicFooterView,
  FooterFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-public-footer',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FooterDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly language?: unknown }) {
    return viewPublicFooter(this.deps, context, input);
  }
}
