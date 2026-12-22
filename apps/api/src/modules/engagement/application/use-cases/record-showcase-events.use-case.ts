import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  recordShowcaseEvents,
  type RecordShowcaseEventsInput,
  type ShowcaseCountDependencies,
  type ShowcaseCountFailure,
} from '../showcase-count-flow';

/**
 * `engagement.record-showcase-events`: the storefront reports that showcases were shown or clicked
 * (rule `anonymous`: no session, cookie or any identifier of the sender is read). Adds to the
 * daily counts of the showcases live now; skips the rest silently.
 */
export class RecordShowcaseEvents extends UseCase<
  RecordShowcaseEventsInput,
  { readonly recorded: boolean },
  ShowcaseCountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.record-showcase-events',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShowcaseCountDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RecordShowcaseEventsInput) {
    return recordShowcaseEvents(this.deps, context, input);
  }
}
