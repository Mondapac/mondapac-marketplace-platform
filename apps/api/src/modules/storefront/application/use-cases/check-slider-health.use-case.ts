import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  checkSliderHealth,
  type SliderHealthFailure,
  type SliderHealthOutcome,
} from '../slider/slider-upkeep-flow';
import type { SliderUpkeepDependencies } from '../storefront-dependencies';

/** `storefront.check-slider-health` (rule `system`, hourly per Market; slider PR 4.2): rings the admin panel's bell once for each new warning of a slider that a published page shows (a slide ends soon, a link no longer opens, no slide to show). */
export class CheckStorefrontSliderHealth extends UseCase<
  Record<string, never>,
  SliderHealthOutcome,
  SliderHealthFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.check-slider-health',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderUpkeepDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return checkSliderHealth(this.deps, context);
  }
}
