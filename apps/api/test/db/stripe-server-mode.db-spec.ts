import { randomUUID } from 'node:crypto';
import type { LoggerService } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { stripeModeAccepted } from '../../src/check-stripe-mode';
import { PrismaClient } from '../../src/generated/prisma/client';
import { DatabaseProbe } from '../../src/platform/persistence/database-probe';
import { migrationSql } from './migration-support';
import { applicationDatabaseUrl, migrationDatabaseUrl } from './test-database';

// The mode of Stripe a database belongs to (ADR-0086 decision 5; migration 20261225197710), on
// databases of its own: the row of a live server cannot be taken away again. The migration reads three
// tables of other modules, which stand here as empty shells.

const MIGRATION = '20261225197710_platform_stripe_server_mode';
const ACCOUNT = 'acct_PLATFORM0001';
const LIVE = { stripeLiveMode: true, stripeAccountId: ACCOUNT, stripeSecretKey: 'rk_live_x' };
const TEST = { stripeLiveMode: false, stripeAccountId: null, stripeSecretKey: null };
const silent = { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as LoggerService;
const onDatabase = (url: string, name: string) => {
  const at = new URL(url);
  at.pathname = `/${name}`;
  return at.toString();
};

describe('the Stripe mode of a database (database)', () => {
  const name = `stripemode_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Client;
  let owner: Client;
  let root: PrismaClient;
  let probe: DatabaseProbe;

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationDatabaseUrl() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO "mondapac_app"`);
    owner = new Client({ connectionString: onDatabase(migrationDatabaseUrl(), name) });
    await owner.connect();
    await owner.query(`
      CREATE SCHEMA platform; CREATE SCHEMA ordering; CREATE SCHEMA payments;
      GRANT USAGE ON SCHEMA platform TO mondapac_app;
      CREATE TABLE ordering.orders (id int);
      CREATE TABLE payments.connected_accounts (id int);
      CREATE TABLE payments.stripe_events (id int);`);
    root = new PrismaClient({
      adapter: new PrismaPg({ connectionString: onDatabase(applicationDatabaseUrl(), name) }),
    });
    probe = new DatabaseProbe(root as never);
  });

  afterAll(async () => {
    await root.$disconnect();
    await owner.end();
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  });

  const up = () => owner.query(migrationSql(MIGRATION));
  const down = () => owner.query(migrationSql(MIGRATION, 'down.sql'));
  const start = (config: Parameters<typeof stripeModeAccepted>[1]) =>
    stripeModeAccepted(probe, config, silent, {
      fetch: () =>
        Promise.resolve(new Response(JSON.stringify({ object: 'account', id: ACCOUNT }))),
    });

  it.each([['ordering.orders'], ['payments.connected_accounts'], ['payments.stripe_events']])(
    'calls a database with rows in %s a test one, and a live server refuses it',
    async (table) => {
      await owner.query(`INSERT INTO ${table} VALUES (1)`);
      await up();
      await expect(probe.stripeServerMode()).resolves.toEqual({ mode: 'test', accountId: null });
      await expect(start(LIVE)).resolves.toBe(false);
      await expect(start(TEST)).resolves.toBe(true);
      await down();
      await owner.query(`TRUNCATE ${table}`);
    },
  );

  it('leaves an empty database to the first start, for processes that start together', async () => {
    await up();
    await expect(probe.stripeServerMode()).resolves.toBeNull();
    const both = await Promise.all([start(LIVE), start(LIVE), start(LIVE)]);
    expect(both).toEqual([true, true, true]);
    await expect(probe.stripeServerMode()).resolves.toEqual({ mode: 'live', accountId: ACCOUNT });
    await expect(start(TEST)).resolves.toBe(false);
  });

  it('never changes the mode or loses the row, and the application cannot change the account', async () => {
    const refused = { code: '23001' };
    await expect(
      owner.query(`UPDATE platform.stripe_server_mode SET mode = 'test', account_id = NULL`),
    ).rejects.toMatchObject(refused);
    await expect(owner.query('DELETE FROM platform.stripe_server_mode')).rejects.toMatchObject(
      refused,
    );
    await expect(owner.query('TRUNCATE platform.stripe_server_mode')).rejects.toMatchObject(
      refused,
    );
    await expect(
      root.$executeRaw`UPDATE platform.stripe_server_mode SET account_id = 'acct_ANOTHER00001'`,
    ).rejects.toThrow(/permission denied/);
    await expect(down()).rejects.toThrow('cannot be reversed');
    await owner.query('ROLLBACK');

    // The planned change of the account (runbook), then the server set to the old one is refused.
    await owner.query(`UPDATE platform.stripe_server_mode SET account_id = 'acct_ANOTHER00001'`);
    await expect(start(LIVE)).resolves.toBe(false);
  });
});
