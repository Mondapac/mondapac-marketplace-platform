import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_SIGN_UP_SOURCES_PAGE,
  type CountedSignUp,
} from '../../contracts/sign-up-sources.facade';
import { isCountedDay, type SignUpSourceDependencies } from '../sign-up/sign-up-source-days';

interface Input {
  readonly day: Temporal.PlainDate;
  readonly after: Id<'Account'> | null;
}
/** One page of a day’s accounts. */
export interface CountedSignUpsPage {
  readonly items: readonly CountedSignUp[];
  readonly next: Id<'Account'> | null;
}

/**
 * `identity.counted-sign-ups-of-day` (guest sign-up PR 1.2): one page of the confirmed accounts of a
 * day that can be counted, with what their sign-up said. Rule `system`: reporting's adapter hands
 * the ids to ordering and keeps totals only (`SignUpSourcesFacade`). One read-only unit; nothing is
 * logged.
 */
export class CountedSignUpsOfDay extends UseCase<
  Input,
  CountedSignUpsPage,
  { readonly code: 'validation.failed' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.counted-sign-ups-of-day',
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
  ): Promise<Result<CountedSignUpsPage, { readonly code: 'validation.failed' }>> {
    const { market } = context;
    if (!isCountedDay(input?.day, this.deps.clock.now())) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<CountedSignUpsPage, { readonly code: 'validation.failed' }>(
      market,
      async () => {
        const rows = await this.deps.signUpSources.confirmedOf(
          market,
          input.day,
          input.after,
          MAX_SIGN_UP_SOURCES_PAGE + 1,
        );
        const items = rows.slice(0, MAX_SIGN_UP_SOURCES_PAGE);
        const more = rows.length > MAX_SIGN_UP_SOURCES_PAGE;
        return ok({ items, next: more ? (items[items.length - 1]?.accountId ?? null) : null });
      },
      { readOnly: true },
    );
  }
}
