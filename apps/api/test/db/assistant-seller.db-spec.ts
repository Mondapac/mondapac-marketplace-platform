import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import {
  DEFAULT_SELLER_ASSISTANT_SETTINGS,
  type SellerAssistantSettings,
} from '../../src/modules/assistant/domain/seller-assistant-settings';
import {
  PrismaSellerSettingsRepository,
  PrismaSellerUsageRepository,
} from '../../src/modules/assistant/infrastructure/prisma-seller-assistant.repositories';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The seller assistant's stores as the application role, in both Market fixtures (seller assistant
// phase 0, PR 1): the settings are insert-only versions read back field by field in their own
// Market; the team's month counter never passes its limit, also under concurrent messages; the
// day's spend adds up; the CHECKs refuse what the API refuses.

const T0 = Temporal.Instant.from('2026-12-07T09:00:00Z');
const CHECK = '23514';
const DENIED = '42501';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
let nextSeller = 0x5e11e0;

describe.each(TEST_MARKETS)('seller assistant stores in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let settings: PrismaSellerSettingsRepository;
  let usage: PrismaSellerUsageRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    settings = new PrismaSellerSettingsRepository(db.service);
    usage = new PrismaSellerUsageRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  const inUnit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };
  const latestVersion = async (target: MarketContext) =>
    (await inUnit(target, () => settings.latest(target)))?.version ?? 0;
  const append = (
    target: MarketContext,
    version: number,
    value: SellerAssistantSettings,
    offReason: string | null = null,
  ) =>
    inUnit(target, () =>
      settings.append(target, {
        version,
        settings: value,
        changedAt: T0,
        changedBy: ADMIN,
        offReason,
      }),
    );

  it('stores every field as a new version and reads it back, in its own Market only', async () => {
    const otherBefore = await inUnit(other, () => settings.latest(other));
    const version = (await latestVersion(market)) + 1;
    const next: SellerAssistantSettings = {
      enabled: true,
      userMessagesPer10Minutes: 7,
      sellerFilesPerHour: 3,
      liveChangeSetsPerSeller: 11,
      maxRowsPerFile: 1500,
      features: ['price-list', 'photo-pdf'],
      retention: 'none',
    };
    expect(await append(market, version, next)).toBe(true);
    expect(await inUnit(market, () => settings.latest(market))).toEqual({
      version,
      settings: next,
      changedAt: T0,
    });
    // A second save from the same version is refused: the caller says "reload".
    expect(await append(market, version, DEFAULT_SELLER_ASSISTANT_SETTINGS)).toBe(false);
    expect(await inUnit(other, () => settings.latest(other))).toEqual(otherBefore);
  });

  it('stores a reason only on a version that switches it off', async () => {
    const version = (await latestVersion(market)) + 1;
    expect(await append(market, version, DEFAULT_SELLER_ASSISTANT_SETTINGS, 'Pilot paused')).toBe(
      true,
    );
    const { rows } = await sql.query<{ off_reason: string }>(
      `SELECT off_reason FROM assistant.seller_settings WHERE market_id = $1 AND version = $2`,
      [code, version],
    );
    expect(rows).toEqual([{ off_reason: 'Pilot paused' }]);
  });

  it('keeps the settings insert-only for the application role', async () => {
    await expect(
      sql.query(`UPDATE assistant.seller_settings SET enabled = false WHERE market_id = $1`, [
        code,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM assistant.seller_settings WHERE market_id = $1`, [code]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM assistant.seller_usage_months WHERE market_id = $1`, [code]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM assistant.seller_spend_days WHERE market_id = $1`, [code]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('refuses what the API refuses: limits, features, a reason on a switched-on row', async () => {
    const insert = (columns: Record<string, unknown>) => {
      const row = {
        market_id: code,
        version: 100_000 + Math.floor(Math.random() * 1_000_000),
        tenant_id: market.tenantId,
        enabled: false,
        user_messages_per_10_minutes: 10,
        seller_files_per_hour: 10,
        live_change_sets_per_seller: 20,
        max_rows_per_file: 2000,
        features: ['price-list'],
        retention: '30-days',
        off_reason: null,
        changed_at: new Date(T0.epochMilliseconds),
        changed_by: ADMIN,
        ...columns,
      };
      const names = Object.keys(row);
      return sql.query(
        `INSERT INTO assistant.seller_settings (${names.join(', ')})
         VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')})`,
        Object.values(row),
      );
    };
    await expect(insert({ max_rows_per_file: 2001 })).rejects.toMatchObject({ code: CHECK });
    await expect(insert({ user_messages_per_10_minutes: 0 })).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert({ features: ['price-list', 'anything'] })).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert({ retention: '12-months' })).rejects.toMatchObject({ code: CHECK });
    await expect(insert({ enabled: true, off_reason: 'Why' })).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert({ off_reason: ' padded ' })).rejects.toMatchObject({ code: CHECK });
  });

  it("counts the team's month up to its limit and no further, also under concurrent messages", async () => {
    const seller = id<'Seller'>(nextSeller++);
    const month = Temporal.PlainDate.from('2026-12-01');
    const take = (limit: number) =>
      inUnit(market, () => usage.takeMessage(market, seller, month, limit));
    expect(await take(0)).toBe(false);
    const first = await Promise.all(Array.from({ length: 6 }, () => take(4)));
    expect(first.filter(Boolean)).toHaveLength(4);
    expect(await inUnit(market, () => usage.messagesIn(market, seller, month))).toBe(4);
    expect(await take(4)).toBe(false);
    // A raised plan (or override) gives room again; the next month starts from nothing.
    expect(await take(5)).toBe(true);
    const next = Temporal.PlainDate.from('2027-01-01');
    expect(await inUnit(market, () => usage.messagesIn(market, seller, next))).toBe(0);
    // The other Market never sees this seller's count.
    expect(await inUnit(other, () => usage.messagesIn(other, seller, month))).toBe(0);
  });

  it("adds up the seller's day spend, rounding micro-dollars up and ignoring nothing spent", async () => {
    const seller = id<'Seller'>(nextSeller++);
    const day = Temporal.PlainDate.from('2026-12-07');
    const add = (microUsd: number) =>
      inUnit(market, () => usage.addSpend(market, seller, day, microUsd));
    await Promise.all([add(100), add(250.2), add(0)]);
    expect(await inUnit(market, () => usage.spendOn(market, seller, day))).toBe(351);
    expect(
      await inUnit(market, () =>
        usage.spendOn(market, seller, Temporal.PlainDate.from('2026-12-08')),
      ),
    ).toBe(0);
    expect(await inUnit(other, () => usage.spendOn(other, seller, day))).toBe(0);
  });
});
