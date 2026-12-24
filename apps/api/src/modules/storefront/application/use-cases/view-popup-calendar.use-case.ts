import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import {
  viewPopupCalendar,
  type PopupCalendar,
  type PopupCalendarFailure,
} from '../popup-calendar-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PopupCalendar };

/**
 * `storefront.view-popup-calendar`: an admin reads the popups of a span of days and which of them
 * a buyer could meet on the same page at the same time.
 */
export class ViewStorefrontPopupCalendar extends UseCase<
  { readonly query?: unknown },
  PopupCalendar,
  PopupCalendarFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-popup-calendar',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return viewPopupCalendar(this.deps, context, input);
  }
}
