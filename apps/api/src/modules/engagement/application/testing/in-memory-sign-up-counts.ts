import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SignUpStepEvent } from '../../domain/sign-up-count';
import type { SignUpCountRepository } from '../ports/sign-up-count.repository';

/** The counts by `market|day|arm|device|step`, as the primary key and the counters keep them. */
export class InMemorySignUpCounts implements SignUpCountRepository {
  readonly counts = new Map<string, number>();

  add(
    market: MarketContext,
    day: Temporal.PlainDate,
    _at: Temporal.Instant,
    event: Pick<SignUpStepEvent, 'arm' | 'device' | 'step'>,
  ) {
    const key = [market.marketId, day.toString(), event.arm, event.device, event.step].join('|');
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    return Promise.resolve();
  }

  reachedByArm(market: MarketContext, from: Temporal.PlainDate, to: Temporal.PlainDate) {
    const reached = { A: 0, B: 0 };
    for (const [key, count] of this.counts) {
      const [marketId, day, arm, , step] = key.split('|') as [
        string,
        string,
        'A' | 'B',
        string,
        string,
      ];
      if (marketId !== market.marketId || step !== 'reached') continue;
      if (day >= from.toString() && day <= to.toString()) reached[arm] += count;
    }
    return Promise.resolve(reached);
  }

  purgeBefore(market: MarketContext, day: Temporal.PlainDate) {
    let removed = 0;
    for (const key of [...this.counts.keys()]) {
      const [marketId, keptDay] = key.split('|');
      if (marketId === market.marketId && keptDay! < day.toString()) {
        this.counts.delete(key);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }
}
