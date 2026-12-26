import type { CallContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { ConfigCommissionPolicy } from '../src/modules/commission-payouts/infrastructure/config-commission-policy';
import { ConfigLoyaltyPolicy } from '../src/modules/loyalty/infrastructure/config-loyalty-policy';
import { ConfigMarketingPolicy } from '../src/modules/marketing/infrastructure/config-marketing-policy';
import { ConfigMarketFacts } from '../src/modules/memberships/infrastructure/config-market-facts';
import { activeSettings } from '../src/modules/promotions/application/market-switch';
import type { PromotionsDependencies } from '../src/modules/promotions/application/promotions-dependencies';
import {
  CREATABLE_TYPES,
  taxAllowsType,
  type CreatableType,
} from '../src/modules/promotions/domain/promotion';
import { ConfigPromotionsPolicy } from '../src/modules/promotions/infrastructure/config-promotions-policy';
import {
  ADVISER_TOPICS,
  type AdviserTopic,
} from '../src/modules/tax/contracts/adviser-topics.contract';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { FakeTaxTopics } from './support/fake-tax-topics';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './support/test-config';

// What each answer of the tax adviser opens, reader by reader (ADR-0073 decision 4): the topic alone is
// not enough while the Market's old flag is off, the flag alone is not enough, and another topic opens
// nothing. ZZ has the flag on, AU has it off.

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
const markets = new MarketRegistry(configs);
const tax = new FakeTaxTopics();

type Reader = (context: CallContext) => Promise<boolean>;
const READERS: readonly [string, readonly AdviserTopic[], Reader][] = [
  [
    'the points of the loyalty program',
    ['gifts-and-credit'],
    (context) => new ConfigLoyaltyPolicy(markets, tax).taxConfirmed(context),
  ],
  [
    'the commission rewards',
    ['commission'],
    (context) => new ConfigCommissionPolicy(markets, tax).rewardsOpen(context),
  ],
  [
    'the rewards of the shop referral',
    ['commission'],
    (context) => new ConfigMarketingPolicy(markets, tax).rewardsOpen(context),
  ],
  [
    'the benefits of the buyer club',
    ['platform-discounts', 'gifts-and-credit'],
    (context) => new ConfigMarketFacts(markets, tax).taxConfirmed(context),
  ],
];

const au = testCallContext(testMarketContext('AU', 'default'), 'system');
const zz = testCallContext(testMarketContext('ZZ', 'default'), 'system');

beforeEach(() => {
  tax.open = new Set(ADVISER_TOPICS);
  tax.down = false;
});

describe.each(READERS)('%s', (_name, topics, read) => {
  it('opens with its own topics and nothing else', async () => {
    tax.open = new Set();
    expect(await read(zz)).toBe(false);
    tax.open = new Set(ADVISER_TOPICS.filter((topic) => !topics.includes(topic)));
    expect(await read(zz)).toBe(false);
    for (const missing of topics) {
      tax.open = new Set(topics.filter((topic) => topic !== missing));
      expect(await read(zz)).toBe(false);
    }
    tax.open = new Set(topics);
    expect(await read(zz)).toBe(true);
  });

  it('stays closed while the old flag of the Market is off, whatever was answered', async () => {
    expect(await read(au)).toBe(false);
  });

  it('gives a fault as a fault, not as a "no"', async () => {
    tax.down = true;
    await expect(read(zz)).rejects.toThrow('tax.unavailable');
  });
});

describe('the promotions the platform pays for', () => {
  const deps = {
    unitOfWork: new FakeUnitOfWork(),
    policy: new ConfigPromotionsPolicy(markets, tax),
    settings: { find: () => Promise.resolve({ status: 'active' }) },
  } as unknown as PromotionsDependencies;
  const openTypes = async (context: CallContext): Promise<readonly CreatableType[]> => {
    const read = await activeSettings(deps, context);
    if (!read.ok) throw new Error(read.error.code);
    return CREATABLE_TYPES.filter((type) => taxAllowsType(read.value.rules, type));
  };
  const both: readonly CreatableType[] = ['BATCH_CODE', 'GIFT_WITH_PURCHASE'];
  const credit: readonly CreatableType[] = ['REFERRAL', 'CASHBACK'];

  it('open by type: discounts, credit, and what is both only with both answers', async () => {
    tax.open = new Set();
    expect(await openTypes(zz)).toEqual([]);
    tax.open = new Set(['gifts-and-credit']);
    expect(await openTypes(zz)).toEqual(credit);
    tax.open = new Set(['platform-discounts']);
    expect(await openTypes(zz)).toEqual(
      CREATABLE_TYPES.filter((type) => !both.includes(type) && !credit.includes(type)),
    );
    tax.open = new Set(['platform-discounts', 'gifts-and-credit']);
    expect(await openTypes(zz)).toEqual(CREATABLE_TYPES);
    expect(await openTypes(au)).toEqual([]);
  });

  it('are closed for a request when the answers cannot be read, and what sellers pay goes on', async () => {
    tax.down = true;
    expect(await openTypes(zz)).toEqual([]);
    // A caller whose refusal is kept for good is told to ask again instead.
    expect(await activeSettings(deps, zz, 'unavailable')).toEqual({
      ok: false,
      error: { code: 'promotions.unavailable' },
    });
  });
});
