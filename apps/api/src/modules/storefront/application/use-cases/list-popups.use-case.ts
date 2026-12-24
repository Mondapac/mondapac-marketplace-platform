import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import type { PopupSummaryView } from '../popup-flow';
import type { PopupRowView, PopupWhere } from '../popup-list-rows';
import { listPopups } from '../popup-list-flow';
import type { PopupListFailure, PopupListPage } from '../popup-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PopupSummaryView, PopupRowView, PopupWhere, PopupListPage };

/**
 * `storefront.list-popups`: An admin lists the popups of the Market as a super list: one view,
 * search, filters, sort and page of them (the list query contract).
 */
export class ListStorefrontPopups extends UseCase<
  { readonly query?: unknown },
  PopupListPage,
  PopupListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-popups',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listPopups(this.deps, context, input);
  }
}
