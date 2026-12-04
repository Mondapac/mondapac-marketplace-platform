import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import { listPopups } from '../popup-flow';
import type { PopupFailure, PopupSummaryView } from '../popup-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PopupSummaryView };

/** `storefront.list-popups`: An admin lists the popups of the Market. */
export class ListStorefrontPopups extends UseCase<
  { readonly state?: unknown },
  readonly PopupSummaryView[],
  PopupFailure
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

  protected handle(context: CallContext, input: { readonly state?: unknown }) {
    return listPopups(this.deps, context, input);
  }
}
