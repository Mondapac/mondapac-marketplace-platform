import { Temporal } from '@mondapac/shared-kernel';
import { pageOf, type RewardEvent } from './reward-history';

const event = (id: string, ms: number, amountMinor = 100n): RewardEvent => ({
  id,
  kind: 'credit-added',
  at: Temporal.Instant.fromEpochMilliseconds(ms),
  amountMinor,
  orderId: null,
});
const idsOf = (rows: readonly RewardEvent[]) => rows.map(({ id }) => id);

describe('pageOf', () => {
  it('puts the sources in one order, newest first, and the higher id first at one moment', () => {
    const page = pageOf(
      [
        [event('b', 30), event('a', 10)],
        [event('c', 30), event('d', 20)],
      ],
      10,
    );
    expect(idsOf(page.items)).toEqual(['c', 'b', 'd', 'a']);
    expect(page.next).toBeNull();
  });

  it('says where the next page starts, and leaves nothing out between the pages', () => {
    const page = pageOf([[event('b', 30)], [event('c', 30), event('d', 20)]], 2);
    expect(idsOf(page.items)).toEqual(['c', 'b']);
    expect(page.next).toEqual({ at: Temporal.Instant.fromEpochMilliseconds(30), id: 'b' });
  });

  it('leaves out a row of nothing, but still goes on from it', () => {
    const page = pageOf([[event('b', 30, 0n), event('a', 10)]], 1);
    expect(page.items).toEqual([]);
    expect(page.next).toMatchObject({ id: 'b' });
  });
});
