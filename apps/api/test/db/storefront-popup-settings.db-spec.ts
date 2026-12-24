import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { PopupSettings } from '../../src/modules/storefront/domain/popup-settings';
import { PrismaPopupSettingsStore } from '../../src/modules/storefront/infrastructure/prisma-popup-settings.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The popup settings table (popup upgrade PR 2.4) as the application role, in both Market fixtures:
// versions are written once, one Market never sees another's, and the table CHECKs hold.

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('popup settings in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  // Each Market's rows are its own: the rest tells them apart.
  const restDays = code === TEST_MARKETS[0] ? 0 : 30;
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaPopupSettingsStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaPopupSettingsStore(persistence.service);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  const inUnit = <T>(target: typeof market, work: () => Promise<T>) =>
    persistence.unitOfWork
      .run(target, async () => ok(await work()))
      .then((r) => {
        if (!r.ok) throw new Error('refused');
        return r.value;
      });

  it('keeps versions insert-only per Market and refuses a repeated version', async () => {
    expect(await inUnit(market, () => store.latest(market))).toBeNull();
    const changedBy = uuid7() as Id<'Account'>;
    const changedAt = Temporal.Instant.from('2026-12-24T01:00:00Z');
    const settings: PopupSettings = { enabled: true, restDays, holdWithCart: true };
    const append = (version: number, next: PopupSettings) =>
      inUnit(market, () => store.append(market, { version, settings: next, changedAt, changedBy }));
    expect(await append(1, settings)).toBe(true);
    expect(await append(1, { ...settings, enabled: false })).toBe(false);
    expect(await inUnit(market, () => store.latest(market))).toEqual({
      version: 1,
      settings,
      changedAt,
    });
    expect(await append(2, { ...settings, enabled: false })).toBe(true);
    expect((await inUnit(market, () => store.latest(market)))?.settings.enabled).toBe(false);
    const theirs = await inUnit(other, () => store.latest(other));
    expect(theirs?.settings.restDays).not.toBe(restDays);
    await expect(
      sql.query(
        'UPDATE storefront.popup_settings_versions SET enabled = true WHERE market_id = $1',
        [code],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      sql.query('DELETE FROM storefront.popup_settings_versions WHERE market_id = $1', [code]),
    ).rejects.toThrow(/permission denied/);
  });

  it('refuses rows that break a table CHECK', async () => {
    const insert = (over: Record<string, unknown>) => {
      const row = { market: code, tenant: market.tenantId, version: 900, rest: 2, ...over };
      return sql.query(
        `INSERT INTO storefront.popup_settings_versions
           (market_id, version, tenant_id, enabled, rest_days, hold_with_cart, changed_at, changed_by)
         VALUES ($1, $2, $3, true, $4, false, now(), $5)`,
        [row.market, row.version, row.tenant, row.rest, uuid7()],
      );
    };
    await expect(insert({ version: 0 })).rejects.toThrow(/versions_version_check/);
    await expect(insert({ rest: -1 })).rejects.toThrow(/versions_rest_days_check/);
    await expect(insert({ rest: 31 })).rejects.toThrow(/versions_rest_days_check/);
    await expect(insert({ market: 'au' })).rejects.toThrow(/versions_market_id_check/);
    await expect(insert({ tenant: 'Default' })).rejects.toThrow(/versions_tenant_id_check/);
  });
});
