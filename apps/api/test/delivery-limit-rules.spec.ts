import type { FactoryProvider } from '@nestjs/common';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MINIMUM_ORDER_LIMIT_ADMIN } from '../src/modules/sellers/application/ports/minimum-order-limit-admin';
import { sellerProviders } from '../src/modules/sellers/infrastructure/seller-providers';
import { DELIVERY_LIMIT_ADMIN } from '../src/modules/shipping/application/ports/delivery-limit-admin';
import { shippingProviders } from '../src/modules/shipping/infrastructure/shipping-providers';
import {
  cancelLimit,
  changeLimit,
  viewLimitHistory,
  viewLimits,
  type LimitDependencies,
} from '../src/platform/dated-limits';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { MemoryLimits } from './support/dated-limits-fake';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './support/test-config';

// The rules of the delivery limits and of the highest minimum order as the application wires them: which
// direction waits, that the two prices of a fleet never cross, and what the audit log keeps.

const T0 = Temporal.Instant.from('2026-12-26T10:00:00Z');
const LATER = T0.add({ hours: 72 });
const REASON = 'Agreed with the finance team.';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const idOf = <T extends string>(end: string) => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-0000000000${end}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const SARA = idOf<'Account'>('01');
const SESSION = idOf<'Session'>('09');

/** The settings whose lower amount is the riskier one; every other limit waits when it goes up. */
const WAITS_WHEN_LOWER = ['quote-min'];
const MODULES = [
  ['shipping', shippingProviders, DELIVERY_LIMIT_ADMIN, 'shipping.delivery-limit'],
  ['sellers', sellerProviders, MINIMUM_ORDER_LIMIT_ADMIN, 'sellers.minimum-order-limit'],
] as const;

describe.each(['AU', 'ZZ'].flatMap((code) => MODULES.map((entry) => [code, ...entry] as const)))(
  'the limits of market %s in %s',
  (code, name, providers, token, action) => {
    const market = testMarketContext(code, 'default');
    const { defaultCurrency: currency } = markets.get(market.marketId);
    const admin: CallContext = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: SARA,
        sessionId: SESSION,
        sellerId: null,
      }),
      'limit-rules-abcd',
    );
    let clock: FixedClock;
    let codes: string[];
    let entries: AuditEntry[];
    let deps: LimitDependencies<string>;

    beforeEach(() => {
      clock = new FixedClock(T0);
      codes = [];
      entries = [];
      const provider = (providers).find(
        ({ provide }) => provide === token,
      )!;
      const wired = provider.useFactory(
        markets,
        {},
        new FakeUnitOfWork(),
        clock,
        new SequenceIdGenerator(clock),
        {
          consume: (_context: CallContext, key: string, subject: string) => {
            codes.push(`${key} ${subject}`);
            return Promise.resolve(ok({ sessionId: SESSION, verifiedAt: clock.now() }));
          },
        },
        {
          record: (_context: CallContext, entry: AuditEntry) => {
            entries.push(entry);
            return Promise.resolve();
          },
        },
        { changeActors: () => Promise.resolve(ok([{ accountId: SARA, displayName: 'Sara' }])) },
      ) as LimitDependencies<string>;
      deps = { ...wired, repository: new MemoryLimits() };
    });

    const fileAmount = (setting: string) => deps.fileAmount(market, setting)!;
    const change = (setting: string, amount: bigint, followsId: Id<'LimitVersion'> | null = null) =>
      changeLimit(deps, admin, { setting, amount: amount.toString(), followsId, reason: REASON });

    it('makes the riskier direction of every limit wait 72 hours, and starts the other at once', async () => {
      for (const { setting } of deps.definitions) {
        const file = fileAmount(setting);
        const riskier = WAITS_WHEN_LOWER.includes(setting) ? -1n : 1n;
        const safe = await change(setting, file - riskier);
        expect(safe).toMatchObject({ ok: true, value: { startsAt: T0, needsApproval: false } });
        if (!safe.ok) return;
        const back = await change(setting, file, safe.value.id);
        expect(back).toMatchObject({
          ok: true,
          value: { startsAt: LATER, needsApproval: false, amountBefore: file - riskier },
        });
      }
    });

    it('records a change and its cancellation with both amounts, the reason given and the code', async () => {
      const { setting } = deps.definitions[0]!;
      const file = fileAmount(setting);
      const asked = await change(setting, file + 1n);
      if (!asked.ok) throw new Error(JSON.stringify(asked.error));
      const { id } = asked.value;
      const cancelled = await cancelLimit(deps, admin, { id, reason: REASON });
      expect(cancelled.ok).toBe(true);
      const approved = { reasonGiven: true, stepUpSessionId: SESSION, stepUpVerifiedAt: T0 };
      const inForce = { amount: { amount: file, currency } };
      const wanted = { setting, amount: { amount: file + 1n, currency }, startsAt: LATER };
      expect(entries).toMatchObject([
        { targetId: id, before: inForce, after: { ...wanted, ...approved } },
        { targetId: id, before: wanted, after: { ...inForce, ...approved } },
      ]);
      expect(codes).toEqual([
        `${action}.change ${setting}:${file + 1n}:file`,
        `${action}.cancel ${id}`,
      ]);
      expect(await viewLimitHistory(deps, admin)).toMatchObject({
        ok: true,
        value: [{ version: { id, amountBefore: file, cancelReason: REASON }, requestedBy: 'Sara' }],
      });
      expect(await viewLimits(deps, admin)).toMatchObject({ ok: true, value: { currency } });
    });

    if (name === 'shipping') {
      const crossed = {
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'amount', code: 'order' }] },
      };

      it('never lets the lowest price of a fleet reach the highest, now or after a waiting change', async () => {
        const highest = 2000n;
        const lowered = await change('quote-max', highest);
        expect(lowered.ok).toBe(true);
        for (const amount of [highest, highest + 1n]) {
          expect(await change('quote-min', amount)).toMatchObject(crossed);
        }
        const raised = await change('quote-min', highest - 1n);
        if (!raised.ok) throw new Error(JSON.stringify(raised.error));
        // Going down waits, so for three days the lowest price is still the one in force.
        const waiting = await change('quote-min', 1000n, raised.value.id);
        expect(waiting).toMatchObject({ ok: true, value: { startsAt: LATER } });
        if (!lowered.ok) return;
        expect(await change('quote-max', 1500n, lowered.value.id)).toMatchObject(crossed);
        clock.advance(Temporal.Duration.from({ hours: 73 }));
        expect(await change('quote-max', 1500n, lowered.value.id)).toMatchObject({ ok: true });
        expect(codes).toHaveLength(4);
      });
    }
  },
);
