import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { CampaignDisplaySources } from '../infrastructure/campaign-display-registry';
import { popupRef, showcaseRef, showingAt } from './campaign-display';
import { campaignContentKey, type CampaignDisplaySource } from './ports/campaign-display';

const T0 = Temporal.Instant.from('2027-02-10T00:00:00Z');
const at = (hours: number) => T0.add({ hours });
const time = (from: number, to: number) => ({ start: at(from), end: at(to) });

describe('showingAt', () => {
  it.each([
    ['runs now', [time(-1, 5)], true, 5],
    ['starts at this moment', [time(0, 5)], true, 5],
    ['ends at this moment', [time(-5, 0)], false, null],
    ['is still to come', [time(2, 5)], false, 2],
    ['is over', [time(-5, -2)], false, null],
    ['is over, and the next one comes', [time(-5, -2), time(3, 4)], false, 3],
    ['goes on in a campaign that starts as this one ends', [time(5, 9), time(-1, 5)], true, 9],
    ['runs in one of two', [time(20, 30), time(-1, 5)], true, 5],
  ])('%s', (_name, times, shows, change) => {
    expect(showingAt(times, T0)).toEqual({
      shows,
      changesAt: change === null ? null : at(change),
    });
  });
});

describe.each(['AU', 'ZZ'] as const)('the registry of campaign times in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  const other = testCallContext(
    testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default'),
    'anonymous',
  );
  const refs = [popupRef('p'), showcaseRef('s')];
  const answer = new Map([[campaignContentKey(refs[0]!), [time(0, 1)]]]);

  it('answers nothing without a source', async () => {
    expect(await new CampaignDisplaySources(new FixedClock(T0)).timesOf(context, refs)).toEqual(
      new Map(),
    );
  });

  it('reads the source once for a few seconds, per Market and set of content', async () => {
    const clock = new FixedClock(T0);
    const registry = new CampaignDisplaySources(clock);
    const timesOf = jest.fn<Promise<typeof answer>, Parameters<CampaignDisplaySource['timesOf']>>();
    timesOf.mockResolvedValue(answer);
    registry.register({ timesOf });
    expect(await registry.timesOf(context, refs)).toBe(answer);
    await registry.timesOf(context, [...refs].reverse());
    expect(timesOf).toHaveBeenCalledTimes(1);
    expect(timesOf).toHaveBeenCalledWith(context, refs);
    await registry.timesOf(other, refs);
    await registry.timesOf(context, refs.slice(1));
    expect(timesOf).toHaveBeenCalledTimes(3);
    clock.set(T0.add({ seconds: 10 }));
    await registry.timesOf(context, refs);
    expect(timesOf).toHaveBeenCalledTimes(4);
    expect(await registry.timesOf(context, [])).toEqual(new Map());
    expect(timesOf).toHaveBeenCalledTimes(4);
  });

  it('answers null for a source that fails, and asks again at once', async () => {
    const registry = new CampaignDisplaySources(new FixedClock(T0));
    const timesOf = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(answer);
    registry.register({ timesOf });
    expect(await registry.timesOf(context, refs)).toBeNull();
    expect(await registry.timesOf(context, refs)).toBe(answer);
  });
});
