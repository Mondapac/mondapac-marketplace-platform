import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isCountedDay, type SignUpSourceDependencies } from '../sign-up/sign-up-source-days';

interface Input {
  readonly day: Temporal.PlainDate;
}

/**
 * `identity.forget-sign-up-day` (guest sign-up PR 1.2): deletes the source rows of a day once
 * reporting keeps its totals. Rule `system`. A day whose accounts have not all had their 30 days is
 * refused, so the roll-up can never delete what it could not count yet. Safe to repeat.
 */
export class ForgetSignUpDay extends UseCase<
  Input,
  { readonly deleted: number },
  { readonly code: 'validation.failed' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.forget-sign-up-day',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignUpSourceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<{ readonly deleted: number }, { readonly code: 'validation.failed' }>> {
    const { market } = context;
    if (!isCountedDay(input?.day, this.deps.clock.now())) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run(market, async () =>
      ok({ deleted: await this.deps.signUpSources.deleteDay(market, input.day) }),
    );
  }
}
