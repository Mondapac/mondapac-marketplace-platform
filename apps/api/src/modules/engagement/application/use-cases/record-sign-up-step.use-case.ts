import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  recordSignUpStep,
  type RecordSignUpStepInput,
  type SignUpCountDependencies,
  type SignUpCountFailure,
} from '../sign-up-count-flow';

/**
 * `engagement.record-sign-up-step`: the storefront reports how far a browser went with the guest
 * sign-up popup (rule `anonymous`: no session, cookie or any identifier of the sender is read).
 * Adds to the daily counts of the browser's test group while the version is the live sign-up form;
 * skips anything else silently.
 */
export class RecordSignUpStep extends UseCase<
  RecordSignUpStepInput,
  { readonly recorded: boolean },
  SignUpCountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.record-sign-up-step',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignUpCountDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RecordSignUpStepInput) {
    return recordSignUpStep(this.deps, context, input);
  }
}
