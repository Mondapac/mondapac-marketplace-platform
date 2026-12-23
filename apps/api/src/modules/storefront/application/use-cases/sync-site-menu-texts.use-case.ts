import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncSiteMenuTexts,
  type SiteMenuTextsFailure,
  type SiteMenuTextsOutcome,
} from '../site-menu/public-site-menu-flow';
import type { PublicSiteMenuDependencies } from '../storefront-dependencies';

/** `storefront.sync-site-menu-texts`: after the left menu or the Browse menu is published (or the older navigation page that holds them is approved), the labels admins wrote in what buyers see become translatable texts of the languages module (`page.sm-left.*`, `page.sm-browse.*`). Re-reads both menus, so a late or repeated delivery converges. Rule `system` (storefront's subscriber). */
export class SyncStorefrontSiteMenuTexts extends UseCase<
  undefined,
  SiteMenuTextsOutcome,
  SiteMenuTextsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.sync-site-menu-texts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicSiteMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return syncSiteMenuTexts(this.deps, context);
  }
}
