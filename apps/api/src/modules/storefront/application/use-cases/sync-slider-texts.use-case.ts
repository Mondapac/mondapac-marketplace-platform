import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncSliderTexts,
  type SliderTextsFailure,
  type SliderTextsOutcome,
} from '../slider/slider-upkeep-flow';
import type { SliderUpkeepDependencies } from '../storefront-dependencies';

/** `storefront.sync-slider-texts`: after a slider is published (or archived), the words buyers see become translatable texts of the languages module (`page.s-<id>.*`; slider PR 4.2). Re-reads the slider's published version, so a late or repeated delivery converges. Rule `system` (storefront's subscriber). */
export class SyncStorefrontSliderTexts extends UseCase<
  { readonly sliderId: unknown },
  SliderTextsOutcome,
  SliderTextsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.sync-slider-texts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderUpkeepDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sliderId: unknown }) {
    return syncSliderTexts(this.deps, context, input);
  }
}
