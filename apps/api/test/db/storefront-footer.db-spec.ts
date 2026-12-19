import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaFooterStore } from '../../src/modules/storefront/infrastructure/prisma-footer.store';
import { DEFAULT_FOOTER, type FooterDocument } from '../../src/modules/storefront/domain/footer';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The footer versions table (CMS › Footer, footer management phase 1) as the application role, in
// both Market fixtures: versions are written once, a second write of one version is refused (two
// admins never overwrite each other), one Market never sees another's, the document round-trips,
// a damaged stored document is never served, and the table CHECKs hold.

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('footer versions in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaFooterStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaFooterStore(persistence.service);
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

  const at = Temporal.Instant.from('2026-12-19T01:00:00Z');

  it('keeps versions insert-only, round-trips the document and refuses a repeated version', async () => {
    expect(await inUnit(market, () => store.latest(market))).toBeNull();
    expect(await inUnit(market, () => store.published(market, 5))).toEqual([]);
    const by = uuid7() as Id<'Account'>;
    const draft: FooterDocument = {
      ...DEFAULT_FOOTER,
      about: { text: `Local food in ${code}.` },
    };
    const append = (version: number, kind: 'draft' | 'published', document: FooterDocument) =>
      inUnit(market, () =>
        store.append(market, {
          version,
          kind,
          document,
          restoredFrom: null,
          changedAt: at,
          changedBy: by,
        }),
      );
    expect(await append(1, 'draft', draft)).toBe(true);
    expect(await append(1, 'draft', DEFAULT_FOOTER)).toBe(false);
    expect(await append(2, 'published', draft)).toBe(true);
    expect(await append(3, 'draft', DEFAULT_FOOTER)).toBe(true);
    expect(
      await inUnit(market, () =>
        store.append(market, {
          version: 4,
          kind: 'draft',
          document: draft,
          restoredFrom: 2,
          changedAt: at,
          changedBy: by,
        }),
      ),
    ).toBe(true);

    const latest = await inUnit(market, () => store.latest(market));
    expect(latest).toEqual({
      version: 4,
      kind: 'draft',
      document: draft,
      restoredFrom: 2,
      changedAt: at,
      changedBy: by,
    });
    const published = await inUnit(market, () => store.published(market, 5));
    expect(published.map((record) => [record.version, record.document])).toEqual([[2, draft]]);
    expect((await inUnit(market, () => store.find(market, 3)))?.document).toEqual(DEFAULT_FOOTER);
    expect(await inUnit(market, () => store.find(market, 99))).toBeNull();
    // The other Market never sees these rows (its own, from its own run, may exist).
    const theirs = await inUnit(other, () => store.published(other, 50));
    expect(theirs.map((record) => record.document?.about.text)).not.toContain(draft.about.text);
  });

  it('lets one of two simultaneous writes of a version win, with no error and no overwrite', async () => {
    const write = (target: typeof market, text: string) =>
      inUnit(target, () =>
        store.append(target, {
          version: 40,
          kind: 'draft',
          document: { ...DEFAULT_FOOTER, about: { text } },
          restoredFrom: null,
          changedAt: at,
          changedBy: uuid7() as Id<'Account'>,
        }),
      );
    // Two units at once, each on its own connection: the second waits on the key, then writes
    // nothing (no error, no overwrite), so the use case answers it as a conflict.
    const answers = await Promise.all([
      write(market, 'First admin'),
      write(market, 'Second admin'),
    ]);
    expect([...answers].sort()).toEqual([false, true]);
    const kept = await inUnit(market, () => store.find(market, 40));
    expect(kept?.document?.about.text).toBe(answers[0] ? 'First admin' : 'Second admin');
  });

  it('answers a stored document that fails the checks as null, never served', async () => {
    const damaged = { ...DEFAULT_FOOTER, about: { text: '<script>x</script>' } };
    await sql.query(
      `INSERT INTO storefront.footer_versions
         (market_id, tenant_id, version, kind, document, restored_from, changed_at, changed_by)
       VALUES ($1, $2, 50, 'published', $3::jsonb, NULL, now(), $4)`,
      [market.marketId, market.tenantId, JSON.stringify(damaged), uuid7()],
    );
    const record = await inUnit(market, () => store.latest(market));
    expect(record?.version).toBe(50);
    expect(record?.document).toBeNull();
  });

  it('refuses rows that break a table CHECK', async () => {
    const insert = (over: Record<string, unknown>) => {
      const row = {
        version: 900,
        kind: 'draft',
        document: JSON.stringify(DEFAULT_FOOTER),
        restored_from: null,
        ...over,
      };
      return sql.query(
        `INSERT INTO storefront.footer_versions
           (market_id, tenant_id, version, kind, document, restored_from, changed_at, changed_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, now(), $7)`,
        [
          market.marketId,
          market.tenantId,
          row.version,
          row.kind,
          row.document,
          row.restored_from,
          uuid7(),
        ],
      );
    };
    await expect(insert({ version: 0 })).rejects.toThrow(/footer_versions_version_check/);
    await expect(insert({ kind: 'live' })).rejects.toThrow(/footer_versions_kind_check/);
    await expect(insert({ document: '[]' })).rejects.toThrow(/footer_versions_document_check/);
    await expect(
      insert({ document: JSON.stringify({ about: 'x'.repeat(70_000) }) }),
    ).rejects.toThrow(/footer_versions_document_check/);
    await expect(insert({ restored_from: 900 })).rejects.toThrow(
      /footer_versions_restored_from_check/,
    );
    await expect(insert({ restored_from: 0 })).rejects.toThrow(
      /footer_versions_restored_from_check/,
    );
    await expect(insert({ restored_from: 899 })).rejects.toThrow(
      /footer_versions_market_id_restored_from_fkey/,
    );
    await expect(insert({ kind: null })).rejects.toThrow(/null value/);
    await expect(insert({})).resolves.toBeDefined();
  });
});
