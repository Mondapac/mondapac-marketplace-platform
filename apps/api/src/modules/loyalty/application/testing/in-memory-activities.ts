import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ActivityAward } from '../../domain/activities';
import type { ActivityRepository } from '../ports/activity.repository';

/** {@link ActivityRepository} of one Market in memory, for the use-case tests. */
export class InMemoryActivities implements ActivityRepository {
  readonly awards = new Map<string, ActivityAward>();
  readonly given = new Map<string, number>();

  #live = (accountId: Id<'Account'>) =>
    [...this.awards.values()].filter(
      (award) => award.accountId === accountId && award.state !== 'ENDED',
    );

  live(
    _market: MarketContext,
    accountId: Id<'Account'>,
    month: string,
    subjects: readonly string[],
  ) {
    return Promise.resolve(
      this.#live(accountId).filter(
        (award) => award.month === month || subjects.includes(award.subject),
      ),
    );
  }

  restingOn(
    _market: MarketContext,
    accountId: Id<'Account'>,
    orderId: Id<'Order'>,
    month: string | null,
  ) {
    return Promise.resolve(
      this.#live(accountId).filter(
        (award) => award.orderId === orderId || (award.shops !== null && award.month === month),
      ),
    );
  }

  add(_market: MarketContext, awards: readonly ActivityAward[]) {
    for (const award of awards) this.awards.set(award.id, award);
    return Promise.resolve();
  }

  save(_market: MarketContext, award: ActivityAward) {
    this.awards.set(award.id, award);
    return Promise.resolve();
  }

  endWaiting(_market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    const waiting = this.#live(accountId).filter(({ state }) => state === 'WAITING');
    for (const award of waiting) {
      this.awards.set(award.id, { ...award, state: 'ENDED', settledAt: now });
    }
    return Promise.resolve(waiting);
  }

  takeBudget(_market: MarketContext, month: string, points: number, budget: number) {
    const after = (this.given.get(month) ?? 0) + points;
    if (after > budget) return Promise.resolve(false);
    this.given.set(month, after);
    return Promise.resolve(true);
  }

  returnBudget(_market: MarketContext, month: string, points: number) {
    this.given.set(month, (this.given.get(month) ?? 0) - points);
    return Promise.resolve();
  }

  givenIn(_market: MarketContext, month: string) {
    return Promise.resolve(this.given.get(month) ?? 0);
  }
}
