import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../../storefront';
import {
  viewPopupStats,
  type PopupCountDependencies,
  type PopupCountFailure,
  type PopupStatsView,
} from '../popup-count-flow';

export type { PopupStatsView };

/**
 * `engagement.view-popup-stats`: an admin reads how often up to 100 popups were shown, used and
 * closed, per screen class and UTC day (needs storefront's `storefront.popup.read`, the key that
 * opens CMS > Popups). Aggregate numbers only; nothing about who saw or closed one is kept.
 */
export class ViewPopupStats extends UseCase<
  { readonly query: Readonly<Record<string, unknown>> },
  PopupStatsView,
  PopupCountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.view-popup-stats',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupCountDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly query: Readonly<Record<string, unknown>> },
  ) {
    return viewPopupStats(this.deps, context, input);
  }
}
