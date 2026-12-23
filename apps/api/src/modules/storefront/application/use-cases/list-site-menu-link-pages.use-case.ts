import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_NAVIGATION_EDIT } from '../../contracts/permissions';
import {
  listMenuPages,
  type MegaMenuFailure,
  type MenuPageChoicesView,
} from '../mega-menu/mega-menu-flow';
import { closedInput } from '../versioned-input';
import type { LinkPagesDependencies } from '../storefront-dependencies';

/** `storefront.list-site-menu-link-pages`: The pages an entry of a site menu may go to, for the picker: the read of `storefront.list-link-pages` for the editors of these menus. Needs edit, not read: it names unpublished landing pages. It has no `use`: which pages a mega menu may be given to is not theirs. Key `storefront.navigation.edit`. */
export class ListStorefrontSiteMenuLinkPages extends UseCase<
  unknown,
  MenuPageChoicesView,
  MegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-site-menu-link-pages',
    rule: { kind: 'permissions', allOf: [STOREFRONT_NAVIGATION_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LinkPagesDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    const closed = closedInput(input ?? {}, ['q', 'ids', 'page', 'pageSize']);
    if (Array.isArray(closed)) {
      return Promise.resolve(err({ code: 'validation.failed', fields: closed } as const));
    }
    return listMenuPages(this.deps, context, closed);
  }
}
