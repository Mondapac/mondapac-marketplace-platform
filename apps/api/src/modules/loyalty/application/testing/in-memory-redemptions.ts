import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { endedWithBuyer, type Redemption } from '../../domain/redemption';
import type {
  DueRedemption,
  RedemptionRepository,
  RedemptionSwitch,
} from '../ports/redemption.repository';

/** {@link RedemptionRepository} of one Market in memory, for the use-case tests. */
export class InMemoryRedemptions implements RedemptionRepository {
  readonly rows = new Map<string, Redemption>();
  readonly switches: RedemptionSwitch[] = [];
  /** Another admin wins the next write of the switch. */
  taken = false;

  find(_market: MarketContext, id: Redemption['id']) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }

  findByKey(_market: MarketContext, accountId: Id<'Account'>, requestKey: string) {
    const all = [...this.rows.values()];
    return Promise.resolve(
      all.find((one) => one.accountId === accountId && one.requestKey === requestKey) ?? null,
    );
  }

  newest(_market: MarketContext, accountId: Id<'Account'>, limit: number) {
    const own = [...this.rows.values()].filter((one) => one.accountId === accountId);
    return Promise.resolve(
      own
        .sort(
          (a, b) =>
            b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds || (a.id < b.id ? 1 : -1),
        )
        .slice(0, limit),
    );
  }

  takenSince(_market: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    return Promise.resolve(
      [...this.rows.values()].filter(
        (one) =>
          one.accountId === accountId && one.createdAt.epochMilliseconds >= since.epochMilliseconds,
      ),
    );
  }

  add(_market: MarketContext, redemption: Redemption) {
    this.rows.set(redemption.id, redemption);
    return Promise.resolve();
  }

  save(market: MarketContext, redemption: Redemption) {
    return this.add(market, redemption);
  }

  due(_market: MarketContext, now: Temporal.Instant, after: DueRedemption | null, limit: number) {
    const order = (a: DueRedemption, b: DueRedemption) =>
      a.checkAt.epochMilliseconds - b.checkAt.epochMilliseconds || (a.id < b.id ? -1 : 1);
    return Promise.resolve(
      [...this.rows.values()]
        .flatMap(({ id, checkAt }) => (checkAt === null ? [] : [{ id, checkAt }]))
        .filter(({ checkAt }) => checkAt.epochMilliseconds <= now.epochMilliseconds)
        .filter((one) => after === null || (one.id !== after.id && order(one, after) > 0))
        .sort(order)
        .slice(0, limit),
    );
  }

  endHeld(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    for (const one of this.rows.values()) {
      if (one.accountId === accountId && one.state === 'HELD') {
        void this.save(market, endedWithBuyer(one, now));
      }
    }
    return Promise.resolve();
  }

  switchState() {
    return Promise.resolve(this.switches.at(-1) ?? { version: 0, on: true });
  }

  setSwitch(_market: MarketContext, next: RedemptionSwitch) {
    if (this.taken) return Promise.resolve(false);
    this.switches.push(next);
    return Promise.resolve(true);
  }
}
