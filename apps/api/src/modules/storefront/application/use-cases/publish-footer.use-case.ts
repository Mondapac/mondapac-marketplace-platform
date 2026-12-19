import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_FOOTER_PUBLISH } from '../../contracts/permissions';
import { publishFooter, type FooterFailure, type FooterAdminView } from '../footer/footer-flow';
import type { FooterDependencies } from '../storefront-dependencies';

/** `storefront.publish-footer`: A platform admin publishes the footer draft they reviewed (`expectedVersion`); buyers see it from now on and its texts go to translation. Key `storefront.footer.publish` (protected). Audited. */
export class PublishStorefrontFooter extends UseCase<unknown, FooterAdminView, FooterFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.publish-footer',
    rule: { kind: 'permissions', allOf: [STOREFRONT_FOOTER_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FooterDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return publishFooter(this.deps, context, input);
  }
}
