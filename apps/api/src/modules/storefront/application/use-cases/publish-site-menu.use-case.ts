import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_NAVIGATION_APPROVE } from '../../contracts/permissions';
import {
  publishSiteMenu,
  type SiteMenuAdminView,
  type SiteMenuFailure,
} from '../site-menu/site-menu-flow';
import type { SiteMenuChange } from '../site-menu/site-menu-inputs';
import type { SiteMenuDependencies } from '../storefront-dependencies';

/** `storefront.publish-site-menu`: A platform admin publishes the draft of one site menu they reviewed (`expectedVersion`); the other menu does not change. Audited. Key `storefront.navigation.approve` (protected). */
export class PublishStorefrontSiteMenu extends UseCase<
  SiteMenuChange,
  SiteMenuAdminView,
  SiteMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.publish-site-menu',
    rule: { kind: 'permissions', allOf: [STOREFRONT_NAVIGATION_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SiteMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SiteMenuChange) {
    return publishSiteMenu(this.deps, context, input.menu, input.body);
  }
}
