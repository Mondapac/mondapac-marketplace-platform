import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_FOOTER_PUBLISH } from '../../contracts/permissions';
import {
  restoreFooterVersion,
  type FooterFailure,
  type FooterAdminView,
} from '../footer/footer-flow';
import type { FooterDependencies } from '../storefront-dependencies';

/** `storefront.restore-footer-version`: A platform admin copies an earlier published footer version into the draft. Key `storefront.footer.publish` (protected). Audited. */
export class RestoreStorefrontFooterVersion extends UseCase<
  unknown,
  FooterAdminView,
  FooterFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.restore-footer-version',
    rule: { kind: 'permissions', allOf: [STOREFRONT_FOOTER_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FooterDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return restoreFooterVersion(this.deps, context, input);
  }
}
