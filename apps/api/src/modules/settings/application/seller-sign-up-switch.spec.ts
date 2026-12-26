import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { NestedUnitOfWorkError } from '../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { SETTING_TARGET_IDS } from '../domain/audit';
import { findDefinition, SELLER_SIGN_UP_CODE } from '../domain/definitions';
import type { MarketSettingRepository } from './ports/market-setting.repository';
import { SettingsSellerSignUpSwitch, sellerSignUpDefaultOf } from './seller-sign-up-switch';

// The answer identity gets before it makes a seller account: the admin's stored switch, else the
// Market's own config, and closed on anything that cannot be read (seller sign-up journey PR 0.4).

const AU = testMarketContext('AU', 'default');
const ZZ = testMarketContext('ZZ', 'default');
const ask = (market: typeof AU) => testCallContext(market, 'system', 'seller-sign-up-01');
const unitOfWork = { run: (_market, work) => work() } as UnitOfWork;

function switchWith(find: MarketSettingRepository['find'], openIn: readonly string[] = []) {
  const logger = { error: jest.fn() };
  const settings = { find } as MarketSettingRepository;
  return {
    logger,
    sut: new SettingsSellerSignUpSwitch(
      { unitOfWork, settings },
      (market) => openIn.includes(market.marketId),
      logger,
    ),
  };
}
const stored = (value: string) => ({
  code: SELLER_SIGN_UP_CODE,
  value,
  version: 1,
  updatedAt: Temporal.Instant.from('2026-12-25T00:00:00Z'),
  updatedBy: '01990000-0000-7000-8000-0000000000ad' as Id<'Account'>,
});

describe('SettingsSellerSignUpSwitch', () => {
  it('follows the Market config while no admin has changed it', async () => {
    const { sut } = switchWith(() => Promise.resolve(null), ['ZZ']);
    expect(await sut.isOpen(ask(AU))).toBe(false);
    expect(await sut.isOpen(ask(ZZ))).toBe(true);
  });

  it("follows the admin's stored switch of that Market alone, over its config", async () => {
    const { sut } = switchWith(
      (market) => Promise.resolve(stored(market.marketId === 'AU' ? 'on' : 'off')),
      ['ZZ'],
    );
    expect(await sut.isOpen(ask(AU))).toBe(true);
    expect(await sut.isOpen(ask(ZZ))).toBe(false);
  });

  it.each([
    ['store-unreadable', () => Promise.reject(new Error('postgres://secret'))],
    ['stored-value-invalid', () => Promise.resolve(stored('yes'))],
  ])('is closed and logged on %s, even where the config is open', async (reason, find) => {
    const { sut, logger } = switchWith(find, ['AU', 'ZZ']);
    expect(await sut.isOpen(ask(ZZ))).toBe(false);
    expect(logger.error).toHaveBeenCalledWith({
      msg: 'settings.seller-sign-up-closed-on-failure',
      reason,
      marketId: 'ZZ',
      correlationId: 'seller-sign-up-01',
    });
  });

  it('does not hide a call from inside another unit as a closed Market', async () => {
    const { sut } = switchWith(() => Promise.reject(new NestedUnitOfWorkError()));
    await expect(sut.isOpen(ask(AU))).rejects.toThrow(NestedUnitOfWorkError);
  });

  it('shows the admin page the same starting value, and is off by definition', () => {
    const defaults = sellerSignUpDefaultOf(
      (market) => market.marketId === 'ZZ',
      () => 2,
    );
    const of = (market: typeof AU) => defaults(ask(market))(SELLER_SIGN_UP_CODE);
    expect([of(AU), of(ZZ)]).toEqual(['off', 'on']);
    expect(findDefinition(SELLER_SIGN_UP_CODE)).toMatchObject({
      defaultValue: 'off',
      safeValue: 'off',
    });
    expect(SETTING_TARGET_IDS as readonly string[]).toContain(SELLER_SIGN_UP_CODE);
  });
});
