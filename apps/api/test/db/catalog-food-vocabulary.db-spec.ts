import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaFoodVocabularyReader } from '../../src/modules/catalog/infrastructure/prisma-food-vocabulary.reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The read behind the buyer's food vocabulary (DA5) on PostgreSQL, for both Market fixtures: the
// options of the published revision only, every option field, archived and unpublished
// definitions left out, and the Market boundary. Codes are random so seeded rows never collide.

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('catalog food vocabulary read in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let reader: PrismaFoodVocabularyReader;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    reader = new PrismaFoodVocabularyReader(db.service);
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  const insert = async (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    await owner.query(
      `INSERT INTO catalog.${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
  };

  /** A multi-select definition with one revision holding `options`; published unless told not. */
  async function definition(
    target: typeof market,
    options: { code: string; labels: Record<string, string>; active?: boolean; merged?: string }[],
    { status = 'active', published = true }: { status?: string; published?: boolean } = {},
  ): Promise<string> {
    const base = { market_id: target.marketId, tenant_id: target.tenantId };
    const attributeCode = `fv-${uuid7().slice(-12)}`;
    const definitionId = uuid7();
    const revisionId = uuid7();
    await insert('attribute_definitions', {
      id: definitionId,
      ...base,
      code: attributeCode,
      data_type: 'multi-select',
      localizable: false,
      status,
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    await insert('attribute_definition_revisions', {
      id: revisionId,
      ...base,
      definition_id: definitionId,
      revision_no: 1,
      material: true,
      is_variant_option: false,
      bounds: '{}',
      names: JSON.stringify({ en: 'Contains' }),
      searchable: false,
      can_be_filter: false,
      author_kind: 'seed',
      created_at: T0.toString(),
    });
    for (const [position, option] of options.entries()) {
      await insert('attribute_definition_revision_options', {
        ...base,
        revision_id: revisionId,
        option_code: option.code,
        labels: JSON.stringify(option.labels),
        active: option.active ?? true,
        position,
        merged_into: option.merged ?? null,
      });
    }
    if (published) {
      await owner.query(
        `UPDATE catalog.attribute_definitions SET published_revision_id = $3
           WHERE market_id = $1 AND id = $2`,
        [target.marketId, definitionId, revisionId],
      );
    }
    return attributeCode;
  }

  const read = async (target: typeof market, codes: string[]) => {
    const result = await db.unitOfWork.run(
      target,
      async () => ok(await reader.publishedOptions(target, codes)),
      { readOnly: true },
    );
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  it('answers every option of the published revision with its fields', async () => {
    const contains = await definition(market, [
      { code: 'peanut', labels: { en: 'Peanut', fa: 'بادام زمینی' } },
      { code: 'milk', labels: { en: 'Milk' }, active: false },
      { code: 'egg', labels: { en: 'Egg' } },
      { code: 'eggs', labels: { en: 'Eggs' }, merged: 'egg' },
    ]);

    const answer = await read(market, [contains]);

    expect(answer.get(contains)).toEqual(
      expect.arrayContaining([
        {
          code: 'peanut',
          labels: { en: 'Peanut', fa: 'بادام زمینی' },
          active: true,
          position: 0,
          mergedInto: null,
        },
        { code: 'milk', labels: { en: 'Milk' }, active: false, position: 1, mergedInto: null },
        { code: 'egg', labels: { en: 'Egg' }, active: true, position: 2, mergedInto: null },
        { code: 'eggs', labels: { en: 'Eggs' }, active: true, position: 3, mergedInto: 'egg' },
      ]),
    );
    expect(answer.get(contains)).toHaveLength(4);
  });

  it('leaves out an archived definition, an unpublished one and an unknown code', async () => {
    const archived = await definition(market, [{ code: 'fish', labels: { en: 'Fish' } }], {
      status: 'archived',
    });
    const draft = await definition(market, [{ code: 'soy', labels: { en: 'Soy' } }], {
      published: false,
    });

    const answer = await read(market, [archived, draft, 'fv-unknown']);

    expect([...answer.keys()]).toEqual([]);
  });

  it("never answers another Market's definition", async () => {
    const theirs = await definition(other, [{ code: 'lupin', labels: { en: 'Lupin' } }]);

    const answer = await read(market, [theirs]);

    expect(answer.size).toBe(0);
  });
});
