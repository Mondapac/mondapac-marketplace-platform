import { randomUUID } from 'node:crypto';
import { uuidV7 } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The numbering trigger of platform categories and the category editor share one lock
// (migration 20261209130000): a row inserted without a position waits for an open editor unit,
// which holds the Market's tree row from `bumpTreeVersion` to commit, and then counts the
// editor's rows. Before, it counted committed rows only and took the place an open move had just
// given a category, and one of the two failed on the unique (market, parent, position) key (CI
// main 1581071, 9 Dec 2026). The editor here is the statements it runs, on the application role:
// the tree row raised, then a category moved to the next root place it computed. No timing: the
// insert is seen blocked by the editor's backend before the editor commits.

const T0 = '2026-12-09T00:00:00Z';
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('category position numbering in market %s (database)', (code) => {
  const market = marketOf(code);
  let editor: Client;
  let seeder: Client;
  let probe: Client;

  beforeAll(async () => {
    editor = new Client({ connectionString: testDatabaseUrl() });
    seeder = new Client({ connectionString: testDatabaseUrl() });
    probe = new Client({ connectionString: testDatabaseUrl() });
    await Promise.all([editor.connect(), seeder.connect(), probe.connect()]);
  });
  afterAll(async () => {
    await Promise.all([editor.end(), seeder.end(), probe.end()]);
  });

  /** Inserts a category without a position (the trigger numbers it); its id. */
  const insert = async (client: Client, parentId: string | null): Promise<string> => {
    const id = uuid7();
    await client.query(
      `INSERT INTO catalog.platform_categories
         (id, market_id, tenant_id, parent_id, slug, status, created_by_kind, version, created_at)
       VALUES ($1, $2, $3, $4, $5, 'active', 'seed', 1, $6)`,
      [id, market.marketId, market.tenantId, parentId, `pl-${randomUUID().slice(0, 12)}`, T0],
    );
    return id;
  };
  const positionOf = async (id: string): Promise<number> =>
    (
      await probe.query<{ position: number }>(
        'SELECT position FROM catalog.platform_categories WHERE id = $1',
        [id],
      )
    ).rows[0]!.position;
  const blockedBy = async (waiter: number, holder: number): Promise<boolean> =>
    (
      await probe.query<{ blocked: boolean }>(
        'SELECT $1::int = ANY (pg_blocking_pids($2::int)) AS blocked',
        [holder, waiter],
      )
    ).rows[0]!.blocked;
  const pidOf = async (client: Client): Promise<number> =>
    (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;

  it('numbers a root inserted beside an open move after the moved category, not on its place', async () => {
    const parent = await insert(probe, null);
    const moving = await insert(probe, parent);
    const [editorPid, seederPid] = await Promise.all([pidOf(editor), pidOf(seeder)]);

    await editor.query('BEGIN');
    let inserted: Promise<string> | undefined;
    try {
      // The editor's unit: the tree lock, then the move to the next root place it computed.
      await editor.query(
        `INSERT INTO catalog.category_trees (market_id, tenant_id, version) VALUES ($1, $2, 1)
         ON CONFLICT DO NOTHING`,
        [market.marketId, market.tenantId],
      );
      await editor.query(
        'UPDATE catalog.category_trees SET version = version + 1 WHERE market_id = $1',
        [market.marketId],
      );
      const { rows } = await editor.query<{ next: number }>(
        `SELECT coalesce(max(position), -1) + 1 AS next FROM catalog.platform_categories
          WHERE market_id = $1 AND parent_id IS NULL`,
        [market.marketId],
      );
      const place = rows[0]!.next;
      await editor.query(
        `UPDATE catalog.platform_categories SET parent_id = NULL, position = $3, version = version + 1
          WHERE market_id = $1 AND id = $2`,
        [market.marketId, moving, place],
      );

      // A seed (or raw) insert of a new root meanwhile waits for the editor's unit.
      inserted = insert(seeder, null);
      inserted.catch(() => undefined);
      for (let polls = 0; !(await blockedBy(seederPid, editorPid)); polls += 1) {
        if (polls > 500) throw new Error('the insert did not wait for the editor');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await editor.query('COMMIT');

      const id = await inserted;
      expect(await positionOf(moving)).toBe(place);
      expect(await positionOf(id)).toBe(place + 1);
    } catch (error) {
      await editor.query('ROLLBACK').catch(() => undefined);
      await inserted?.catch(() => undefined);
      throw error;
    }
  });
});
