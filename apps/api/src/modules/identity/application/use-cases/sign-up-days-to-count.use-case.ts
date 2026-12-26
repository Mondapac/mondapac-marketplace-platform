import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MAX_SIGN_UP_SOURCE_DAYS } from '../../contracts/sign-up-sources.facade';
import { lastCountedSignUpDay, lastPurgedSignUpDay } from '../../domain/sign-up-source';
import { signUpDayOf, type SignUpSourceDependencies } from '../sign-up/sign-up-source-days';

/**
 * `identity.sign-up-days-to-count` (guest sign-up PR 1.2): the UTC days, oldest first, whose accounts
 * have all had 30 days to order and that still have source rows, without the
 * days the purge deletes today. Rule `system`: reporting's daily
 * roll-up. One read-only unit; days only.
 */
export class SignUpDaysToCount extends UseCase<
  Record<string, never>,
  readonly Temporal.PlainDate[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-up-days-to-count',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignUpSourceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<readonly Temporal.PlainDate[], never>> {
    const { market } = context;
    const today = signUpDayOf(this.deps.clock.now());
    const after = lastPurgedSignUpDay(today);
    const until = lastCountedSignUpDay(today);
    return this.deps.unitOfWork.run(
      market,
      async () =>
        ok(await this.deps.signUpSources.days(market, after, until, MAX_SIGN_UP_SOURCE_DAYS)),
      { readOnly: true },
    );
  }
}
