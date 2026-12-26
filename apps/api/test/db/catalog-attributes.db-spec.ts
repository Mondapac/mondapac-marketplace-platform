import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { SeedCategoryTree } from '../../src/modules/catalog/application/use-cases/seed-category-tree.use-case';
import { PrismaOwnCatalogReader } from '../../src/modules/catalog/infrastructure/prisma-own-catalog.reader';
import { SeedAttributes } from '../../src/modules/catalog/application/use-cases/seed-attributes.use-case';
import { UpgradeCoreGroups } from '../../src/modules/catalog/application/use-cases/upgrade-core-groups.use-case';
import { countryListOptions } from '../../src/modules/catalog/domain/iso-countries';
import {
  ZZ_ATTRIBUTE_DEFINITIONS,
  ZZ_ATTRIBUTE_FAMILIES,
} from '../../src/modules/catalog/infrastructure/seed/zz.attributes.seed';
import { CATEGORY_SEED } from '../../src/modules/catalog/application/ports/category-seed';
import { CheckedInCategorySeed } from '../../src/modules/catalog/infrastructure/seed/checked-in-category-seed';
import { ATTRIBUTE_SEED } from '../../src/modules/catalog/application/ports/attribute-seed';
import { CheckedInAttributeSeed } from '../../src/modules/catalog/infrastructure/seed/checked-in-attribute-seed';
import { ZZ_CATEGORY_TREE } from '../../src/modules/catalog/infrastructure/seed/zz.category-tree.seed';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { CLAIM_TEXT_MATCHER } from '../../src/modules/catalog/application/ports/claim-text-matcher';
import { cleanClaimTextMatcher } from '../support/clean-claim-text-matcher.fake';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import { PrismaAttributeRepository } from '../../src/modules/catalog/infrastructure/prisma-attribute.repository';
import { createPersistence, marketOf } from './persistence-support';
import {
  catalogAttributesOwnerTestDatabaseUrl,
  catalogAttributesTestDatabaseUrl,
} from './test-database';
import { sqlState } from './sql-state';

// Catalog slice 3 on PostgreSQL (catalog data design 3.3, 5.1, 7), for both Market fixtures: the
// constraints, the insert-only revisions and the grants of the migration, and the seed use case
// run twice through the real application.

const T0 = '2026-10-08T00:00:00Z';
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('catalog attributes in market %s (database integration)', (code) => {
  const market = marketOf(code);
  let app: NestExpressApplication;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    sql = new Client({ connectionString: catalogAttributesTestDatabaseUrl() });
    owner = new Client({ connectionString: catalogAttributesOwnerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    ({ app } = await createTestApp({
      env: { DATABASE_URL: catalogAttributesTestDatabaseUrl() },
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(Temporal.Instant.from(T0)))
          // The seeds are checked against a vocabulary; these specs test the SQL, not the words.
          .overrideProvider(CLAIM_TEXT_MATCHER)
          .useValue(cleanClaimTextMatcher)
          // Only the fixture Market's seeds: the launch Market's starter file is not this spec's subject.
          .overrideProvider(CATEGORY_SEED)
          .useValue(new CheckedInCategorySeed({ ZZ: ZZ_CATEGORY_TREE }))
          .overrideProvider(ATTRIBUTE_SEED)
          .useValue(
            new CheckedInAttributeSeed({
              ZZ: { definitions: ZZ_ATTRIBUTE_DEFINITIONS, families: ZZ_ATTRIBUTE_FAMILIES },
            }),
          ),
    }));
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
    await owner.end();
  });

  const seedContext = () => testCallContext(market, 'system', `db-catalog-seed-${randomUUID()}`);

  async function insertDefinition(overrides: Record<string, unknown> = {}): Promise<string> {
    const id = uuid7();
    const row = {
      id,
      market_id: market.marketId,
      tenant_id: market.tenantId,
      code: `t-${randomUUID().slice(0, 12)}`,
      data_type: 'text',
      localizable: false,
      status: 'active',
      created_by_kind: 'seed',
      version: 1,
      created_at: T0,
      ...overrides,
    };
    const columns = Object.keys(row);
    await sql.query(
      `INSERT INTO catalog.attribute_definitions (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
    return id;
  }

  async function insertRevision(definitionId: string, no = 1): Promise<string> {
    const id = uuid7();
    await sql.query(
      `INSERT INTO catalog.attribute_definition_revisions
        (id, market_id, tenant_id, definition_id, revision_no, material, is_variant_option, bounds, names, author_kind, created_at)
       VALUES ($1, $2, $3, $4, $5, false, false, '{}', '{"xx":"Name"}', 'seed', $6)`,
      [id, market.marketId, market.tenantId, definitionId, no, T0],
    );
    return id;
  }

  it('checks code, data type, status and creator kind of a definition', async () => {
    const insert = (overrides: Record<string, unknown>) =>
      sqlState(
        sql,
        `INSERT INTO catalog.attribute_definitions
          (id, market_id, tenant_id, code, data_type, localizable, status, created_by_kind, version, created_at)
         VALUES ($1, $2, $3, $4, $5, false, $6, $7, 1, $8)`,
        [
          uuid7(),
          market.marketId,
          market.tenantId,
          overrides.code ?? `c-${randomUUID().slice(0, 10)}`,
          overrides.dataType ?? 'text',
          overrides.status ?? 'active',
          overrides.kind ?? 'seed',
          T0,
        ],
      );
    expect(await insert({ code: 'Upper' })).toBe('23514');
    expect(await insert({ dataType: 'blob' })).toBe('23514');
    // 'measure' (number with a unit) is a data type since attributes A3.
    expect(await insert({ dataType: 'measure' })).toBeNull();
    // 'draft' is a status since attributes A2; any other word is still refused.
    expect(await insert({ status: 'pending' })).toBe('23514');
    expect(await insert({ status: 'draft' })).toBeNull();
    expect(await insert({ kind: 'robot' })).toBe('23514');
    expect(await insert({})).toBeNull();
    const code = `dup-${randomUUID().slice(0, 8)}`;
    expect(await insert({ code })).toBeNull();
    expect(await insert({ code })).toBe('23505');
  });

  it('keeps every revision table insert-only: 42501 for the application, 23001 for the owner', async () => {
    const definition = await insertDefinition({ data_type: 'select' });
    const revision = await insertRevision(definition);
    await sql.query(
      `INSERT INTO catalog.attribute_definition_revision_options
        (market_id, tenant_id, revision_id, option_code, labels, active, position)
       VALUES ($1, $2, $3, 'red', '{"xx":"Red"}', true, 0)`,
      [market.marketId, market.tenantId, revision],
    );
    const familyId = uuid7();
    await sql.query(
      `INSERT INTO catalog.attribute_families
        (id, market_id, tenant_id, code, status, created_by_kind, version, created_at)
       VALUES ($1, $2, $3, $4, 'active', 'seed', 1, $5)`,
      [familyId, market.marketId, market.tenantId, `f-${randomUUID().slice(0, 10)}`, T0],
    );
    const familyRevision = uuid7();
    await sql.query(
      `INSERT INTO catalog.attribute_family_revisions
        (id, market_id, tenant_id, family_id, revision_no, groups, author_kind, created_at)
       VALUES ($1, $2, $3, $4, 1, '[]', 'seed', $5)`,
      [familyRevision, market.marketId, market.tenantId, familyId, T0],
    );
    const cases = [
      ['attribute_definition_revisions', 'material = true', 'id', revision],
      ['attribute_definition_revision_options', 'active = false', 'revision_id', revision],
      ['attribute_family_revisions', "groups = '[{}]'", 'id', familyRevision],
    ] as const;
    for (const [table, set, key, value] of cases) {
      // The application holds no UPDATE or DELETE privilege on these tables at all.
      expect(
        await sqlState(sql, `UPDATE catalog.${table} SET ${set} WHERE ${key} = $1`, [value]),
      ).toBe('42501');
      expect(await sqlState(sql, `DELETE FROM catalog.${table} WHERE ${key} = $1`, [value])).toBe(
        '42501',
      );
      expect(await sqlState(sql, `TRUNCATE catalog.${table}`)).toBe('42501');
      // The owner is stopped by the trigger.
      expect(
        await sqlState(owner, `UPDATE catalog.${table} SET ${set} WHERE ${key} = $1`, [value]),
      ).toBe('23001');
      expect(await sqlState(owner, `DELETE FROM catalog.${table} WHERE ${key} = $1`, [value])).toBe(
        '23001',
      );
      expect(await sqlState(owner, `TRUNCATE catalog.${table} CASCADE`)).toBe('23001');
    }
    const unchanged = await sql.query<{ material: boolean; active: boolean }>(
      `SELECT r.material, o.active FROM catalog.attribute_definition_revisions r
         JOIN catalog.attribute_definition_revision_options o ON o.revision_id = r.id
        WHERE r.id = $1`,
      [revision],
    );
    expect(unchanged.rows).toEqual([{ material: false, active: true }]);
  });

  it('checks revision author, names, bounds and option shape', async () => {
    const definition = await insertDefinition();
    const insertRevisionRow = (
      names: string,
      bounds: string,
      kind: string,
      account: string | null,
    ) =>
      sqlState(
        sql,
        `INSERT INTO catalog.attribute_definition_revisions
          (id, market_id, tenant_id, definition_id, revision_no, material, is_variant_option, bounds, names, author_kind, author_account_id, created_at)
         VALUES ($1, $2, $3, $4, $5, false, false, $6, $7, $8, $9, $10)`,
        [
          uuid7(),
          market.marketId,
          market.tenantId,
          definition,
          sequence + 100,
          bounds,
          names,
          kind,
          account,
          T0,
        ],
      );
    expect(await insertRevisionRow('{}', '{}', 'seed', null)).toBe('23514');
    expect(await insertRevisionRow('[]', '{}', 'seed', null)).toBe('23514');
    expect(await insertRevisionRow('{"xx":"A"}', '[]', 'seed', null)).toBe('23514');
    expect(await insertRevisionRow('{"xx":"A"}', '{}', 'seed', uuid7())).toBe('23514');
    expect(await insertRevisionRow('{"xx":"A"}', '{}', 'admin', null)).toBe('23514');

    const revision = await insertRevision(definition, 1);
    const insertOption = (code: string, labels: string, position: number) =>
      sqlState(
        sql,
        `INSERT INTO catalog.attribute_definition_revision_options
          (market_id, tenant_id, revision_id, option_code, labels, active, position)
         VALUES ($1, $2, $3, $4, $5, true, $6)`,
        [market.marketId, market.tenantId, revision, code, labels, position],
      );
    expect(await insertOption('Red', '{"xx":"Red"}', 0)).toBe('23514');
    expect(await insertOption('red', '{}', 0)).toBe('23514');
    expect(await insertOption('red', '{"xx":"Red"}', -1)).toBe('23514');
    expect(await insertOption('red', '{"xx":"Red"}', 0)).toBeNull();
    expect(await insertOption('red', '{"xx":"Red"}', 1)).toBe('23505');
    expect(await sqlState(sql, 'SELECT 1')).toBeNull();
  });

  it('repeats no revision number and points only at its own revision', async () => {
    const first = await insertDefinition();
    const second = await insertDefinition();
    await insertRevision(first, 1);
    expect(await sqlState(sql, 'SELECT 1')).toBeNull();
    await expect(insertRevision(first, 1)).rejects.toMatchObject({ code: '23505' });
    const foreign = await insertRevision(second, 1);
    expect(
      await sqlState(
        sql,
        'UPDATE catalog.attribute_definitions SET published_revision_id = $2 WHERE id = $1',
        [first, foreign],
      ),
    ).toBe('23503');
  });

  it('has no DELETE on the attribute tables, no UPDATE of code or flags, and a guarded type', async () => {
    const id = await insertDefinition();
    expect(
      await sqlState(sql, 'DELETE FROM catalog.attribute_definitions WHERE id = $1', [id]),
    ).toBe('42501');
    for (const column of ["code = 'renamed'", 'localizable = true']) {
      expect(
        await sqlState(sql, `UPDATE catalog.attribute_definitions SET ${column} WHERE id = $1`, [
          id,
        ]),
      ).toBe('42501');
    }
    // The type has a column grant since attributes A8 (convert type), but the guard trigger
    // refuses every change that is not one of the two listed conversions with a new revision.
    expect(
      await sqlState(
        sql,
        "UPDATE catalog.attribute_definitions SET data_type = 'integer' WHERE id = $1",
        [id],
      ),
    ).toBe('23001');
    expect(await sqlState(sql, 'DELETE FROM catalog.attribute_families')).toBe('42501');
    expect(
      await sqlState(sql, "UPDATE catalog.attribute_families SET code = 'renamed' WHERE false"),
    ).toBe('42501');
  });

  it('seeds the Market once: ZZ gets its definitions and family, AU stays empty, a rerun changes nothing', async () => {
    const seed = app.get(SeedAttributes);
    const first = await seed.execute(seedContext(), {});
    const second = await seed.execute(seedContext(), {});
    expect(first.ok && second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value).toEqual({ definitions: 0, families: 0 });

    const definitions = await sql.query<{
      code: string;
      version: number;
      revision: string | null;
      material: boolean;
    }>(
      `SELECT d.code, d.version, d.published_revision_id AS revision, r.material
         FROM catalog.attribute_definitions d
         LEFT JOIN catalog.attribute_definition_revisions r
           ON r.market_id = d.market_id AND r.id = d.published_revision_id
        WHERE d.market_id = $1 AND d.code = ANY($2)`,
      [market.marketId, ZZ_ATTRIBUTE_DEFINITIONS.map((entry) => entry.code)],
    );
    const families = await sql.query<{ code: string; revision: string | null }>(
      `SELECT code, published_revision_id AS revision FROM catalog.attribute_families
        WHERE market_id = $1 AND code = ANY($2)`,
      [market.marketId, ZZ_ATTRIBUTE_FAMILIES.map((entry) => entry.code)],
    );
    if (code !== 'ZZ') {
      expect(definitions.rows).toHaveLength(0);
      expect(families.rows).toHaveLength(0);
      return;
    }
    expect(definitions.rows).toHaveLength(ZZ_ATTRIBUTE_DEFINITIONS.length);
    expect(definitions.rows.every((row) => row.version === 1 && row.revision !== null)).toBe(true);
    for (const seeded of ZZ_ATTRIBUTE_DEFINITIONS) {
      expect(definitions.rows.find((row) => row.code === seeded.code)?.material).toBe(
        seeded.material,
      );
    }
    expect(families.rows).toHaveLength(ZZ_ATTRIBUTE_FAMILIES.length);
    expect(families.rows.every((row) => row.revision !== null)).toBe(true);
    const options = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM catalog.attribute_definition_revision_options o
         JOIN catalog.attribute_definitions d
           ON d.market_id = o.market_id AND d.published_revision_id = o.revision_id
        WHERE o.market_id = $1 AND d.code = ANY($2)`,
      [market.marketId, ZZ_ATTRIBUTE_DEFINITIONS.map((entry) => entry.code)],
    );
    expect(Number(options.rows[0]?.n)).toBe(
      ZZ_ATTRIBUTE_DEFINITIONS.reduce((sum, entry) => sum + entry.options.length, 0),
    );
  });

  it('reads the product form of a family: fields with labels, options in order, and only this Market', async () => {
    await app.get(SeedAttributes).execute(seedContext(), {});
    await app.get(SeedCategoryTree).execute(seedContext(), {});
    const persistence = createPersistence({ databaseUrl: catalogAttributesTestDatabaseUrl() });
    try {
      const reader = new PrismaOwnCatalogReader(persistence.service, {
        taxCategoryCodes: () => [],
      });
      const load = (familyCode: string) =>
        persistence.unitOfWork
          .run(
            market,
            async () => ({
              ok: true as const,
              value: await reader.productForm(market, familyCode),
            }),
            { readOnly: true },
          )
          .then((result) => (result.ok ? result.value : null));
      const unknown = await load('no-such-family');
      expect(unknown?.fields).toEqual([]);
      const form = await load(ZZ_ATTRIBUTE_FAMILIES[0]!.code);
      const own = await sql.query<{ id: string }>(
        'SELECT id FROM catalog.platform_categories WHERE market_id = $1 AND status = $2 AND published_revision_id IS NOT NULL',
        [market.marketId, 'active'],
      );
      expect(form?.categories.map((category) => category.categoryId).sort()).toEqual(
        own.rows.map((row) => row.id).sort(),
      );
      if (code !== 'ZZ') {
        expect(form?.fields).toEqual([]);
        return;
      }
      const family = ZZ_ATTRIBUTE_FAMILIES[0]!;
      const entries = family.groups.flatMap((group) => group.attributes);
      expect(form?.fields.map((field) => field.code)).toEqual(entries.map((entry) => entry.code));
      expect(form?.fields.find((field) => field.code === 'brand')?.required).toBe(true);
      const colour = form?.fields.find((field) => field.code === 'colour');
      expect(colour?.isVariantOption).toBe(true);
      expect(colour?.options.map((option) => option.code)).toEqual(['red', 'green']);
      expect(colour?.options[0]?.labels).toEqual({ ja: 'Red', en: 'Rouge' });
      expect(form?.categories.length).toBeGreaterThan(0);
    } finally {
      await persistence.close();
    }
  });

  it('builds the schema of a seeded family from the published revisions, and none for an unknown one (4c-5b)', async () => {
    await app.get(SeedAttributes).execute(seedContext(), {});
    const persistence = createPersistence({ databaseUrl: catalogAttributesTestDatabaseUrl() });
    try {
      const attributes = new PrismaAttributeRepository(persistence.service);
      const load = (familyCode: string) =>
        persistence.unitOfWork
          .run(market, async () => ({
            ok: true as const,
            value: await attributes.loadSchema(market, familyCode),
          }))
          .then((result) => (result.ok ? result.value : null));
      expect(await load('no-such-family')).toBeNull();
      const seeded = ZZ_ATTRIBUTE_FAMILIES[0]!;
      const schema = await load(seeded.code);
      if (code !== 'ZZ') {
        expect(schema).toBeNull();
        return;
      }
      expect(schema?.schemaRef.familyCode).toBe(seeded.code);
      expect(schema?.fields.map((field) => field.code).sort()).toEqual(
        seeded.groups.flatMap((group) => group.attributes.map((entry) => entry.code)).sort(),
      );
      expect(schema?.schemaRef.definitionRevisionIds).toHaveLength(schema?.fields.length ?? -1);

      // A newer revision of the family that is not the published one changes nothing (3.3 rule 1).
      const published = await sql.query<{ id: string; family_id: string }>(
        `SELECT r.id, r.family_id FROM catalog.attribute_families f
           JOIN catalog.attribute_family_revisions r
             ON r.market_id = f.market_id AND r.id = f.published_revision_id
          WHERE f.market_id = $1 AND f.code = $2`,
        [market.marketId, seeded.code],
      );
      await sql.query(
        `INSERT INTO catalog.attribute_family_revisions
           (id, market_id, tenant_id, family_id, revision_no, groups, author_kind, created_at)
         VALUES ($1, $2, $3, $4, 99, '[]', 'seed', $5)`,
        [uuid7(), market.marketId, market.tenantId, published.rows[0]!.family_id, T0],
      );
      const again = await load(seeded.code);
      expect(again?.schemaRef.familyRevisionId).toBe(published.rows[0]!.id);
    } finally {
      await persistence.close();
    }
  });

  it("keeps a measure's unit settings and bounds in the revision and puts them on its schema field (attributes A3)", async () => {
    const definitionId = await insertDefinition({
      code: `net-${randomUUID().slice(0, 8)}`,
      data_type: 'measure',
    });
    const revisionId = uuid7();
    const settings = { dimension: 'mass', units: ['g', 'kg'], defaultUnit: 'g', decimals: 2 };
    await sql.query(
      `INSERT INTO catalog.attribute_definition_revisions
        (id, market_id, tenant_id, definition_id, revision_no, material, is_variant_option, bounds, names, author_kind, created_at)
       VALUES ($1, $2, $3, $4, 1, false, false, $5, '{"xx":"Net weight"}', 'seed', $6)`,
      [
        revisionId,
        market.marketId,
        market.tenantId,
        definitionId,
        JSON.stringify({ min: 1, max: 5000, measure: settings }),
        T0,
      ],
    );
    await sql.query(
      `UPDATE catalog.attribute_definitions SET published_revision_id = $3 WHERE market_id = $1 AND id = $2`,
      [market.marketId, definitionId, revisionId],
    );
    const definition = await sql.query<{ code: string }>(
      `SELECT code FROM catalog.attribute_definitions WHERE market_id = $1 AND id = $2`,
      [market.marketId, definitionId],
    );
    const familyId = uuid7();
    const familyRevisionId = uuid7();
    const familyCode = `fam-${randomUUID().slice(0, 8)}`;
    await sql.query(
      `INSERT INTO catalog.attribute_families (id, market_id, tenant_id, code, status, created_by_kind, version, created_at)
       VALUES ($1, $2, $3, $4, 'active', 'seed', 1, $5)`,
      [familyId, market.marketId, market.tenantId, familyCode, T0],
    );
    await sql.query(
      `INSERT INTO catalog.attribute_family_revisions (id, market_id, tenant_id, family_id, revision_no, groups, author_kind, created_at)
       VALUES ($1, $2, $3, $4, 1, $5, 'seed', $6)`,
      [
        familyRevisionId,
        market.marketId,
        market.tenantId,
        familyId,
        JSON.stringify([
          {
            groupCode: 'core',
            attributes: [
              { code: definition.rows[0]!.code, required: true, isVariantOption: false },
            ],
          },
        ]),
        T0,
      ],
    );
    await sql.query(
      `UPDATE catalog.attribute_families SET published_revision_id = $3 WHERE market_id = $1 AND id = $2`,
      [market.marketId, familyId, familyRevisionId],
    );

    const persistence = createPersistence({ databaseUrl: catalogAttributesTestDatabaseUrl() });
    try {
      const attributes = new PrismaAttributeRepository(persistence.service);
      const schema = await persistence.unitOfWork
        .run(market, async () => ({
          ok: true as const,
          value: await attributes.loadSchema(market, familyCode),
        }))
        .then((result) => (result.ok ? result.value : null));
      expect(schema?.fields).toHaveLength(1);
      expect(schema?.fields[0]).toMatchObject({
        dataType: 'measure',
        required: true,
        bounds: { min: 1, max: 5000 },
        measure: settings,
      });
    } finally {
      await persistence.close();
    }
  });

  it('refuses to roll the measure migration back while a measure definition exists, and changes nothing (attributes A3)', async () => {
    await insertDefinition({ code: `net-${randomUUID().slice(0, 8)}`, data_type: 'measure' });
    const down = readFileSync(
      join(
        __dirname,
        '../../../../prisma/migrations/20261103150000_catalog_attribute_measure/down.sql',
      ),
      'utf8',
    );
    try {
      // The ALTER restores the earlier CHECK, which a measure row violates; the statement fails
      // as a whole, so the widened CHECK stays and the row stays valid.
      expect(await sqlState(owner, down)).toBe('23514');
    } finally {
      await owner.query('RESET lock_timeout; RESET statement_timeout');
    }
    const kept = await sql.query<{ n: string }>(
      `SELECT count(*) AS n FROM catalog.attribute_definitions WHERE market_id = $1 AND data_type = 'measure'`,
      [market.marketId],
    );
    expect(Number(kept.rows[0]!.n)).toBeGreaterThan(0);
  });

  it('brings the seeded Market to the Core and the country list once, as the system (core group phase 3)', async () => {
    await app.get(SeedAttributes).execute(seedContext(), {});
    const upgrade = app.get(UpgradeCoreGroups);
    const first = await upgrade.execute(seedContext(), {});
    const second = await upgrade.execute(seedContext(), {});
    if (!first.ok || !second.ok) throw new Error('upgrade refused');
    // Families other tests of this file wrote may be refused; a rerun refuses the same ones.
    expect(second.value).toMatchObject({ origin: 'current', revised: 0 });
    expect(second.value.refused).toBe(first.value.refused);
    if (code !== 'ZZ') {
      expect(first.value).toMatchObject({ revised: 0, raced: false });
      return;
    }
    expect(first.value).toMatchObject({ origin: 'converted', raced: false });
    expect(first.value.revised).toBeGreaterThanOrEqual(ZZ_ATTRIBUTE_FAMILIES.length);
    const seeded = await sql.query<{ author_kind: string }>(
      `SELECT r.author_kind FROM catalog.attribute_families f
         JOIN catalog.attribute_family_revisions r
           ON r.market_id = f.market_id AND r.id = f.published_revision_id
        WHERE f.market_id = $1 AND f.code = ANY($2)`,
      [market.marketId, ZZ_ATTRIBUTE_FAMILIES.map((entry) => entry.code)],
    );
    expect(seeded.rows.map((row) => row.author_kind)).toEqual(
      ZZ_ATTRIBUTE_FAMILIES.map(() => 'seed'),
    );
    const origin = await sql.query<{ data_type: string; author_kind: string; options: string }>(
      `SELECT d.data_type, r.author_kind,
              (SELECT count(*) FROM catalog.attribute_definition_revision_options o
                WHERE o.market_id = d.market_id AND o.revision_id = d.published_revision_id) AS options
         FROM catalog.attribute_definitions d
         JOIN catalog.attribute_definition_revisions r
           ON r.market_id = d.market_id AND r.id = d.published_revision_id
        WHERE d.market_id = $1 AND d.code = 'country-of-origin'`,
      [market.marketId],
    );
    expect(origin.rows).toEqual([
      {
        data_type: 'select',
        author_kind: 'seed',
        options: String(countryListOptions(['ja']).length),
      },
    ]);
  });

  it('stores the filter flag of a seeded definition and the names of a seeded feature set', async () => {
    const suffix = randomUUID().slice(0, 8);
    const core = ['brand', 'country-of-origin', 'manufacturer'];
    const own = `f-${suffix}`;
    // The default locale of the Market fixture: every name needs it.
    const locale = code === 'ZZ' ? 'ja' : 'en';
    const definition = (attribute: string, canBeFilter: boolean) => ({
      code: attribute,
      dataType: 'select',
      localizable: false,
      material: false,
      isVariantOption: false,
      canBeFilter,
      bounds: {},
      names: { [locale]: 'A name' },
      options: [{ code: 'one', labels: { [locale]: 'One' }, active: true, position: 0 }],
    });
    const set = {
      code: `s-${suffix}`,
      names: { [locale]: 'Food' },
      groups: ['core', 'details'].map((groupCode) => ({
        groupCode,
        names: { [locale]: 'Group' },
        attributes: (groupCode === 'core' ? core : [own]).map((attribute) => ({
          code: attribute,
          required: attribute === 'brand',
          isVariantOption: false,
          level: attribute === 'brand' ? ('required' as const) : ('optional' as const),
        })),
      })),
    };
    const { app: seeded } = await createTestApp({
      env: { DATABASE_URL: catalogAttributesTestDatabaseUrl() },
      override: (builder) =>
        builder
          .overrideProvider(CLAIM_TEXT_MATCHER)
          .useValue(cleanClaimTextMatcher)
          .overrideProvider(ATTRIBUTE_SEED)
          .useValue(
            new CheckedInAttributeSeed({
              [code]: {
                definitions: [...core.map((c) => definition(c, false)), definition(own, true)],
                families: [set],
              },
            }),
          ),
    });
    try {
      expect(await seeded.get(SeedAttributes).execute(seedContext(), {})).toMatchObject({
        ok: true,
        value: { families: 1 },
      });
    } finally {
      await seeded.close();
    }
    const flags = await sql.query<{ can_be_filter: boolean; show_on_product_page: boolean }>(
      `SELECT r.can_be_filter, r.show_on_product_page FROM catalog.attribute_definitions d
         JOIN catalog.attribute_definition_revisions r
           ON r.market_id = d.market_id AND r.id = d.published_revision_id
        WHERE d.market_id = $1 AND d.code = $2`,
      [market.marketId, own],
    );
    expect(flags.rows).toEqual([{ can_be_filter: true, show_on_product_page: true }]);
    const stored = await sql.query<{ names: unknown; groups: unknown }>(
      `SELECT r.names, r.groups FROM catalog.attribute_families f
         JOIN catalog.attribute_family_revisions r
           ON r.market_id = f.market_id AND r.id = f.published_revision_id
        WHERE f.market_id = $1 AND f.code = $2`,
      [market.marketId, set.code],
    );
    expect(stored.rows).toEqual([{ names: set.names, groups: set.groups }]);
  });
});
