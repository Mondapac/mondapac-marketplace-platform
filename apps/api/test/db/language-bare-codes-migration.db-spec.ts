import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { uuidV7 } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { migrationDatabaseUrl, REPO_ROOT } from './test-database';

// Migration 20261206000000_language_bare_codes (language module phase 1, ADR-0057 decisions 3
// and 4), run against fixtures. The spec builds a database of its own, applies every migration
// before this one, inserts texts keyed "en-AU" in one table of each kind the migration handles
// (a locale column, a locale column with a child foreign key, JSON maps at any depth), then
// applies the migration, its down and the migration again.

const MIGRATIONS = join(REPO_ROOT, 'prisma', 'migrations');
const MIGRATION = '20261206000000_language_bare_codes';
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

/**
 * The statements of a migration file. One query with several statements runs in an implicit
 * transaction, which `CREATE INDEX CONCURRENTLY` refuses; Prisma sends them one by one. Splits at
 * semicolons outside quotes, comments and dollar-quoted bodies.
 */
function statementsOf(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length && sql[j] !== c) j += 1;
      i = j + 1;
    } else if (c === '$') {
      const tag = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i))?.[0];
      if (tag === undefined) i += 1;
      else {
        const end = sql.indexOf(tag, i + tag.length);
        i = end === -1 ? sql.length : end + tag.length;
      }
    } else if (c === ';') {
      out.push(sql.slice(start, i + 1));
      start = i + 1;
      i += 1;
    } else i += 1;
  }
  out.push(sql.slice(start));
  return out.filter((statement) => statement.replace(/--.*$/gm, '').trim() !== '');
}

describe('language bare codes migration (database integration)', () => {
  const name = `langmig_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Client;
  let owner: Client;
  const revisionId = uuid7();
  const productId = uuid7();
  const typeRevisionId = uuid7();
  const up = readFileSync(join(MIGRATIONS, MIGRATION, 'migration.sql'), 'utf8');
  const down = readFileSync(join(MIGRATIONS, MIGRATION, 'down.sql'), 'utf8');

  const attributeValues = {
    colour: 'red',
    title: { 'en-AU': 'Medjool', fa: 'مجول' },
    pack: { value: '500', unit: 'g' },
    list: [{ labels: { 'en-AU': 'Large' } }],
  };
  const content = {
    texts: { 'en-AU': { name: 'Dates' } },
    variants: [{ variantId: 'v1', labels: { 'en-AU': 'Large' } }],
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationDatabaseUrl() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO "mondapac_app"`);
    const ownerUrl = new URL(migrationDatabaseUrl());
    ownerUrl.pathname = `/${name}`;
    owner = new Client({ connectionString: ownerUrl.toString() });
    await owner.connect();

    const folders = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(folders).toContain(MIGRATION);
    // The history Prisma keeps: a later migration reads when an earlier one started.
    await owner.query(
      'CREATE TABLE public._prisma_migrations (migration_name TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL)',
    );
    for (const folder of folders.filter((candidate) => candidate < MIGRATION)) {
      await owner.query(
        'INSERT INTO public._prisma_migrations (migration_name, started_at) VALUES ($1, now())',
        [folder],
      );
      const sql = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
      if (/CONCURRENTLY/i.test(sql)) {
        for (const statement of statementsOf(sql)) await owner.query(statement);
      } else await owner.query(sql);
    }

    // The fixtures stand alone: the keys to their parent rows are not the subject here. The key
    // from claim_terms to type_revision_texts stays: the migration must move both together.
    await owner.query(`
      ALTER TABLE catalog.product_revision_texts
        DROP CONSTRAINT product_revision_texts_market_id_revision_id_fkey;
      ALTER TABLE certification.type_revision_texts
        DROP CONSTRAINT type_revision_texts_market_id_type_revision_id_fkey;
      ALTER TABLE catalog.product_working_copies
        DROP CONSTRAINT product_working_copies_market_id_product_id_base_revision__fkey,
        DROP CONSTRAINT product_working_copies_market_id_product_id_fkey;
      ALTER TABLE catalog.product_revisions DISABLE TRIGGER USER;
      ALTER TABLE certification.type_revision_texts DISABLE TRIGGER USER;
      ALTER TABLE certification.claim_terms DISABLE TRIGGER USER;
    `);
    const keys = await owner.query<{ conname: string }>(
      `SELECT k.conname FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'catalog' AND c.relname = 'product_revisions' AND k.contype = 'f'`,
    );
    for (const key of keys.rows) {
      await owner.query(`ALTER TABLE catalog.product_revisions DROP CONSTRAINT "${key.conname}"`);
    }
    await owner.query(
      `INSERT INTO catalog.product_revision_texts (market_id, tenant_id, revision_id, locale, name)
       VALUES ('AU', 'mondapac', $1, 'en-AU', 'Dates'), ('AU', 'mondapac', $1, 'fa', 'خرما')`,
      [revisionId],
    );
    await owner.query(
      `INSERT INTO catalog.product_revisions (id, market_id, tenant_id, product_id, revision_no,
         revision_kind, family_revision_id, definition_revision_ids, tax_category_code,
         attribute_values, sensitive, sensitive_reasons, content_schema_version, content_hash,
         author_kind, author_account_id, submitted_at, type_code)
       VALUES ($1, 'AU', 'mondapac', $2, 1, 'submission', $3, '{}', 'standard', $4::jsonb, false,
         '{}', 1, $5, 'admin', $3, now(), 'configurable')`,
      [revisionId, productId, uuid7(), JSON.stringify(attributeValues), `sha256:${'a'.repeat(64)}`],
    );
    await owner.query(
      `INSERT INTO catalog.product_working_copies (market_id, tenant_id, product_id, content,
         content_schema_version, last_saved_at, last_saved_by_account_id)
       VALUES ('AU', 'mondapac', $1, $2::jsonb, 1, now(), $3)`,
      [productId, JSON.stringify(content), uuid7()],
    );
    await owner.query(
      `INSERT INTO certification.type_revision_texts (market_id, tenant_id, type_revision_id,
         locale, name, customer_description)
       VALUES ('AU', 'mondapac', $1, 'en-AU', 'Halal', 'Certified halal.')`,
      [typeRevisionId],
    );
    await owner.query(
      `INSERT INTO certification.claim_terms (market_id, tenant_id, type_revision_id, locale, phrase)
       VALUES ('AU', 'mondapac', $1, 'en-AU', 'halal'), ('AU', 'mondapac', $1, 'en-AU', 'حلال')`,
      [typeRevisionId],
    );
    await owner.query(`
      ALTER TABLE certification.claim_terms ENABLE TRIGGER USER;
      ALTER TABLE certification.type_revision_texts ENABLE TRIGGER USER;
      ALTER TABLE catalog.product_revisions ENABLE TRIGGER USER;
    `);
  });

  afterAll(async () => {
    await (owner as Client | undefined)?.end();
    await (admin as Client | undefined)?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await (admin as Client | undefined)?.end();
  });

  const state = async () => ({
    texts: (
      await owner.query<{ locale: string; name: string }>(
        'SELECT locale, name FROM catalog.product_revision_texts ORDER BY locale',
      )
    ).rows,
    certificationTexts: (
      await owner.query<{ locale: string }>(
        'SELECT locale FROM certification.type_revision_texts ORDER BY locale',
      )
    ).rows.map((row) => row.locale),
    terms: (
      await owner.query<{ locale: string; phrase: string }>(
        'SELECT locale, phrase FROM certification.claim_terms ORDER BY phrase',
      )
    ).rows,
    attributeValues: (
      await owner.query<{ attribute_values: unknown }>(
        'SELECT attribute_values FROM catalog.product_revisions',
      )
    ).rows[0]?.attribute_values,
    content: (
      await owner.query<{ content: unknown }>('SELECT content FROM catalog.product_working_copies')
    ).rows[0]?.content,
  });

  const renamed = (value: unknown, from: string, to: string): unknown =>
    JSON.parse(JSON.stringify(value).replaceAll(`"${from}":`, `"${to}":`));

  it('moves every text from "en-AU" to "en", the child terms with their text, and back', async () => {
    await owner.query(up);
    const after = await state();
    expect(after.texts).toEqual([
      { locale: 'en', name: 'Dates' },
      { locale: 'fa', name: 'خرما' },
    ]);
    expect(after.certificationTexts).toEqual(['en']);
    expect(after.terms).toEqual([
      { locale: 'en', phrase: 'halal' },
      { locale: 'en', phrase: 'حلال' },
    ]);
    // Keys at any depth change; values, other keys and non-text objects stay as they were.
    expect(after.attributeValues).toEqual(renamed(attributeValues, 'en-AU', 'en'));
    expect(after.content).toEqual(renamed(content, 'en-AU', 'en'));

    await owner.query(down);
    const back = await state();
    expect(back.texts).toEqual([
      { locale: 'en-AU', name: 'Dates' },
      { locale: 'fa', name: 'خرما' },
    ]);
    expect(back.certificationTexts).toEqual(['en-AU']);
    expect(back.terms.map((term) => term.locale)).toEqual(['en-AU', 'en-AU']);
    expect(back.attributeValues).toEqual(attributeValues);
    expect(back.content).toEqual(content);

    await owner.query(up);
    expect((await state()).certificationTexts).toEqual(['en']);
    await owner.query(down);
  });

  it('stops before changing anything when a document holds both "en-AU" and "en"', async () => {
    const both = { name: { 'en-AU': 'Dates', en: 'Other dates' } };
    await owner.query(
      `UPDATE catalog.product_working_copies SET content = $1::jsonb WHERE product_id = $2`,
      [JSON.stringify(both), productId],
    );
    await owner.query('BEGIN');
    await expect(owner.query(up)).rejects.toThrow(/both "en-AU" and "en"/);
    await owner.query('ROLLBACK');
    const after = await state();
    expect(after.texts.map((text) => text.locale)).toEqual(['en-AU', 'fa']);
    expect(after.content).toEqual(both);
  });
});
