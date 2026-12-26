import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../../storefront';
import type { SignUpArm } from '../../domain/sign-up-count';
import type { SignUpCountDependencies } from '../sign-up-count-flow';

/** UTC days, both included. */
export interface SignUpGuestsRequest {
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
}

/**
 * `engagement.count-sign-up-guests` (guest sign-up PR 3.1b): how many browsers joined each group of
 * the sign-up form's comparison test in the days asked for (each reports `reached` once, when it
 * joins), for reporting's result card. Key `storefront.popup.read`, the one of the other popup
 * numbers. Two totals; browsers report them, so they are approximate.
 */
export class CountSignUpGuests extends UseCase<
  SignUpGuestsRequest,
  Readonly<Record<SignUpArm, number>>,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.count-sign-up-guests',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<SignUpCountDependencies, 'unitOfWork' | 'signUpCounts'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, { from, to }: SignUpGuestsRequest) {
    return this.deps.unitOfWork.run<Readonly<Record<SignUpArm, number>>, never>(
      context.market,
      async () => ok(await this.deps.signUpCounts.reachedByArm(context.market, from, to)),
      { readOnly: true },
    );
  }
}
