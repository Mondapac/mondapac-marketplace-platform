import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { generalRateFacade } from './general-rate-facade';

describe('the general rate for the screens of other modules', () => {
  const context = testCallContext(testMarketContext('AU', 'default'), 'system', 'general-rate-ab');

  it('passes the answer on, and turns a failed read into one, without its message in the log', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const answered = generalRateFacade({ execute: () => Promise.resolve(ok(1700)) });
    expect(await answered.generalRateBps(context)).toEqual(ok(1700));
    const failed = generalRateFacade({ execute: () => Promise.reject(new Error('row 1234')) });
    expect(await failed.generalRateBps(context)).toEqual(
      err({ code: 'commission-payouts.rate-unavailable' }),
    );
    expect(logged.mock.calls).toEqual([['the general commission rate cannot be read (Error)']]);
    logged.mockRestore();
  });
});
