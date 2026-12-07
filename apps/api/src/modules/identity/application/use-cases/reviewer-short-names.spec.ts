import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import {
  TEST_MARKETS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { AccountState } from '../../domain/account';
import { ReviewerShortNames } from './reviewer-short-names.use-case';

// `reviewerShortNames` (reviews v2 phase 2): the public short name, anonymous rule, both Markets.

const START = Temporal.Instant.from('2026-12-06T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = (n: number) => {
  const parsed = parseId(`01990000-0000-7000-8000-${String(0xa000 + n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'Account'>;
};
const MARYAM = id(1);
const NAMELESS = id(2);
const ABROAD = id(3);
const SELLER_PERSON = id(4);
const UNCLEAN = id(5);

describe.each(TEST_MARKETS)('ReviewerShortNames in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const other = TEST_MARKETS.find((m) => m !== code)!;
  const fakes = new IdentityFakes();
  const seed = (
    accountId: Id<'Account'>,
    population: AccountState['population'],
    name: string | null,
    marketCode = code,
  ) =>
    fakes.seedAccount({
      id: accountId,
      marketId: marketCode as AccountState['marketId'],
      population,
      email: { typed: `${accountId}@example.com`, normalized: `${accountId}@example.com` },
      displayName: name,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
  seed(MARYAM, 'customer', 'Maryam Rahimi');
  seed(NAMELESS, 'customer', null);
  // Saved before its first word was listed (unified blocked words phase 4).
  seed(UNCLEAN, 'customer', 'Scumbag Smith');
  seed(ABROAD, 'customer', 'Ali Abroad', other);
  seed(SELLER_PERSON, 'seller', 'Seller Person');

  const admitsAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const read = new ReviewerShortNames(createUseCaseGate(markets, admitsAll), {
    contentFilter: { isBlocked: (_m, text) => /\bscumbag\b/i.test(text) },
    unitOfWork: fakes.unitOfWork,
    accounts: fakes.accountRepository,
  });
  const anonymous = testCallContext(market, 'anonymous', 'reviewer-names-0001');

  it('answers the short name only, for a signed-out reader', async () => {
    const result = await read.execute(anonymous, { accountIds: [MARYAM] });
    expect(result).toEqual({ ok: true, value: [{ accountId: MARYAM, shortName: 'Maryam R.' }] });
  });

  it('leaves out nameless, other-Market, other-population and malformed ids', async () => {
    const result = await read.execute(anonymous, {
      accountIds: [NAMELESS, ABROAD, SELLER_PERSON, 'not-an-id'],
    });
    expect(result).toEqual({ ok: true, value: [] });
  });

  it('leaves out a short name with a blocked word, so the review shows Verified buyer', async () => {
    const result = await read.execute(anonymous, { accountIds: [UNCLEAN, MARYAM] });
    expect(result).toEqual({ ok: true, value: [{ accountId: MARYAM, shortName: 'Maryam R.' }] });
  });

  it('refuses more than 100 ids', async () => {
    const many = Array.from({ length: 101 }, (_, n) => id(100 + n));
    const result = await read.execute(anonymous, { accountIds: many });
    expect(result.ok).toBe(false);
  });
});
