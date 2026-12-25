import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaAppearanceLookStore } from '../../src/modules/storefront/infrastructure/prisma-appearance-look.store';
import {
  DEFAULT_LOOK,
  type AppearanceLook,
} from '../../src/modules/storefront/domain/appearance-look';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The appearance look table (storefront settings, Appearance tab) as the application role, in both
// Market fixtures: versions are written once, one Market never sees another's, a second save of
// one version is refused, the palettes round-trip, and the table CHECKs hold.

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

const OCEAN = {
  code: 'P1',
  name: 'Ocean',
  archived: false,
  colors: {
    primary: '#12355b',
    secondary: '#1d5f8a',
    highlight: '#ffd166',
    tint: '#e6eef6',
    text: '#0b1a2a',
    muted: '#4a5a6a',
    onAccent: 'text',
  },
} as const;

describe.each(TEST_MARKETS)('appearance look in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaAppearanceLookStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaAppearanceLookStore(persistence.service);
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

  it('keeps versions insert-only, round-trips the palettes and refuses a repeated version', async () => {
    expect(await inUnit(market, () => store.latest(market))).toBeNull();
    const by = uuid7() as Id<'Account'>;
    const at = Temporal.Instant.from('2026-12-17T01:00:00Z');
    const look: AppearanceLook = {
      ...DEFAULT_LOOK,
      defaultPalette: 'P1',
      buyerPalettes: ['P1', 'B'],
      customPalettes: [OCEAN],
      corners: 'round',
      textSize: 'larger',
      languagePicker: true,
      pickerLanguages: ['ar', 'fa', 'fil'],
    };
    expect(
      await inUnit(market, () =>
        store.append(market, { version: 1, look, changedAt: at, changedBy: by }),
      ),
    ).toBe(true);
    expect(
      await inUnit(market, () =>
        store.append(market, {
          version: 1,
          look: { ...look, corners: 'sharp' },
          changedAt: at,
          changedBy: by,
        }),
      ),
    ).toBe(false);
    const latest = await inUnit(market, () => store.latest(market));
    expect(latest).toMatchObject({ version: 1, look });
    const theirs = await inUnit(other, () => store.latest(other));
    expect(theirs?.look.customPalettes ?? []).toEqual([]);
  });

  it('refuses rows that break a table CHECK', async () => {
    const insert = (over: Record<string, unknown>) => {
      const row = {
        version: 900,
        default_palette: 'B',
        buyer_choice: true,
        buyer_palettes: ['B'],
        custom_palettes: '[]',
        corners: 'soft',
        text_size: 'standard',
        font_en_heading: 'default',
        font_en_body: 'default',
        font_fa: 'default',
        font_ar: 'default',
        ...over,
      };
      return sql.query(
        `INSERT INTO storefront.appearance_settings
           (market_id, tenant_id, version, default_palette, buyer_choice, buyer_palettes, custom_palettes,
            corners, text_size, font_en_heading, font_en_body, font_fa, font_ar, changed_at, changed_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, now(), $14)`,
        [
          market.marketId,
          market.tenantId,
          row.version,
          row.default_palette,
          row.buyer_choice,
          row.buyer_palettes,
          row.custom_palettes,
          row.corners,
          row.text_size,
          row.font_en_heading,
          row.font_en_body,
          row.font_fa,
          row.font_ar,
          uuid7(),
        ],
      );
    };
    await expect(insert({ default_palette: 'E' })).rejects.toThrow(
      /appearance_settings_default_palette_check/,
    );
    await expect(insert({ default_palette: 'P9' })).rejects.toThrow(
      /appearance_settings_default_palette_check/,
    );
    await expect(insert({ buyer_palettes: ['B', 'Z'] })).rejects.toThrow(
      /appearance_settings_buyer_palettes_check/,
    );
    await expect(insert({ custom_palettes: '{}' })).rejects.toThrow(
      /appearance_settings_custom_palettes_check/,
    );
    await expect(insert({ custom_palettes: JSON.stringify(Array(9).fill({})) })).rejects.toThrow(
      /appearance_settings_custom_palettes_check/,
    );
    await expect(insert({ corners: 'pill' })).rejects.toThrow(/appearance_settings_corners_check/);
    await expect(insert({ text_size: 'huge' })).rejects.toThrow(
      /appearance_settings_text_size_check/,
    );
    await expect(insert({ font_fa: 'Bad Font' })).rejects.toThrow(
      /appearance_settings_fonts_check/,
    );
    await expect(insert({ version: 0 })).rejects.toThrow(/appearance_settings_version_check/);
    await expect(insert({ buyer_palettes: null })).rejects.toThrow(/null value/);
    await expect(insert({})).resolves.toBeDefined();
    // A row written without the header columns (an API from before them) reads as "off".
    const { rows } = await sql.query<{ language_picker: boolean; picker_languages: string[] }>(
      `SELECT language_picker, picker_languages FROM storefront.appearance_settings
        WHERE market_id = $1 AND version = 900`,
      [market.marketId],
    );
    expect(rows).toEqual([{ language_picker: false, picker_languages: [] }]);
  });

  it('keeps bare language codes only in the picker list', async () => {
    const insert = (version: number, languages: readonly (string | null)[]) =>
      sql.query(
        `INSERT INTO storefront.appearance_settings
           (market_id, tenant_id, version, default_palette, buyer_choice, buyer_palettes, custom_palettes,
            corners, text_size, font_en_heading, font_en_body, font_fa, font_ar, changed_at, changed_by,
            language_picker, picker_languages)
         VALUES ($1, $2, $3, 'B', true, '{B}', '[]', 'soft', 'standard', 'default', 'default',
                 'default', 'default', now(), $4, true, $5)`,
        [market.marketId, market.tenantId, version, uuid7(), languages],
      );
    const refused = [['FA'], ['fa-IR'], ['fa,ar'], [''], ['fa', null], Array(51).fill('fa')];
    for (const bad of refused) {
      await expect(insert(901, bad)).rejects.toThrow(/appearance_settings_picker_languages_check/);
    }
    await expect(insert(901, ['fa', 'fil'])).resolves.toBeDefined();
    await expect(insert(902, [])).resolves.toBeDefined();
  });
});
