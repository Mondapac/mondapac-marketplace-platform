import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CustomerDirectoryRecord } from '../../identity';
import type { BuyerTermsAgreement } from '../../legal';
import type { OrderNotice } from '../../ordering';
import {
  RecordCustomerBuyerTerms,
  type RecordBuyerTermsInput,
} from './use-cases/record-buyer-terms.use-case';

// What customers hands to legal from a sign-up and from a paid order, in both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xa1);
const ORDER = id<'Order'>(0x01);
const PLACED = Temporal.Instant.from('2027-01-10T09:00:00Z');

describe.each(['AU', 'ZZ'])('buyer terms from the events of market %s', (code) => {
  const system = testCallContext(testMarketContext(code, 'default'), 'system');
  let handed: BuyerTermsAgreement[];
  let orderAnswer: 'paid' | 'gone' | 'down';
  let legalDown: boolean;
  let directory: 'customer' | 'seller' | 'down';

  beforeEach(() => {
    handed = [];
    orderAnswer = 'paid';
    legalDown = false;
    directory = 'customer';
  });

  const run = (input: RecordBuyerTermsInput) =>
    new RecordCustomerBuyerTerms(
      createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) }),
      {
        identity: {
          customerDirectoryRecords: () =>
            Promise.resolve(
              directory === 'down'
                ? err({ code: 'access.denied' })
                : ok(directory === 'customer' ? [{} as CustomerDirectoryRecord] : []),
            ),
        },
        ordering: {
          orderNotice: () =>
            Promise.resolve(
              orderAnswer === 'paid'
                ? ok({ accountId: BUYER, placedAt: PLACED } as OrderNotice)
                : err({
                    code: orderAnswer === 'gone' ? 'ordering.order-not-found' : 'access.denied',
                  }),
            ),
        },
        legal: {
          recordBuyerTerms: (_context, agreement) => {
            if (legalDown) return Promise.resolve(err({ code: 'terms.unavailable' }));
            handed.push(agreement);
            return Promise.resolve(ok({ recorded: true }));
          },
        },
      },
    ).execute(system, input);
  const paid = () => run({ act: 'order', orderId: ORDER });

  it('hands over a sign-up with its instant', async () => {
    expect(await run({ act: 'sign-up', accountId: BUYER, at: PLACED })).toMatchObject({ ok: true });
    expect(handed).toEqual([{ act: 'sign-up', accountId: BUYER, orderId: null, at: PLACED }]);
  });

  it('hands over a repeated sign-up of a customer, never of a seller', async () => {
    const again = () => run({ act: 'sign-up-again', accountId: BUYER, at: PLACED });
    directory = 'seller';
    expect(await again()).toEqual({ ok: true, value: { recorded: false } });
    directory = 'down';
    expect(await again()).toEqual({ ok: false, error: { code: 'customers.unavailable' } });
    expect(handed).toEqual([]);
    directory = 'customer';
    expect(await again()).toMatchObject({ ok: true });
    expect(handed).toEqual([{ act: 'sign-up', accountId: BUYER, orderId: null, at: PLACED }]);
  });

  it('hands over an order with the instant it was placed at, not the payment', async () => {
    expect(await paid()).toMatchObject({ ok: true });
    expect(handed).toEqual([{ act: 'order', accountId: BUYER, orderId: ORDER, at: PLACED }]);
  });

  it('skips an order that is gone, and is retried when a module does not answer', async () => {
    orderAnswer = 'gone';
    expect(await paid()).toEqual({ ok: true, value: { recorded: false } });
    orderAnswer = 'down';
    expect(await paid()).toEqual({ ok: false, error: { code: 'customers.unavailable' } });
    [orderAnswer, legalDown] = ['paid', true];
    expect(await paid()).toEqual({ ok: false, error: { code: 'customers.unavailable' } });
    expect(await run({ act: 'sign-up', accountId: 'nobody', at: PLACED })).toMatchObject({
      ok: false,
    });
    expect(handed).toEqual([]);
  });
});
