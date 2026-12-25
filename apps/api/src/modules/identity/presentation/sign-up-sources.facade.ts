import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CountedSignUpsOfDay } from '../application/use-cases/counted-sign-ups-of-day.use-case';
import type { ForgetSignUpDay } from '../application/use-cases/forget-sign-up-day.use-case';
import type { SignUpDaysToCount } from '../application/use-cases/sign-up-days-to-count.use-case';
import type { SignUpSourcesFacade } from '../contracts/sign-up-sources.facade';

/** {@link SignUpSourcesFacade} over identity's use cases: each call goes through the gate. */
export class SignUpSourcesFacadeImplementation implements SignUpSourcesFacade {
  constructor(
    private readonly days: SignUpDaysToCount,
    private readonly counted: CountedSignUpsOfDay,
    private readonly forget: ForgetSignUpDay,
  ) {}

  daysToCount(context: CallContext) {
    return this.days.execute(context, {});
  }

  signUpsOf(
    context: CallContext,
    request: { readonly day: Temporal.PlainDate; readonly after: Id<'Account'> | null },
  ) {
    return this.counted.execute(context, request);
  }

  forgetDay(context: CallContext, request: { readonly day: Temporal.PlainDate }) {
    return this.forget.execute(context, request);
  }
}
