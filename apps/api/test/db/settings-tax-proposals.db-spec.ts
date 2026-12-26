import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { TaxSettingProposal } from '../../src/modules/settings/application/ports/tax-setting-proposal.repository';
import { PrismaTaxSettingProposalRepository } from '../../src/modules/settings/infrastructure/prisma-tax-setting-proposal.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The proposals of the tax controls as the application role on both Market fixtures (tax section
// PR 1.1): one open proposal per setting, closed once, never changed under a two-step code and never
// deleted, whoever asks.

const T0 = Temporal.Instant.from('2026-12-26T09:00:00Z');
const TABLE = 'settings.tax_setting_proposals';
const [CHECK, UNIQUE, RESTRICT, NO_PRIVILEGE] = ['23514', '23505', '23001', '42501'];

describe.each(TEST_MARKETS)('proposals of a tax control in market %s (database)', (code) => {
  const market = marketOf(code);
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const ADMIN = ids.next<'Account'>();
  let db: Persistence;
  let store: PrismaTaxSettingProposalRepository;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaTaxSettingProposalRepository(db.service);
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([app.connect(), owner.connect()]);
  });
  afterAll(async () => {
    await Promise.all([app.end(), owner.end()]);
    await db.close();
  });

  const inUnit = async <T>(work: () => Promise<T>, where: MarketContext = market): Promise<T> => {
    const result = await db.unitOfWork.run(where, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };
  const proposalOf = (patch: Partial<TaxSettingProposal> = {}): TaxSettingProposal => ({
    id: ids.next<'TaxSettingProposal'>(),
    code: 'tax-difference-days',
    value: '21',
    seenVersion: 0,
    reason: 'Agreed with the tax adviser.',
    proposedAt: T0,
    proposedBy: ADMIN,
    ...patch,
  });
  const add = (proposal: TaxSettingProposal) => inUnit(() => store.add(market, proposal));
  const close = (id: Id<'TaxSettingProposal'>, where = market) =>
    inUnit(() => store.close(where, id, { state: 'withdrawn', at: T0, by: ADMIN }), where);
  /** What is open now, closed again, so the next test starts clean. */
  const clean = async () => {
    for (const { id } of await inUnit(() => store.open(market))) await close(id);
  };
  afterEach(clean);

  it('keeps one open proposal per setting, and closes it once', async () => {
    const first = proposalOf();
    await add(first);
    await expect(add(proposalOf({ value: '7' }))).rejects.toThrow();
    await add(proposalOf({ code: 'tax-second-admin', value: 'on' }));
    const open = await inUnit(() => store.open(market));
    expect(open.map(({ id }) => id)).toContain(first.id);
    expect(open.find(({ id }) => id === first.id)).toMatchObject({
      ...{ value: '21', seenVersion: 0, reason: first.reason, proposedBy: ADMIN },
    });
    expect(await close(first.id)).toBe(true);
    expect(await close(first.id)).toBe(false);
    await add(proposalOf({ value: '7' }));
  });

  it('shows and closes nothing of another Market', async () => {
    const proposal = proposalOf();
    await add(proposal);
    const other = marketOf(TEST_MARKETS.find((one) => one !== code)!);
    const theirs = await inUnit(() => store.open(other), other);
    expect(theirs.map(({ id }) => id)).not.toContain(proposal.id);
    expect(await close(proposal.id, other)).toBe(false);
  });

  it('refuses a value no control takes, a blank reason and an unknown setting', async () => {
    const insert = (patch: Record<string, unknown>) => {
      const row = {
        ...{ market_id: code, tenant_id: market.tenantId, id: ids.next() },
        ...{ code: 'tax-difference-days', value: '3', seen_version: 0, reason: 'Why' },
        ...{ proposed_at: T0.toString(), proposed_by_account_id: ADMIN, state: 'open' },
        ...patch,
      };
      const keys = Object.keys(row);
      return app.query(
        `INSERT INTO ${TABLE} (${keys.join(', ')}) VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
        Object.values(row),
      );
    };
    for (const patch of [
      { value: '-1' },
      { code: 'tax-second-admin', value: '3' },
      { code: 'list-paging', value: 'pages' },
      { reason: '' },
      { reason: ' x' },
      { seen_version: -1 },
      { state: 'applied' },
      { closed_at: T0.toString(), closed_by_account_id: ADMIN },
    ]) {
      await expect(insert(patch)).rejects.toMatchObject({ code: CHECK });
    }
    await insert({});
    await expect(insert({})).rejects.toMatchObject({ code: UNIQUE });
  });

  it('never changes what a code was given for, and keeps every row', async () => {
    const { id } = proposalOf();
    await add({ ...proposalOf(), id });
    const touch = (client: Client, set: string) =>
      client.query(`UPDATE ${TABLE} SET ${set} WHERE market_id = $1 AND id = $2`, [code, id]);
    await expect(touch(app, `value = '30'`)).rejects.toMatchObject({ code: NO_PRIVILEGE });
    const closing = `state = 'applied', closed_at = proposed_at, closed_by_account_id = proposed_by_account_id`;
    await expect(touch(owner, `${closing}, value = '30'`)).rejects.toMatchObject({
      code: RESTRICT,
    });
    await expect(touch(owner, `reason = 'Other'`)).rejects.toMatchObject({ code: RESTRICT });
    await touch(app, closing);
    await expect(
      touch(app, `state = 'open', closed_at = NULL, closed_by_account_id = NULL`),
    ).rejects.toMatchObject({ code: RESTRICT });
    const remove = `DELETE FROM ${TABLE} WHERE market_id = $1 AND id = $2`;
    await expect(app.query(remove, [code, id])).rejects.toMatchObject({ code: NO_PRIVILEGE });
    await expect(owner.query(remove, [code, id])).rejects.toMatchObject({ code: RESTRICT });
    await expect(owner.query(`TRUNCATE ${TABLE}`)).rejects.toMatchObject({ code: RESTRICT });
  });
});
