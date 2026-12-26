import { Temporal } from '@mondapac/shared-kernel';
import { endsAhead, firstRows, mergeComingUp, orderInstantOf, startsAhead } from './coming-up';

const at = (text: string) => Temporal.Instant.from(text);
const NOW = at('2026-11-22T01:00:00Z');
const UNTIL = at('2026-11-28T14:00:00Z');

describe('coming up', () => {
  it('takes a start before the end of the window and an end at it', () => {
    const query = { now: NOW, until: UNTIL };
    const [now, until] = [new Date(NOW.epochMilliseconds), new Date(UNTIL.epochMilliseconds)];
    expect(startsAhead(query)).toEqual({ gt: now, lt: until });
    expect(endsAhead(query)).toEqual({ gt: now, lte: until });
  });

  it('counts only when the page is full', async () => {
    const count = jest.fn(() => Promise.resolve(9));
    expect(await firstRows(3, () => Promise.resolve(['a', 'b']), count)).toEqual({
      rows: ['a', 'b'],
      total: 2,
    });
    expect(count).not.toHaveBeenCalled();
    expect((await firstRows(2, () => Promise.resolve(['a', 'b']), count)).total).toBe(9);
    // A row that left the window between the two reads.
    const fewer = () => Promise.resolve(1);
    expect((await firstRows(2, () => Promise.resolve(['a', 'b']), fewer)).total).toBe(2);
  });

  it('merges by time, what ends at an instant before what starts at it', () => {
    const starts = { at: UNTIL, ends: false };
    const ends = { at: UNTIL, ends: true };
    const early = { at: NOW, ends: false };
    expect(orderInstantOf(ends)).toEqual(at('2026-11-28T13:59:59.999Z'));
    const lists = [
      { items: [early, starts], total: 5 },
      { items: [ends], total: 1 },
    ];
    expect(mergeComingUp(lists, 2)).toEqual({ items: [early, ends], total: 6 });
  });
});
