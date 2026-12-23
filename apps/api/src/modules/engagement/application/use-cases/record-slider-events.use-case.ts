import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  recordSliderEvents,
  type RecordSliderEventsInput,
  type SliderCountDependencies,
  type SliderCountFailure,
} from '../slider-count-flow';

/**
 * `engagement.record-slider-events`: the storefront reports that slides of sliders were seen or
 * clicked (rule `anonymous`: no session, cookie or any identifier of the sender is read). Adds to
 * the daily counts of the slides live now; skips the rest silently.
 */
export class RecordSliderEvents extends UseCase<
  RecordSliderEventsInput,
  { readonly recorded: boolean },
  SliderCountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.record-slider-events',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderCountDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RecordSliderEventsInput) {
    return recordSliderEvents(this.deps, context, input);
  }
}
