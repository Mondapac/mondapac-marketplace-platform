import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SettingsFacade } from '../../settings';
import { SettingsFoodBuyerDisplayReader } from './settings-food-buyer-display.reader';

// The buyer display switch as catalog reads it (DA4): only `true` shows the data.

describe('SettingsFoodBuyerDisplayReader', () => {
  const context = testCallContext(
    testMarketContext('AU', 'default'),
    'anonymous',
    'food-display-abcdefgh',
  );
  const reader = (answer: () => Promise<unknown>) =>
    new SettingsFoodBuyerDisplayReader({
      foodDataSettings: answer,
    } as unknown as SettingsFacade);

  it('is true only for buyerDisplay true', async () => {
    expect(await reader(() => Promise.resolve({ buyerDisplay: true })).shown(context)).toBe(true);
  });

  it.each([
    ['false', { buyerDisplay: false }],
    ['missing', {}],
    ['a truthy text', { buyerDisplay: 'true' }],
  ])('is false for %s', async (_name, value) => {
    expect(await reader(() => Promise.resolve(value)).shown(context)).toBe(false);
  });

  it('is false when the read throws', async () => {
    expect(await reader(() => Promise.reject(new Error('down'))).shown(context)).toBe(false);
  });
});
