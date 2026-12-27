import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { MarketId } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  loadMarketConfigs,
  PAYOUT_TERMS_MAX_HOLD_DAYS,
  PAYOUT_TERMS_MIN_HOLD_DAYS,
  PAYOUT_TERMS_WEEKDAYS,
} from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { DatedPayoutTerms, firstPayoutNumbers, type DatedPayoutNumbers } from './payout-settings';
import {
  eligibleAtOf,
  holdDaysFor,
  localTimeToMinute,
  MAX_HOLD_DAYS,
  maskToWeekdays,
  MIN_HOLD_DAYS,
  minuteToLocalTime,
  PAYOUT_WEEKDAYS,
  weekdaysToMask,
  type MarketPayoutTermsConfig,
  type PayoutTerms,
} from './payout-terms';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const termsOf = (marketId: MarketId) => markets.get(marketId).commissionPayouts!.payoutTerms!;

/** The terms of a seller while nobody has changed anything: the Market file's, checked. */
function fromFile(config: MarketPayoutTermsConfig): PayoutTerms | null {
  const first = firstPayoutNumbers(config);
  if (first === null) return null;
  const dated = <T>(of: (number: number) => readonly { startsAt: null; value: T }[]) =>
    Object.fromEntries(Object.entries(first).map(([setting, number]) => [setting, of(number)]));
  const general = dated((value) => [{ startsAt: null, value }]);
  return new DatedPayoutTerms(
    general as unknown as DatedPayoutNumbers<number>,
    dated(() => []) as unknown as DatedPayoutNumbers<number | null>,
    { minimumCap: config.minimumMinorCap, firstPayoutManual: config.firstPayoutManual },
  ).at(Temporal.Instant.from('2027-01-01T00:00:00Z'));
}

describe('the code constants and the schema agree', () => {
  it('has the same hold bounds and weekdays in the domain and in the Market config schema', () => {
    expect([MIN_HOLD_DAYS, MAX_HOLD_DAYS]).toEqual([
      PAYOUT_TERMS_MIN_HOLD_DAYS,
      PAYOUT_TERMS_MAX_HOLD_DAYS,
    ]);
    expect([MIN_HOLD_DAYS, MAX_HOLD_DAYS]).toEqual([7, 60]);
    expect([...PAYOUT_WEEKDAYS]).toEqual([...PAYOUT_TERMS_WEEKDAYS]);
  });

  it('has the same bounds as the database CHECKs of the migration', () => {
    const sql = readFileSync(
      path.resolve(
        __dirname,
        '../../../../../../prisma/migrations/20261027140000_commission_payouts_terms_holds/migration.sql',
      ),
      'utf8',
    );
    const bounds = [...sql.matchAll(/BETWEEN (\d+) AND (\d+)/g)].map((m) => [m[1], m[2]]);
    const holdBounds = bounds.filter((b) => b[0] === '7');
    expect(holdBounds).toEqual([
      [String(MIN_HOLD_DAYS), String(MAX_HOLD_DAYS)],
      [String(MIN_HOLD_DAYS), String(MAX_HOLD_DAYS)],
      [String(MIN_HOLD_DAYS), String(MAX_HOLD_DAYS)],
    ]);
  });
});

describe.each(['AU', 'ZZ'] as const)('payout terms in market %s', (code) => {
  const marketId = testMarketContext(code, 'default').marketId;
  const market = termsOf(marketId);

  it('reads the first terms of the Market from its file', () => {
    expect(fromFile(market)).toEqual({
      weekdays: market.weekdays,
      localTime: market.localTime,
      holdDaysCarrier: market.holdDaysCarrier,
      holdDaysSellerClick: market.holdDaysSellerClick,
      minimumMinor: BigInt(market.minimumMinor),
      approvalMode: market.approvalMode,
      firstPayoutManual: market.firstPayoutManual,
    });
  });

  it('fails closed on a value of the file outside its limits', () => {
    for (const days of [MIN_HOLD_DAYS - 1, MAX_HOLD_DAYS + 1, 0, -1]) {
      expect(fromFile({ ...market, holdDaysCarrier: days })).toBeNull();
      expect(fromFile({ ...market, holdDaysSellerClick: days })).toBeNull();
    }
    const cap = market.minimumMinorCap;
    expect(fromFile({ ...market, minimumMinor: cap })).toMatchObject({ minimumMinor: BigInt(cap) });
    expect(fromFile({ ...market, minimumMinor: cap + 1 })).toBeNull();
    expect(fromFile({ ...market, minimumMinor: 0 })).toBeNull();
    expect(fromFile({ ...market, weekdays: [] })).toBeNull();
    expect(fromFile({ ...market, localTime: '24:00' })).toBeNull();
  });

  it('anchors a carrier delivery on the carrier hold and a click on the seller-click hold', () => {
    const terms = fromFile(market)!;
    const delivered = Temporal.Instant.from('2026-10-20T03:00:00Z');
    expect(holdDaysFor('carrier', terms)).toBe(market.holdDaysCarrier);
    expect(holdDaysFor('seller-click', terms)).toBe(market.holdDaysSellerClick);
    expect(eligibleAtOf(delivered, market.holdDaysCarrier).toString()).toBe(
      delivered.add({ hours: market.holdDaysCarrier * 24 }).toString(),
    );
  });
});

describe('the fixtures differ', () => {
  it('gives AU the owner values and ZZ its own, in its own currency units', () => {
    expect(termsOf(testMarketContext('AU', 'default').marketId)).toEqual({
      weekdays: ['TUE'],
      localTime: '10:00',
      holdDaysCarrier: 7,
      holdDaysSellerClick: 14,
      minimumMinor: 5000,
      minimumMinorCap: 100000,
      approvalMode: 'AUTO',
      firstPayoutManual: true,
    });
    const zz: MarketPayoutTermsConfig = termsOf(testMarketContext('ZZ', 'default').marketId);
    expect(zz).not.toEqual(termsOf(testMarketContext('AU', 'default').marketId));
    expect(zz.holdDaysCarrier).not.toBe(7);
    expect(markets.get(testMarketContext('ZZ', 'default').marketId).defaultCurrency).toBe('JPY');
  });

  it('rejects a Market config with out-of-bounds hold days or an unknown key (strict schema)', () => {
    // The bounds are enforced where the file is loaded, not only on write.
    const valid = JSON.parse(
      readFileSync(path.resolve(__dirname, '../../../../../../config/markets/AU.json'), 'utf8'),
    ) as { commissionPayouts: { payoutTerms: Record<string, unknown> } };
    const load = (patch: Record<string, unknown>) => {
      const dir = path.join(tmpdir(), `terms-${Math.random().toString(16).slice(2)}`);
      mkdirSync(dir, { recursive: true });
      const config = JSON.parse(JSON.stringify(valid)) as typeof valid;
      Object.assign(config.commissionPayouts.payoutTerms, patch);
      writeFileSync(path.join(dir, 'AU.json'), JSON.stringify(config));
      return () => loadMarketConfigs([dir], [testMarketContext('AU', 'default').marketId]);
    };
    expect(load({})).not.toThrow();
    expect(load({ holdDaysCarrier: 6 })).toThrow();
    // The minimum may not exceed its cap, and the cap is required.
    expect(load({ minimumMinor: 100_001 })).toThrow();
    expect(load({ minimumMinorCap: 0 })).toThrow();
    expect(load({ minimumMinorCap: undefined })).toThrow();
    expect(load({ holdDaysSellerClick: 61 })).toThrow();
    expect(load({ extra: 1 })).toThrow();
    expect(load({ localTime: '24:00' })).toThrow();
    expect(load({ weekdays: ['TUE', 'TUE'] })).toThrow();
    expect(load({ minimumMinor: 0 })).toThrow();
    expect(load({ approvalMode: 'SOMETIMES' })).toThrow();
    expect(load({ firstPayoutManual: 'yes' })).toThrow();
  });
});

describe('the stored forms', () => {
  it('round-trips weekdays and the local time through their stored forms', () => {
    for (let mask = 1; mask <= 127; mask += 1) {
      expect(weekdaysToMask(maskToWeekdays(mask))).toBe(mask);
    }
    expect(weekdaysToMask(['MON'])).toBe(1);
    expect(weekdaysToMask(['TUE'])).toBe(2);
    for (const minute of [0, 59, 600, 870, 1439]) {
      expect(localTimeToMinute(minuteToLocalTime(minute))).toBe(minute);
    }
    expect(localTimeToMinute('10:00')).toBe(600);
  });
});
