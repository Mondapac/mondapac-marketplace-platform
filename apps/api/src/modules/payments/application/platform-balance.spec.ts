import { err, money, ok } from '@mondapac/shared-kernel';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import { buildTransferHarness, MARKET_FACTS } from '../../../../test/support/transfer-harness';
import { PlatformBalanceQuery } from './use-cases/platform-balance.use-case';

// The platform's balance as the payout jobs read it (accounting 1.1): the Market's own currency, and
// "unavailable" for whatever cannot be read, never an empty balance.

const unavailable = err({ code: 'payments.unavailable' });

describe.each([['AU'], ['ZZ']] as const)('the platform balance in market %s', (code) => {
  const { currency } = MARKET_FACTS[code];
  let h: ReturnType<typeof buildTransferHarness>;
  let query: PlatformBalanceQuery;
  beforeEach(() => {
    h = buildTransferHarness(code);
    query = new PlatformBalanceQuery(h.gate, h.deps);
  });

  it("answers what Stripe holds in the Market's currency, with the time", async () => {
    h.transferGateway.balanceAnswer = ok({ availableMinor: -5n, pendingMinor: 900n });
    expect(await query.execute(h.system)).toEqual(
      ok({
        available: money(-5n, currency),
        pending: money(900n, currency),
        readAt: h.clock.now(),
      }),
    );
    expect(h.transferGateway.balances).toEqual([currency]);
  });

  it('is unavailable when Stripe cannot be read, and when the currency is not known', async () => {
    expect(await query.execute(h.system)).toEqual(unavailable);
    h.transferGateway.balanceAnswer = err({ code: 'payment.provider-rejected' });
    expect(await query.execute(h.system)).toEqual(unavailable);
    const policy = Object.assign(Object.create(h.deps.policy) as typeof h.deps.policy, {
      marketCurrency: () => {
        throw new Error('no config');
      },
    });
    const lost = new PlatformBalanceQuery(h.gate, { ...h.deps, policy });
    expect(await lost.execute(h.system)).toEqual(unavailable);
  });

  it('refuses every caller but the system, and asks Stripe nothing', async () => {
    await expectSystemOnly(code, (context) => query.execute(context));
    expect(h.transferGateway.balances).toEqual([]);
  });
});
