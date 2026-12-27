import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { LateBoundUsualCommission } from '../tax';
import { CommissionPayoutsUsualCommissionModule } from './usual-commission-binding.module';

describe('the usual commission given to tax', () => {
  const context = testCallContext(testMarketContext('AU', 'default'), 'system', 'usual-rate-abcd');

  it('is empty until it is bound, then the general rate, and empty when that cannot be read', async () => {
    const usual = new LateBoundUsualCommission();
    expect(await usual.rateBps(context)).toBeNull();
    let answer: Awaited<
      ReturnType<
        ConstructorParameters<typeof CommissionPayoutsUsualCommissionModule>[1]['generalRateBps']
      >
    > = ok(1700);
    new CommissionPayoutsUsualCommissionModule(usual, {
      generalRateBps: () => Promise.resolve(answer),
    }).onModuleInit();
    expect(await usual.rateBps(context)).toBe(1700);
    answer = err({ code: 'commission-payouts.rate-unavailable' });
    expect(await usual.rateBps(context)).toBeNull();
  });
});
