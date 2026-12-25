import { Temporal } from '@mondapac/shared-kernel';
import type { Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { lastCountedSignUpDay, lastPurgedSignUpDay } from '../../domain/sign-up-source';
import type { SignUpSourceRepository } from '../ports/sign-up-source.repository';

/** The ports of the three reads and deletes behind `SignUpSourcesFacade`. */
export interface SignUpSourceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly signUpSources: SignUpSourceRepository;
  readonly clock: Clock;
}

/** The UTC calendar day of an instant: the day a sign-up belongs to. */
export const signUpDayOf = (now: Temporal.Instant): Temporal.PlainDate =>
  now.toZonedDateTimeISO('UTC').toPlainDate();

/**
 * Whether every account created on `day` has had its 30 days and the purge does not delete it today:
 * a day read while the purge deletes it would leave a total that is too low for good.
 */
export const isCountedDay = (day: unknown, now: Temporal.Instant): day is Temporal.PlainDate =>
  day instanceof Temporal.PlainDate &&
  Temporal.PlainDate.compare(day, lastCountedSignUpDay(signUpDayOf(now))) <= 0 &&
  Temporal.PlainDate.compare(day, lastPurgedSignUpDay(signUpDayOf(now))) > 0;
