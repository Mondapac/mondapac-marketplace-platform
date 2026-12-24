import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  recordPopupEvent,
  type PopupCountDependencies,
  type PopupCountFailure,
  type RecordPopupEventInput,
} from '../popup-count-flow';

/**
 * `engagement.record-popup-event`: the storefront reports that a popup was shown, used or closed
 * (rule `anonymous`: no session, cookie or any identifier of the sender is read). Adds to the daily
 * counts of the popup while the version seen is the live one; skips anything else silently.
 */
export class RecordPopupEvent extends UseCase<
  RecordPopupEventInput,
  { readonly recorded: boolean },
  PopupCountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.record-popup-event',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PopupCountDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RecordPopupEventInput) {
    return recordPopupEvent(this.deps, context, input);
  }
}
