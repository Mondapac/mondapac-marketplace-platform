import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { MarketingDependencies } from '../../src/modules/marketing/application/marketing-dependencies';
import { AddOccasion } from '../../src/modules/marketing/application/use-cases/add-occasion.use-case';
import { ConfirmOccasionDates } from '../../src/modules/marketing/application/use-cases/confirm-occasion-dates.use-case';
import { CreateCampaign } from '../../src/modules/marketing/application/use-cases/create-campaign.use-case';
import { EditOccasion } from '../../src/modules/marketing/application/use-cases/edit-occasion.use-case';
import { ListCampaigns } from '../../src/modules/marketing/application/use-cases/list-campaigns.use-case';
import { RemoveOccasion } from '../../src/modules/marketing/application/use-cases/remove-occasion.use-case';
import { ViewCampaignFormOptions } from '../../src/modules/marketing/application/use-cases/view-campaign-form-options.use-case';
import { ViewMarketingCalendar } from '../../src/modules/marketing/application/use-cases/view-marketing-calendar.use-case';
import { ViewOccasions } from '../../src/modules/marketing/application/use-cases/view-occasions.use-case';
import { ConfigMarketingPolicy } from '../../src/modules/marketing/infrastructure/config-marketing-policy';
import { PrismaCampaignRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign.repository';
import { PrismaOccasionDatesRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion-dates.repository';
import { PrismaOccasionRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// The occasions admins keep (docs/modules/marketing/notes.md "Occasions"), on a real database. The
// starting list is this file's own, so the templates other files use stay as they are.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('the occasions of market %s (database)', (code) => {
  const clock = new FixedClock(Temporal.Instant.from('2026-12-24T00:00:00Z'));
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const adminOf = (marketCode: string) => {
    const context = marketOf(marketCode);
    const actor = testAuthenticatedActor(context, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    });
    return testCallContext(context, actor, 'marketing-occasions-1');
  };
  const admin = adminOf(code);
  // With the Market code: both Markets can get here in the same millisecond, and each looks for its
  // own occasion in the other.
  const run = `${Date.now().toString(36)}${code.toLowerCase()}`;
  const template = {
    key: `feast-${run}`,
    name: `Feast ${run}`,
    when: 'It moves each year',
    categories: ['Sweets'],
    leadWeeks: 4,
    overBy: '11-20',
    suggestedText: 'Sweets.',
  };
  const { name, when, categories, leadWeeks, suggestedText } = template;
  const TERMS = { name, when, categories, leadWeeks, suggestedText, shown: true };

  let db: Persistence;
  let sql: Client;
  let deps: MarketingDependencies;
  let audited: AuditEntry[];

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    audited = [];
    const policy = new ConfigMarketingPolicy(markets, new FakeTaxTopics());
    deps = {
      unitOfWork: db.unitOfWork,
      campaigns: new PrismaCampaignRepository(db.service),
      occasions: new PrismaOccasionRepository(db.service),
      occasionDates: new PrismaOccasionDatesRepository(db.service),
      policy: {
        settings: (context: MarketContext) => ({
          ...policy.settings(context)!,
          startingOccasions: [template],
        }),
      },
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids,
      clock,
    } as unknown as MarketingDependencies;
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const make = <U>(type: new (g: typeof gate, d: MarketingDependencies) => U): U =>
    new type(gate, deps);
  const value = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
    result.ok ? 'ok' : result.error!.code;
  const rowOf = async (key: string, context = admin, year = 2027) =>
    value(await make(ViewOccasions).execute(context, { year })).occasions.find(
      (one) => one.occasion.key === key,
    );
  const offered = async () => value(await make(ViewCampaignFormOptions).execute(admin, {}));
  const campaignFor = (key: string) =>
    make(CreateCampaign).execute(admin, {
      terms: {
        name: `For ${key}`,
        goal: 'REPEAT_ORDERS',
        kind: 'PLATFORM',
        startsAt: '2027-02-07T14:00:00Z',
        endsAt: '2027-03-10T14:00:00Z',
        budgetMinor: '100',
        occasion: { key, year: 2027 },
      },
    });

  it('adds one with its days, offers it to campaigns, and keeps it to its own Market', async () => {
    const name = `Mothers day ${run}`;
    const dates = { year: 2027, startsOn: '2027-05-09', endsOn: '2027-05-09' };
    const add = (change: object = {}, days: object | null = dates) =>
      make(AddOccasion).execute(admin, { terms: { ...TERMS, name, ...change }, dates: days });
    expect(await add({ name: '' }, { ...dates, endsOn: '2027-05-01' })).toMatchObject({
      error: {
        fields: [
          { path: 'name', code: 'required' },
          { path: 'dates.endsOn', code: 'before-start' },
        ],
      },
    });
    const added = value(await add());
    expect(added).toMatchObject({ key: `mothers-day-${run}`, name, version: 1, shown: true });
    expect(audited.map((one) => one.action)).toEqual([
      'marketing.occasion.added',
      'marketing.occasion-dates.confirmed',
    ]);
    const row = await rowOf(added.key);
    expect(row).toMatchObject({ campaigns: 0 });
    expect(row?.dates?.startsOn.toString()).toBe('2027-05-09');
    expect((await rowOf(added.key, admin, 2028))?.dates).toBeNull();
    expect(await rowOf(added.key, adminOf(otherMarketOf(code)))).toBeUndefined();
    // The same name in another case is the same occasion to an admin.
    expect(await add({ name: name.toUpperCase() })).toMatchObject({
      error: { fields: [{ path: 'name', code: 'taken' }] },
    });

    expect((await offered()).occasions.map((one) => one.key)).toContain(added.key);
    expect(codeOf(await campaignFor(added.key))).toBe('ok');
    const page = value(
      await make(ViewMarketingCalendar).execute(admin, { from: '2027-05-01', to: '2027-05-31' }),
    );
    expect(page.occasions.map((one) => one.occasion.key)).toContain(added.key);
  });

  it('changes and hides a template of the config; campaigns keep it with its new name', async () => {
    const { key } = template;
    expect((await rowOf(key))?.occasion.version).toBe(0);
    value(await campaignFor(key));
    const edit = (expectedVersion: number, change: object) =>
      make(EditOccasion).execute(admin, { key, expectedVersion, terms: { ...TERMS, ...change } });
    const name = `Big feast ${run}`;
    // Two admins at once: one row, and the later one reads it again.
    const both = await Promise.all([edit(0, { name }), edit(0, { name })]);
    expect(both.map(codeOf).sort()).toEqual(['marketing.changed', 'ok']);
    expect((await rowOf(key))?.occasion).toMatchObject({ name, version: 1, overBy: '11-20' });
    const hidden = value(await edit(1, { name, when: 'In spring', shown: false }));
    expect(hidden).toMatchObject({ version: 2, shown: false });
    expect(hidden.overBy).toBeUndefined();
    expect(audited.at(-1)).toMatchObject({
      action: 'marketing.occasion.changed',
      before: { shown: true },
      after: { shown: false, textsChanged: true },
    });
    expect(codeOf(await edit(1, { name }))).toBe('marketing.changed');

    const options = await offered();
    expect(options.occasions.map((one) => one.key)).not.toContain(key);
    expect(options.earlierOccasions.map((one) => one.key)).toContain(key);
    expect(codeOf(await campaignFor(key))).toBe('validation.failed');
    const list = value(await make(ListCampaigns).execute(admin, { query: { occasion: key } }));
    expect(list.items.map((one) => one.occasionName)).toEqual([name]);
    // Its dates can still be corrected.
    const days = { key, year: 2027, startsOn: '2027-04-01', endsOn: '2027-04-02' };
    expect(codeOf(await make(ConfirmOccasionDates).execute(admin, days))).toBe('ok');
    // Used by a campaign: hidden, never removed.
    const remove = await make(RemoveOccasion).execute(admin, { key, expectedVersion: 2 });
    expect(codeOf(remove)).toBe('marketing.in-use');
  });

  it('removes one no campaign has, and never gives its key again', async () => {
    const name = `Short ${run}`;
    const add = async () =>
      value(await make(AddOccasion).execute(admin, { terms: { ...TERMS, name } }));
    const first = await add();
    const remove = (expectedVersion: number) =>
      make(RemoveOccasion).execute(admin, { key: first.key, expectedVersion });
    expect(codeOf(await remove(2))).toBe('marketing.changed');
    expect(codeOf(await remove(1))).toBe('ok');
    expect(audited.at(-1)?.action).toBe('marketing.occasion.removed');
    expect(await rowOf(first.key)).toBeUndefined();
    expect(codeOf(await remove(2))).toBe('marketing.not-found');
    const days = { key: first.key, year: 2027, startsOn: '2027-04-01', endsOn: '2027-04-02' };
    expect(codeOf(await make(ConfirmOccasionDates).execute(admin, days))).toBe(
      'marketing.not-found',
    );
    expect((await add()).key).toBe(`${first.key}-2`);
  });

  it('never removes one a campaign takes at the same moment, nor lets two take one name', async () => {
    const add = async (name: string) =>
      value(await make(AddOccasion).execute(admin, { terms: { ...TERMS, name } }));
    for (let round = 0; round < 5; round += 1) {
      const one = await add(`Race ${run} ${String(round)}`);
      const [campaign, removal] = await Promise.all([
        campaignFor(one.key),
        make(RemoveOccasion).execute(admin, { key: one.key, expectedVersion: 1 }),
      ]);
      expect([codeOf(campaign), codeOf(removal)].filter((code) => code === 'ok')).toHaveLength(1);
    }
    const pair = [await add(`Left ${run}`), await add(`Right ${run}`)];
    const renamed = await Promise.all(
      pair.map(({ key }) =>
        make(EditOccasion).execute(admin, {
          key,
          expectedVersion: 1,
          terms: { ...TERMS, name: `Same ${run}` },
        }),
      ),
    );
    expect(renamed.filter((one) => one.ok)).toHaveLength(1);
  });

  it('hides one whose name a later template of the config also has', async () => {
    const added = value(
      await make(AddOccasion).execute(admin, { terms: { ...TERMS, name: `Twin ${run}` } }),
    );
    const settings = deps.policy.settings(admin.market)!;
    const twin = { ...template, key: `twin-of-${run}`, name: `Twin ${run}` };
    const policy = {
      settings: () => ({ ...settings, startingOccasions: [...settings.startingOccasions, twin] }),
    } as unknown as MarketingDependencies['policy'];
    deps = { ...deps, policy };
    const hide = await make(EditOccasion).execute(admin, {
      key: added.key,
      expectedVersion: 1,
      terms: { ...TERMS, name: added.name, shown: false },
    });
    expect(codeOf(hide)).toBe('ok');
  });

  it('refuses the shapes the domain never makes, and a delete', async () => {
    const added = value(
      await make(AddOccasion).execute(admin, { terms: { ...TERMS, name: `Guard ${run}` } }),
    );
    const change = (set: string) =>
      sql
        .query(`UPDATE marketing.occasions SET ${set} WHERE occasion_key = $1`, [added.key])
        .then(() => 'ok')
        .catch((error: { code: string }) => error.code);
    expect(await change("name = ''")).toBe('23514');
    expect(await change('lead_weeks = 27')).toBe('23514');
    expect(await change("over_by = '02-30'")).toBe('23514');
    expect(await change("occasion_key = 'other'")).toBe('42501');
    const gone = sql.query('DELETE FROM marketing.occasions');
    await expect(gone).rejects.toMatchObject({ code: '42501' });
  });
});
