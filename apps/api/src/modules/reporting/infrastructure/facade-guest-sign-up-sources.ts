import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  SIGN_UP_SOURCE_COUNTED_AFTER_DAYS,
  type SignUpSourcesFacade,
} from '../../identity/contracts/sign-up-sources.facade';
import type { EngagementFacade } from '../../engagement';
import type { OrderingReportingFacade } from '../../ordering';
import type {
  GuestSignUpSources,
  GuestSignUpsUnavailable,
} from '../application/ports/guest-sign-up-sources';
import type { SignUpTestSource } from '../application/ports/sign-up-test-source';
import { GuestSignUpTally, orderWindowEnd, type GuestSignUpGroup } from '../domain/guest-sign-ups';

/**
 * {@link GuestSignUpSources} on identity's `SignUpSourcesFacade` and ordering's
 * `firstOrdersPaidBefore`. The account ids go from one facade to the other within this call, page by
 * page: never stored, logged or returned (test/contracts/guest-sign-up-handoff.contract.spec.ts).
 */
export class FacadeGuestSignUpSources implements GuestSignUpSources {
  constructor(
    private readonly identity: SignUpSourcesFacade,
    private readonly ordering: Pick<OrderingReportingFacade, 'firstOrdersPaidBefore'>,
  ) {}

  async daysToCount(
    context: CallContext,
  ): Promise<Result<readonly Temporal.PlainDate[], GuestSignUpsUnavailable>> {
    const days = await this.identity.daysToCount(context);
    return days.ok ? days : err({ code: `identity:${days.error.code}` });
  }

  async totalsOf(
    context: CallContext,
    day: Temporal.PlainDate,
  ): Promise<Result<readonly GuestSignUpGroup[], GuestSignUpsUnavailable>> {
    const before = orderWindowEnd(day, SIGN_UP_SOURCE_COUNTED_AFTER_DAYS);
    const tally = new GuestSignUpTally();
    let after: Id<'Account'> | null = null;
    do {
      const page: Awaited<ReturnType<SignUpSourcesFacade['signUpsOf']>> =
        await this.identity.signUpsOf(context, { day, after });
      if (!page.ok) return err({ code: `identity:${page.error.code}` });
      const { items, next } = page.value;
      const ordered = await this.ordering.firstOrdersPaidBefore(context, {
        accountIds: items.map((item) => item.accountId),
        before,
      });
      if (!ordered.ok) return err({ code: `ordering:${ordered.error.code}` });
      const bought = new Set<string>(ordered.value);
      for (const item of items) tally.add(item, bought.has(item.accountId));
      after = next;
    } while (after !== null);
    return ok(tally.groups());
  }

  async forget(
    context: CallContext,
    day: Temporal.PlainDate,
  ): Promise<Result<void, GuestSignUpsUnavailable>> {
    const forgotten = await this.identity.forgetDay(context, { day });
    return forgotten.ok ? ok(undefined) : err({ code: `identity:${forgotten.error.code}` });
  }
}

/** {@link SignUpTestSource} on engagement's `signUpGuests` and identity's number of days. */
export class FacadeSignUpTestSource implements SignUpTestSource {
  readonly countedAfterDays = SIGN_UP_SOURCE_COUNTED_AFTER_DAYS;

  constructor(private readonly engagement: Pick<EngagementFacade, 'signUpGuests'>) {}

  guestsByGroup(context: CallContext, days: Parameters<SignUpTestSource['guestsByGroup']>[1]) {
    return this.engagement.signUpGuests(context, days);
  }
}
