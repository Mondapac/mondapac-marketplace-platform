import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { purgeExpiredSliderCounts, type SliderCountDependencies } from '../slider-count-flow';

export interface PurgeExpiredSliderCountsOutput {
  readonly sliderCounts: number;
}

/**
 * `engagement.purge-expired-slider-counts`: for one Market, deletes the daily slider counts
 * older than 13 months. Rule `system`: run by the daily job only.
 */
export class PurgeExpiredSliderCounts extends UseCase<
  Record<string, never>,
  PurgeExpiredSliderCountsOutput,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.purge-expired-slider-counts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<SliderCountDependencies, 'unitOfWork' | 'sliderCounts' | 'clock'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return purgeExpiredSliderCounts(this.deps, context);
  }
}
