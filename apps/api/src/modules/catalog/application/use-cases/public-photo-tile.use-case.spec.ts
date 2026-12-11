import { err } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  DEFAULT_STUDIO_SETTINGS,
  type PhotoStudioRepository,
  type StudioSettings,
} from '../ports/photo-studio.repository';
import { PublicPhotoTileQuery } from './public-photo-tile.use-case';

// The shop tile colour of photo studio 3j in memory: only a switched-on studio gives its colour,
// and nothing else of the settings is answered. The SQL read is proved with the settings specs.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

describe('catalog.public-photo-tile', () => {
  const market: MarketContext = testMarketContext('AU', 'default');
  const anonymous = testCallContext(market, 'anonymous', 'photo-tile-uc-abcdefgh');
  let settings: StudioSettings | null;
  let failing: boolean;

  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) =>
      failing ? Promise.resolve(err({ code: 'unit.failed' })) : work(),
  } as unknown as UnitOfWork;
  const photoStudio = {
    currentSettings: () => Promise.resolve(settings),
  } as unknown as PhotoStudioRepository;
  const query = new PublicPhotoTileQuery(gate, { unitOfWork, photoStudio });

  beforeEach(() => {
    settings = null;
    failing = false;
  });

  it('answers the studio background in upper case while the studio is on', async () => {
    settings = { ...DEFAULT_STUDIO_SETTINGS, version: 3, enabled: true, backgroundHex: '#faf7f2' };

    const result = await query.execute(anonymous, {});

    expect(result).toEqual({ ok: true, value: { backgroundHex: '#FAF7F2' } });
  });

  it('answers only the colour, nothing else of the settings', async () => {
    settings = { ...DEFAULT_STUDIO_SETTINGS, version: 1, enabled: true };

    const result = await query.execute(anonymous, {});

    if (!result.ok) throw new Error(result.error.code);
    expect(Object.keys(result.value)).toEqual(['backgroundHex']);
  });

  it('answers null for a Market that never saved settings or has the studio off', async () => {
    const never = await query.execute(anonymous, {});
    settings = { ...DEFAULT_STUDIO_SETTINGS, version: 2, enabled: false, backgroundHex: '#FAF7F2' };
    const off = await query.execute(anonymous, {});

    expect(never).toEqual({ ok: true, value: { backgroundHex: null } });
    expect(off).toEqual({ ok: true, value: { backgroundHex: null } });
  });

  it('answers null for a stored value that is not a plain hex colour', async () => {
    settings = { ...DEFAULT_STUDIO_SETTINGS, version: 2, enabled: true, backgroundHex: 'red' };

    const result = await query.execute(anonymous, {});

    expect(result).toEqual({ ok: true, value: { backgroundHex: null } });
  });

  it('is unavailable when the unit fails', async () => {
    failing = true;

    const result = await query.execute(anonymous, {});

    expect(result).toEqual({ ok: false, error: { code: 'photo-tile.unavailable' } });
  });
});
