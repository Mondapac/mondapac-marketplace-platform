import { ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CampaignEmailDependencies } from '../../src/modules/marketing/application/campaign-email-flow';
import {
  isHeldOut,
  type EmailSendDependencies,
} from '../../src/modules/marketing/application/campaign-email-send-flow';
import type { CampaignEmailSettings } from '../../src/modules/marketing/application/ports/marketing-policy';
import { ApproveCampaignEmail } from '../../src/modules/marketing/application/use-cases/approve-campaign-email.use-case';
import { CountCampaignEmail } from '../../src/modules/marketing/application/use-cases/count-campaign-email.use-case';
import { CreateCampaignEmail } from '../../src/modules/marketing/application/use-cases/create-campaign-email.use-case';
import { CreateCampaignLink } from '../../src/modules/marketing/application/use-cases/create-campaign-link.use-case';
import { CreateCampaign } from '../../src/modules/marketing/application/use-cases/create-campaign.use-case';
import { DeleteCampaignEmail } from '../../src/modules/marketing/application/use-cases/delete-campaign-email.use-case';
import { DeleteCampaign } from '../../src/modules/marketing/application/use-cases/delete-campaign.use-case';
import { EditCampaignEmail } from '../../src/modules/marketing/application/use-cases/edit-campaign-email.use-case';
import { EditCampaignLink } from '../../src/modules/marketing/application/use-cases/edit-campaign-link.use-case';
import { RemoveCampaignLink } from '../../src/modules/marketing/application/use-cases/remove-campaign-link.use-case';
import { ScheduleCampaignEmail } from '../../src/modules/marketing/application/use-cases/schedule-campaign-email.use-case';
import { ScheduleCampaign } from '../../src/modules/marketing/application/use-cases/schedule-campaign.use-case';
import { SendCampaignEmailSample } from '../../src/modules/marketing/application/use-cases/send-campaign-email-sample.use-case';
import { SendCampaignEmails } from '../../src/modules/marketing/application/use-cases/send-campaign-emails.use-case';
import { StopCampaignEmail } from '../../src/modules/marketing/application/use-cases/stop-campaign-email.use-case';
import { UnscheduleCampaignEmail } from '../../src/modules/marketing/application/use-cases/unschedule-campaign-email.use-case';
import { ViewCampaignEmails } from '../../src/modules/marketing/application/use-cases/view-campaign-emails.use-case';
import type {
  CampaignMail,
  CampaignMailOutcome,
  CampaignPush,
} from '../../src/modules/marketing/contracts';
import { MARKETING_AUDIT_ACTIONS } from '../../src/modules/marketing/domain/audit';
import type { CampaignRecord } from '../../src/modules/marketing/domain/campaign';
import type { CampaignEmailRecord } from '../../src/modules/marketing/domain/campaign-email';
import type { CampaignLinkRecord } from '../../src/modules/marketing/domain/campaign-link';
import { ConfigMarketingPolicy } from '../../src/modules/marketing/infrastructure/config-marketing-policy';
import { PrismaCampaignEmailRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign-email.repository';
import { PrismaCampaignLinkRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign-link.repository';
import { PrismaCampaignRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign.repository';
import { PrismaOccasionRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion.repository';
import { PrismaOccasionDatesRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion-dates.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { ExceljsSheetWriter } from '../../src/platform/list-export/exceljs-sheet-writer';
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

// Campaign emails (marketing plan PR 5.3) on PostgreSQL, as the application role in both Market
// fixtures: what must be true before one goes, who may approve, and that the job mails each
// customer at most once whatever interrupts it. The audience and the mail are fakes.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const START = '2027-02-01T00:00:00Z';
const NOW = Temporal.Instant.from('2027-02-10T00:00:00Z');
const SEND_AT = '2027-02-11T00:00:00Z';
const END = '2027-03-01T00:00:00Z';
const TEXTS = {
  en: {
    subject: 'Your table is ready',
    heading: 'Your table is ready',
    paragraphs: ['Dates, bread and sweets from shops near you.'],
    button: 'See the offers',
  },
};

describe.each(TEST_MARKETS)('campaign emails in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const newAdmin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'marketing-emails-db',
    );
  const system = testCallContext(market, 'system');
  const writer = newAdmin();
  const second = newAdmin();
  const run = Date.now().toString(36);
  let serial = 0;

  let db: Persistence;
  let sql: Client;
  let deps: CampaignEmailDependencies & EmailSendDependencies;
  let settings: CampaignEmailSettings;
  let audited: AuditEntry[];
  let proofs: { subject: string | undefined }[];
  /** The customers who agreed, in the order of their ids; the group's version as the job reads it. */
  let audience: Id<'Account'>[];
  let groupVersion: number | null;
  /** The most customers one page of the audience holds here; the job's own limit when null. */
  let pageSize: number | null;
  let quiet: boolean;
  let senderReady: boolean;
  let mailed: { accountId: Id<'Account'>; mail: CampaignMail }[];
  let samples: CampaignMail[];
  let pushed: { accountId: Id<'Account'>; push: CampaignPush }[];
  let pushSamples: { push: CampaignPush; pageUrl: string }[];
  let pushReady: boolean;
  let channels: string[];
  let samplesLeft: number;
  let outcome: (accountId: Id<'Account'>) => CampaignMailOutcome | Promise<CampaignMailOutcome>;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(async () => {
    // The job works on every email of the Market, so each test starts with none due.
    await sql.query(
      'UPDATE marketing.campaign_emails SET next_work_at = NULL, send_at = NULL WHERE status IN ($1, $2) AND market_id = $3',
      ['SENT', 'STOPPED', code],
    );
    await sql.query('DELETE FROM marketing.campaign_email_recipients WHERE market_id = $1', [code]);
    await sql.query('DELETE FROM marketing.campaign_emails WHERE market_id = $1', [code]);
    clock.set(NOW);
    audited = [];
    proofs = [];
    audience = Array.from({ length: 5 }, () => ids.next<'Account'>()).sort();
    groupVersion = null;
    pageSize = null;
    quiet = false;
    senderReady = true;
    mailed = [];
    samples = [];
    pushed = [];
    pushSamples = [];
    pushReady = true;
    channels = [];
    samplesLeft = 10;
    outcome = () => 'sent';
    settings = {
      mode: 'live',
      pushMode: 'live',
      testAccountIds: [],
      approvalAbove: 200,
      holdOutBps: 0,
      linkOrigin: 'https://shop.example',
      runBudgetMs: 60_000,
    };
    const real = new ConfigMarketingPolicy(markets, new FakeTaxTopics());
    deps = {
      unitOfWork: db.unitOfWork,
      campaigns: new PrismaCampaignRepository(db.service),
      links: new PrismaCampaignLinkRepository(db.service),
      emails: new PrismaCampaignEmailRepository(db.service),
      occasions: new PrismaOccasionRepository(db.service),
      occasionDates: new PrismaOccasionDatesRepository(db.service),
      offers: { describe: () => Promise.resolve(ok(new Map())) },
      content: { describe: () => Promise.resolve(ok(new Map())) },
      zones: { codesOf: () => Promise.resolve(new Set<string>()) },
      policy: {
        settings: (context) => ({ ...real.settings(context)!, campaignEmails: settings }),
      },
      stepUp: {
        consume: (_context, _key, subject) => {
          proofs.push({ subject });
          return Promise.resolve(ok({ sessionId: ids.next<'Session'>(), verifiedAt: clock.now() }));
        },
      },
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      sheetWriter: new ExceljsSheetWriter(),
      ids,
      clock,
      languages: { writable: () => Promise.resolve(['en', 'fa']) },
      sampleLimit: { take: () => Promise.resolve((samplesLeft -= 1) >= 0) },
      mail: {
        readiness: () => Promise.resolve({ senderReady, quiet }),
        sendSample: (_context, mail) => {
          samples.push(mail);
          return Promise.resolve('sent');
        },
        send: async (_context, mail, accountId) => {
          const result = await outcome(accountId);
          if (result === 'sent') mailed.push({ accountId, mail });
          return result;
        },
      },
      push: {
        readiness: () => Promise.resolve({ senderReady: pushReady, quiet }),
        reachable: () => Promise.reject(new Error('the audience asks this itself')),
        sendSample: (_context, push, pageUrl) => {
          pushSamples.push({ push, pageUrl });
          return Promise.resolve('sent');
        },
        send: async (_context, push, accountId) => {
          const result = await outcome(accountId);
          if (result === 'sent') pushed.push({ accountId, push });
          return result;
        },
      },
      audience: {
        page: (_context, { channel, after, limit: asked }) => {
          channels.push(channel);
          const limit = Math.min(asked, pageSize ?? asked);
          const rest = audience.filter((one) => after === null || one > after);
          const page = rest.slice(0, limit);
          return Promise.resolve({
            accountIds: page,
            nextAfter: rest.length > limit ? page.at(-1)! : null,
            groupVersion,
          });
        },
      },
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const make = <U>(type: new (g: typeof gate, d: CampaignEmailDependencies) => U): U =>
    new type(gate, deps);
  const job = () => new SendCampaignEmails(gate, deps).execute(system, {});
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: object }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const failure = (result: { ok: boolean; error?: object }) =>
    result.ok ? 'ok' : (result.error as Record<string, unknown>);

  const campaignWithLink = async (): Promise<{
    campaign: CampaignRecord;
    link: CampaignLinkRecord;
  }> => {
    clock.set(Temporal.Instant.from('2027-01-10T00:00:00Z'));
    const draft = unwrap(
      await make(CreateCampaign).execute(writer, {
        terms: {
          name: `Emails ${run}`,
          goal: 'NEW_BUYERS',
          kind: 'PLATFORM',
          startsAt: START,
          endsAt: END,
          budgetMinor: '1000',
        },
      }),
    );
    const campaign = unwrap(
      await make(ScheduleCampaign).execute(writer, {
        campaignId: draft.id,
        expectedVersion: draft.version,
      }),
    );
    clock.set(NOW);
    const link = unwrap(
      await make(CreateCampaignLink).execute(writer, {
        campaignId: campaign.id,
        slug: `m-${code.toLowerCase()}-${run}-${(serial += 1)}`,
        label: 'Email',
        path: '/offers',
      }),
    );
    return { campaign, link };
  };
  const termsOf = (link: CampaignLinkRecord, change: object = {}) => ({
    kind: 'offers',
    texts: TEXTS,
    linkId: link.id,
    groupId: null,
    ...change,
  });
  const draftEmail = async (change: object = {}) => {
    const { campaign, link } = await campaignWithLink();
    const email = unwrap(
      await make(CreateCampaignEmail).execute(writer, {
        campaignId: campaign.id,
        ...termsOf(link, change),
      }),
    );
    return { campaign, link, email };
  };
  const target = (email: Pick<CampaignEmailRecord, 'id' | 'version'>) => ({
    emailId: email.id,
    expectedVersion: email.version,
  });
  const current = async (email: { id: Id<'CampaignEmail'> }): Promise<CampaignEmailRecord> => {
    const read = await db.unitOfWork.run(market, async () =>
      ok(await deps.emails.find(market, email.id)),
    );
    return unwrap(read)!;
  };
  const view = async (campaign: CampaignRecord, context = writer) =>
    unwrap(await make(ViewCampaignEmails).execute(context, { campaignId: campaign.id }));
  /** Counted by the job and tested by its writer. */
  const readyEmail = async (change: object = {}) => {
    const made = await draftEmail(change);
    unwrap(await job());
    unwrap(await make(SendCampaignEmailSample).execute(writer, target(made.email)));
    return made;
  };
  const schedule = (email: CampaignEmailRecord, sendAt: unknown = SEND_AT) =>
    make(ScheduleCampaignEmail).execute(writer, { ...target(email), sendAt });
  /** Scheduled, with the clock at its time. */
  const dueEmail = async (change: object = {}) => {
    const made = await readyEmail(change);
    const email = unwrap(await schedule(made.email));
    clock.set(Temporal.Instant.from(SEND_AT));
    return { ...made, email };
  };
  const states = async (email: { id: string }) =>
    Object.fromEntries(
      (
        await sql.query<{ account_id: string; state: string }>(
          'SELECT account_id, state FROM marketing.campaign_email_recipients WHERE market_id = $1 AND email_id = $2',
          [code, email.id],
        )
      ).rows.map((row) => [row.account_id, row.state]),
    );
  const actions = () => audited.map((entry) => entry.action);

  it('writes a draft, counts it in the job and says what it still needs', async () => {
    const { campaign, link, email } = await draftEmail();
    const before = await view(campaign);
    expect(before.emails[0]).toMatchObject({ blockers: ['not-counted', 'no-sample'] });
    expect(unwrap(await job())).toMatchObject({ due: 1, failed: [] });
    const after = await view(campaign);
    expect(after).toMatchObject({
      mode: 'live',
      languages: ['en', 'fa'],
      approvalAbove: 200,
      emails: [{ email: { count: { audience: 5 } }, blockers: ['no-sample'], approvable: false }],
    });
    unwrap(await make(SendCampaignEmailSample).execute(writer, target(email)));
    expect(samples).toEqual([
      {
        kind: 'offers',
        defaultLanguage: 'en',
        texts: {
          en: {
            subject: 'Your table is ready',
            text: `Your table is ready\n\nDates, bread and sweets from shops near you.\n\nSee the offers: https://shop.example/go/${link.slug}\n`,
          },
        },
      },
    ]);
    expect((await view(campaign)).emails[0]).toMatchObject({ blockers: [] });
    expect((await job()).ok && (await current(email)).nextWorkAt).toBeNull();
  });

  it('starts the count and the sample again after a change, and not without one', async () => {
    const { link, email } = await readyEmail();
    const same = unwrap(
      await make(EditCampaignEmail).execute(writer, { ...target(email), ...termsOf(link) }),
    );
    expect(same).toMatchObject({ version: 1, contentVersion: 1 });
    const edited = unwrap(
      await make(EditCampaignEmail).execute(writer, {
        ...target(email),
        ...termsOf(link, { kind: 'news' }),
      }),
    );
    expect(edited).toMatchObject({ version: 2, contentVersion: 2, count: null, sample: null });
    expect(failure(await schedule(edited))).toEqual({
      code: 'marketing.email-not-ready',
      reasons: ['not-counted', 'no-sample'],
    });
    expect(failure(await schedule(email))).toEqual({ code: 'marketing.changed' });
    expect(proofs).toEqual([]);
    unwrap(await job());
    unwrap(await make(CountCampaignEmail).execute(writer, target(edited)));
    audience = audience.slice(1);
    unwrap(await job());
    expect((await current(email)).count).toMatchObject({ contentVersion: 2, audience: 4 });
  });

  it('refuses a link of another campaign, bad texts, and a sample while off or too often', async () => {
    const one = await readyEmail();
    const other = await campaignWithLink();
    const create = make(CreateCampaignEmail);
    const campaignId = one.campaign.id;
    expect(
      failure(await create.execute(writer, { campaignId, ...termsOf(other.link) })),
    ).toMatchObject({ fields: [{ path: 'linkId', code: 'not-found' }] });
    const texts = { en: { ...TEXTS.en, paragraphs: ['Price: 5 dollars'] } };
    expect(
      failure(await create.execute(writer, { campaignId, ...termsOf(one.link, { texts }) })),
    ).toMatchObject({ fields: [{ path: 'texts.en.paragraphs.0', code: 'layout' }] });
    const sample = () => make(SendCampaignEmailSample).execute(writer, target(one.email));
    samplesLeft = 0;
    expect(failure(await sample())).toEqual({ code: 'marketing.too-many-samples' });
    settings = { ...settings, mode: 'off' };
    expect(failure(await sample())).toEqual({
      code: 'marketing.email-not-ready',
      reasons: ['switched-off'],
    });
    expect(failure(await schedule(one.email))).toMatchObject({ reasons: ['switched-off'] });
    expect(samples).toHaveLength(1);
  });

  it('schedules with a code for this version only, never in quiet hours or after the campaign', async () => {
    const { email } = await readyEmail();
    quiet = true;
    expect(failure(await schedule(email))).toMatchObject({
      fields: [{ path: 'sendAt', code: 'quiet-hours' }],
    });
    quiet = false;
    expect(failure(await schedule(email, END))).toMatchObject({
      fields: [{ path: 'sendAt', code: 'after-campaign' }],
    });
    senderReady = false;
    expect(failure(await schedule(email))).toMatchObject({ reasons: ['sender-unconfigured'] });
    senderReady = true;
    expect(proofs).toEqual([]);
    const scheduled = unwrap(await schedule(email));
    expect(proofs).toEqual([{ subject: `${email.id}:1` }]);
    expect(scheduled).toMatchObject({ status: 'SCHEDULED', version: 2, audienceLimit: 55 });
    expect(scheduled.sendBy?.toString()).toBe('2027-02-14T00:00:00Z');
    // Not due yet.
    expect(unwrap(await job())).toMatchObject({ due: 0, sent: 0 });
    const back = unwrap(await make(UnscheduleCampaignEmail).execute(writer, target(scheduled)));
    expect(back).toMatchObject({ status: 'DRAFT', sendAt: null, count: { audience: 5 } });
    const written = JSON.stringify(audited, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    expect(written).not.toContain('table');
    expect(MARKETING_AUDIT_ACTIONS.map(({ action }) => action)).toEqual(
      expect.arrayContaining(actions()),
    );
  });

  it('mails each customer once, keeps what became of them, and deletes the rows after 90 days', async () => {
    const { campaign, email } = await dueEmail();
    const [a, b, c, d, e] = audience as unknown as [string, string, string, string, string];
    const answers: Record<string, CampaignMailOutcome> = {
      [b]: 'weekly-limit',
      [c]: 'no-consent',
      [d]: 'no-address',
      [e]: 'refused',
    };
    outcome = (accountId) => answers[accountId] ?? 'sent';
    expect(unwrap(await job())).toMatchObject({ sent: 1, failed: [] });
    expect(await states(email)).toEqual({
      [a]: 'SENT',
      [b]: 'WEEKLY_LIMIT',
      [c]: 'NO_CONSENT',
      [d]: 'NO_ADDRESS',
      [e]: 'FAILED',
    });
    expect(await current(email)).toMatchObject({ status: 'SENT', halt: null, results: null });
    expect(actions().slice(-2)).toEqual([
      'marketing.campaign-email.moved',
      'marketing.campaign-email.moved',
    ]);
    // Read from the rows before the final counts are written, and from the counts after.
    const recipients = { SENT: 1, WEEKLY_LIMIT: 1, NO_CONSENT: 1, NO_ADDRESS: 1, FAILED: 1 };
    expect((await view(campaign)).emails[0]).toMatchObject({ recipients });
    clock.set(clock.now().add({ minutes: 5 }));
    unwrap(await job());
    expect((await current(email)).results).toMatchObject(recipients);
    clock.set(clock.now().add({ hours: 89 * 24 }));
    unwrap(await job());
    expect(Object.keys(await states(email))).toHaveLength(5);
    clock.set(clock.now().add({ hours: 24 }));
    unwrap(await job());
    expect(await states(email)).toEqual({});
    expect(await current(email)).toMatchObject({ results: recipients, nextWorkAt: null });
    expect(mailed).toHaveLength(1);
  });

  it('gives a customer back whose mail surely did not leave, and never repeats one that may have', async () => {
    const { email } = await dueEmail();
    const [a, b, c] = audience as unknown as [string, string, string];
    outcome = (accountId) => (accountId === b ? 'not-sent' : 'sent');
    unwrap(await job());
    expect(await states(email)).toEqual({ [a]: 'SENT' });
    expect(await current(email)).toMatchObject({ status: 'SENDING', cursor: null });
    outcome = (accountId) => {
      if (accountId === c) throw new Error('the answer was lost');
      return 'sent';
    };
    unwrap(await job());
    expect(await states(email)).toEqual({ [a]: 'SENT', [b]: 'SENT', [c]: 'TAKEN' });
    outcome = () => 'sent';
    // A mail service that hangs must not use up customers: it waits a few minutes.
    expect(unwrap(await job())).toMatchObject({ due: 0 });
    clock.set(clock.now().add({ minutes: 5 }));
    unwrap(await job());
    const all = await states(email);
    expect(all[c]).toBe('TAKEN');
    expect(mailed.map((one) => one.accountId)).toEqual(audience.filter((one) => one !== c));
    expect((await current(email)).status).toBe('SENT');
  });

  it('mails nobody twice when two runs meet', async () => {
    const { email } = await dueEmail();
    const runs = await Promise.all([job(), job()]);
    // One of them may lose the start; the next run ends what is left.
    expect(runs.every((one) => one.ok)).toBe(true);
    unwrap(await job());
    expect(mailed.map((one) => one.accountId).sort()).toEqual(audience);
    expect((await current(email)).status).toBe('SENT');
  });

  it('goes on where the time ran out, page by page', async () => {
    // Small pages: every customer costs two units of work on the database, and the pages are what
    // this test is about, not how many customers they hold.
    pageSize = 20;
    audience = Array.from({ length: 45 }, () => ids.next<'Account'>()).sort();
    const { email } = await dueEmail();
    let left = 21;
    outcome = () => {
      if ((left -= 1) === 0) clock.set(clock.now().add({ seconds: 61 }));
      return 'sent';
    };
    expect(unwrap(await job())).toMatchObject({ sent: 21 });
    expect((await current(email)).cursor).toBe(audience[19]);
    expect(unwrap(await job())).toMatchObject({ sent: 24 });
    expect(new Set(mailed.map((one) => one.accountId)).size).toBe(45);
    expect(mailed).toHaveLength(45);
    expect((await current(email)).status).toBe('SENT');
  });

  it('stops at once when an admin says so, also while it is being sent', async () => {
    const { email } = await dueEmail();
    let calls = 0;
    outcome = async (): Promise<CampaignMailOutcome> => {
      calls += 1;
      if (calls === 2) unwrap(await make(StopCampaignEmail).execute(second, { emailId: email.id }));
      return 'sent';
    };
    unwrap(await job());
    expect(mailed).toHaveLength(2);
    expect(await current(email)).toMatchObject({ status: 'STOPPED', halt: 'stopped-by-admin' });
    expect(failure(await make(StopCampaignEmail).execute(second, { emailId: email.id }))).toEqual({
      code: 'marketing.invalid-state',
    });
    unwrap(await job());
    expect(mailed).toHaveLength(2);
  });

  it('waits, and mails nobody, in quiet hours, while off and without a named sender', async () => {
    const { email } = await dueEmail();
    quiet = true;
    unwrap(await job());
    quiet = false;
    senderReady = false;
    unwrap(await job());
    senderReady = true;
    settings = { ...settings, mode: 'off' };
    unwrap(await job());
    expect(mailed).toEqual([]);
    expect((await current(email)).status).toBe('SCHEDULED');
    // Three days late is too late: an offer is not mailed then.
    settings = { ...settings, mode: 'live' };
    clock.set(Temporal.Instant.from('2027-02-14T00:00:00Z'));
    unwrap(await job());
    expect(mailed).toEqual([]);
    expect(await current(email)).toMatchObject({ status: 'STOPPED', halt: 'time-over' });
  });

  it('counts and mails only the test accounts in test mode, all of them', async () => {
    settings = { ...settings, mode: 'test', testAccountIds: [audience[3]!], holdOutBps: 5000 };
    const { email } = await dueEmail();
    expect(email.count).toMatchObject({ audience: 1 });
    unwrap(await job());
    expect(mailed.map((one) => one.accountId)).toEqual([audience[3]]);
  });

  it('never takes a count of the test accounts for one of the customers, nor the other way', async () => {
    settings = { ...settings, mode: 'test', testAccountIds: [audience[3]!] };
    const other = await readyEmail();
    const { campaign, email } = await dueEmail();
    settings = { ...settings, mode: 'live' };
    unwrap(await job());
    expect(mailed).toEqual([]);
    expect(await current(email)).toMatchObject({ status: 'DRAFT', halt: 'mode-changed' });
    expect((await view(other.campaign)).emails[0]!.blockers).toEqual(['not-counted']);
    unwrap(await job());
    expect((await view(campaign)).emails[0]).toMatchObject({
      email: { count: { mode: 'live', audience: 5 } },
      blockers: [],
    });
    // One on its way to customers stops, and says why: the others would never get it.
    const again = unwrap(await schedule(await current(email), '2027-02-12T00:00:00Z'));
    clock.set(Temporal.Instant.from('2027-02-12T00:00:00Z'));
    outcome = (accountId) => (accountId === audience[1] ? 'not-sent' : 'sent');
    unwrap(await job());
    settings = { ...settings, mode: 'test' };
    unwrap(await job());
    expect(mailed).toHaveLength(1);
    expect(await current(again)).toMatchObject({ status: 'STOPPED', halt: 'mode-changed' });
  });

  it('keeps a part of the customers without the email, always the same ones', async () => {
    settings = { ...settings, holdOutBps: 5000 };
    const { email } = await dueEmail();
    unwrap(await job());
    const held = audience.filter((one) => isHeldOut(email.id, one, 5000));
    expect(await states(email)).toEqual(
      Object.fromEntries(audience.map((one) => [one, held.includes(one) ? 'HELD_OUT' : 'SENT'])),
    );
    expect(mailed.map((one) => one.accountId)).toEqual(
      audience.filter((one) => !held.includes(one)),
    );
  });

  it('waits a while after five refusals in a row', async () => {
    audience = Array.from({ length: 8 }, () => ids.next<'Account'>()).sort();
    const { email } = await dueEmail();
    outcome = () => 'refused';
    unwrap(await job());
    expect(Object.values(await states(email))).toEqual(Array(5).fill('FAILED'));
    outcome = () => 'sent';
    expect(unwrap(await job())).toMatchObject({ due: 0 });
    clock.set(clock.now().add({ minutes: 30 }));
    expect(unwrap(await job())).toMatchObject({ sent: 3 });
  });

  it('needs a second person above the limit: not the writer, not who scheduled it', async () => {
    audience = Array.from({ length: 11 }, () => ids.next<'Account'>()).sort();
    settings = { ...settings, approvalAbove: 10 };
    const { campaign, email } = await dueEmail();
    expect(email).toMatchObject({ status: 'AWAITING_APPROVAL', audienceLimit: null });
    unwrap(await job());
    expect(mailed).toEqual([]);
    expect((await view(campaign, writer)).emails[0]!.approvable).toBe(false);
    expect((await view(campaign, second)).emails[0]).toMatchObject({
      approvable: true,
      blockers: [],
    });
    const approve = make(ApproveCampaignEmail);
    expect(failure(await approve.execute(writer, target(email)))).toEqual({
      code: 'marketing.second-person-needed',
    });
    const approved = unwrap(await approve.execute(second, target(email)));
    expect(proofs.at(-1)).toEqual({ subject: `${email.id}:2` });
    expect(approved).toMatchObject({ status: 'SCHEDULED', audienceLimit: 61 });
    unwrap(await job());
    expect(mailed).toHaveLength(11);
  });

  it('counts the emails around it together, also when both were scheduled at once', async () => {
    settings = { ...settings, approvalAbove: 110 };
    const first = await readyEmail();
    const other = await readyEmail();
    unwrap(await schedule(first.email));
    // Each may still reach 55, and both together are within 110.
    expect(unwrap(await schedule(other.email)).status).toBe('SCHEDULED');
    const third = await readyEmail();
    expect(unwrap(await schedule(third.email)).status).toBe('AWAITING_APPROVAL');
    // As if the two before had not seen each other: one of them waits, the other one goes.
    settings = { ...settings, approvalAbove: 100 };
    clock.set(Temporal.Instant.from(SEND_AT));
    unwrap(await job());
    expect(mailed).toHaveLength(5);
    const both = [await current(first.email), await current(other.email)];
    expect(both.map(({ status }) => status).sort()).toEqual(['AWAITING_APPROVAL', 'SENT']);
    expect(both.map(({ halt }) => halt)).toContain('audience-grew');
  });

  it('asks a second person when more customers are there than were counted', async () => {
    settings = { ...settings, approvalAbove: 6 };
    const { email } = await dueEmail();
    audience = [...audience, ...Array.from({ length: 4 }, () => ids.next<'Account'>())].sort();
    unwrap(await job());
    expect(mailed).toHaveLength(6);
    const waiting = await current(email);
    expect(waiting).toMatchObject({
      status: 'AWAITING_APPROVAL',
      halt: 'audience-grew',
      count: { audience: 9 },
    });
    // What it reached, and still may, counts while it waits: another email cannot go around it.
    const { email: next } = await readyEmail();
    const later = await schedule(next, '2027-02-12T00:00:00Z');
    expect(unwrap(later).status).toBe('AWAITING_APPROVAL');
    unwrap(await make(StopCampaignEmail).execute(writer, { emailId: next.id }));
    clock.set(Temporal.Instant.from(SEND_AT));
    // One that has started is approved or stopped, never a draft again.
    expect(failure(await make(UnscheduleCampaignEmail).execute(writer, target(waiting)))).toEqual({
      code: 'marketing.invalid-state',
    });
    const approved = unwrap(await make(ApproveCampaignEmail).execute(second, target(waiting)));
    expect(approved.status).toBe('SENDING');
    unwrap(await job());
    expect(mailed.map((one) => one.accountId).sort()).toEqual(audience);
    expect((await current(email)).status).toBe('SENT');
  });

  it('ends one nobody approved with its campaign', async () => {
    settings = { ...settings, approvalAbove: 1 };
    const { email } = await dueEmail();
    clock.set(Temporal.Instant.from(END));
    unwrap(await job());
    expect(await current(email)).toMatchObject({ status: 'STOPPED', halt: 'time-over' });
  });

  it('gives an email back when its page or its group is not the one that was looked at', async () => {
    const { link, email } = await dueEmail();
    unwrap(
      await make(EditCampaignLink).execute(writer, {
        linkId: link.id,
        expectedVersion: link.version,
        label: link.label,
        path: '/other',
        active: true,
      }),
    );
    unwrap(await job());
    expect(await current(email)).toMatchObject({ status: 'DRAFT', halt: 'link-changed' });

    groupVersion = 3;
    const grouped = await dueEmail({ groupId: ids.next<'CustomerGroup'>() });
    groupVersion = 4;
    unwrap(await job());
    expect(await current(grouped.email)).toMatchObject({
      status: 'DRAFT',
      halt: 'group-changed',
      count: null,
    });
    unwrap(await job());
    expect((await current(grouped.email)).count).toMatchObject({ groupVersion: 4 });
    expect(mailed).toEqual([]);
  });

  it('keeps a campaign and a link an email needs; a draft may be deleted', async () => {
    const { campaign, link, email } = await draftEmail();
    const removal = { linkId: link.id, expectedVersion: link.version };
    expect(failure(await make(RemoveCampaignLink).execute(writer, removal))).toEqual({
      code: 'marketing.in-use',
    });
    await sql.query("UPDATE marketing.campaigns SET status = 'DRAFT' WHERE id = $1", [campaign.id]);
    const deletion = { campaignId: campaign.id, expectedVersion: campaign.version };
    expect(failure(await make(DeleteCampaign).execute(writer, deletion))).toEqual({
      code: 'marketing.in-use',
    });
    unwrap(await make(DeleteCampaignEmail).execute(writer, target(email)));
    unwrap(await make(DeleteCampaign).execute(writer, deletion));
  });

  it('is guarded by the database too: the second person, the state and the columns', async () => {
    const { email } = await dueEmail();
    const set = (change: string) =>
      sql.query(`UPDATE marketing.campaign_emails SET ${change} WHERE id = $1`, [email.id]).then(
        () => 'ok',
        (error: { code: string }) => error.code,
      );
    expect(await set('approved_by_account_id = scheduled_by_account_id')).toBe(CHECK);
    expect(await set('approved_by_account_id = last_edited_by_account_id')).toBe(CHECK);
    expect(await set('audience_limit = NULL')).toBe(CHECK);
    expect(await set("status = 'SENT'")).toBe(CHECK);
    expect(await set("texts = '[]'")).toBe(CHECK);
    // `sql` is the application login.
    expect(await set('campaign_id = id')).toBe(NO_PRIVILEGE);
    expect(await set("channel = 'push'")).toBe(NO_PRIVILEGE);
    expect(
      await sql
        .query(
          `INSERT INTO marketing.campaign_emails
           SELECT (jsonb_populate_record(e, jsonb_build_object('id', gen_random_uuid(), 'channel', 'sms'))).*
           FROM marketing.campaign_emails AS e WHERE id = $1`,
          [email.id],
        )
        .catch((error: { constraint?: string }) => error.constraint),
    ).toBe('campaign_emails_channel_check');
    await expect(
      sql.query('UPDATE marketing.campaign_email_recipients SET account_id = email_id'),
    ).rejects.toMatchObject({ code: NO_PRIVILEGE });
  });

  it('says when the admin has no confirmed address, or the sample did not leave', async () => {
    const { email } = await draftEmail();
    const sample = () => make(SendCampaignEmailSample).execute(writer, target(email));
    for (const [answer, code] of [
      ['no-address', 'marketing.sample-no-address'],
      ['not-sent', 'marketing.sample-not-sent'],
    ] as const) {
      deps = { ...deps, mail: { ...deps.mail, sendSample: () => Promise.resolve(answer) } };
      expect(failure(await sample())).toEqual({ code });
    }
    expect((await current(email)).sample).toBeNull();
  });

  describe('as a phone notification', () => {
    const PUSH = {
      channel: 'push',
      texts: { en: { title: 'Fresh dates', body: 'From shops near you.' } },
    };

    it('is tried, scheduled and sent through its own sender to its own audience', async () => {
      const { campaign, link, email } = await dueEmail(PUSH);
      const expected = {
        id: email.id,
        kind: 'offers',
        defaultLanguage: 'en',
        texts: PUSH.texts,
        path: `/go/${link.slug}`,
        expiresAt: campaign.endsAt,
      };
      expect(pushSamples).toEqual([
        { push: expected, pageUrl: `https://shop.example/go/${link.slug}` },
      ]);
      unwrap(await job());
      expect(pushed.map(({ accountId }) => accountId)).toEqual(audience);
      expect(pushed[0]!.push).toEqual(expected);
      expect(new Set(channels)).toEqual(new Set(['push']));
      expect([samples, mailed]).toEqual([[], []]);
      expect(await current(email)).toMatchObject({ channel: 'push', status: 'SENT' });
      expect(
        audited.find(({ action }) => action === 'marketing.campaign-email.created'),
      ).toMatchObject({
        after: { channel: 'push' },
      });
      const written = audited.filter(({ action }) => action.includes('campaign-email'));
      expect(JSON.stringify(written)).not.toContain('Fresh dates');
    });

    it('has a mode and a sender of its own', async () => {
      const { campaign, email } = await draftEmail(PUSH);
      settings = { ...settings, pushMode: 'off' };
      const sample = () => make(SendCampaignEmailSample).execute(writer, target(email));
      expect(failure(await sample())).toMatchObject({ reasons: ['switched-off'] });
      const shown = await view(campaign);
      expect(shown).toMatchObject({ mode: 'live', pushMode: 'off' });
      expect(shown.emails[0]!.blockers).toContain('switched-off');
      settings = { ...settings, mode: 'off', pushMode: 'live' };
      senderReady = false;
      unwrap(await sample());
      unwrap(await job());
      expect((await view(campaign)).emails[0]).toMatchObject({ blockers: [] });
      pushReady = false;
      expect(failure(await schedule(email))).toMatchObject({ reasons: ['sender-unconfigured'] });
      pushReady = true;
      unwrap(await schedule(email));
      clock.set(Temporal.Instant.from(SEND_AT));
      settings = { ...settings, mode: 'live', pushMode: 'off' };
      unwrap(await job());
      expect(pushed).toEqual([]);
      settings = { ...settings, mode: 'off', pushMode: 'live' };
      unwrap(await job());
      expect(pushed).toHaveLength(5);
    });

    it('reaches only the test accounts in test mode', async () => {
      settings = { ...settings, pushMode: 'test', testAccountIds: [audience[2]!] };
      await dueEmail(PUSH);
      unwrap(await job());
      expect(pushed.map(({ accountId }) => accountId)).toEqual([audience[2]]);
    });

    it('never becomes an email, nor an email a notification', async () => {
      const { link, email } = await draftEmail(PUSH);
      const edit = (change: object) =>
        make(EditCampaignEmail).execute(writer, { ...target(email), ...termsOf(link, change) });
      expect(failure(await edit({}))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'channel', code: 'value' }],
      });
      const body = { ...PUSH, texts: { en: { title: 'Fresh dates', body: 'Other words.' } } };
      expect(unwrap(await edit(body))).toMatchObject({ contentVersion: 2, sample: null });
    });

    it('counts with the emails around it for the second person', async () => {
      settings = { ...settings, approvalAbove: 9 };
      unwrap(await schedule((await readyEmail()).email));
      const second = unwrap(await schedule((await readyEmail(PUSH)).email));
      expect(second.status).toBe('AWAITING_APPROVAL');
    });
  });

  it('shows and changes nothing of another Market', async () => {
    const { campaign, email } = await dueEmail();
    const other = marketOf(otherMarketOf(code));
    const stranger = testCallContext(
      other,
      testAuthenticatedActor(other, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    const missing = { code: 'marketing.not-found' };
    const results = [
      await make(ViewCampaignEmails).execute(stranger, { campaignId: campaign.id }),
      await make(StopCampaignEmail).execute(stranger, { emailId: email.id }),
      await make(ApproveCampaignEmail).execute(stranger, target(email)),
      await make(UnscheduleCampaignEmail).execute(stranger, target(email)),
      await make(DeleteCampaignEmail).execute(stranger, target(email)),
      await make(SendCampaignEmailSample).execute(stranger, target(email)),
    ];
    expect(results.map(failure)).toEqual(results.map(() => missing));
    expect(
      await new SendCampaignEmails(gate, deps).execute(testCallContext(other, 'system'), {}),
    ).toMatchObject({ ok: true, value: { sent: 0 } });
    expect(await current(email)).toMatchObject({ status: 'SCHEDULED', version: 2 });
  });

  it('is for admins and the system only', async () => {
    const { campaign, email } = await draftEmail();
    for (const [population, acting] of [
      ['customer', false],
      ['seller', false],
      ['seller', true],
    ] as const) {
      const sellerId = ids.next<'Seller'>();
      const actor = testAuthenticatedActor(market, {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: population === 'seller' ? sellerId : null,
        ...(acting ? { actingAs: { adminAccountId: ids.next<'Account'>(), sellerId } } : {}),
      });
      const as = testCallContext(market, actor);
      const results = [
        await make(ViewCampaignEmails).execute(as, { campaignId: campaign.id }),
        await make(ScheduleCampaignEmail).execute(as, { ...target(email), sendAt: SEND_AT }),
        await make(ApproveCampaignEmail).execute(as, target(email)),
        await make(StopCampaignEmail).execute(as, { emailId: email.id }),
      ];
      expect(results.map(failure)).toEqual(results.map(() => ({ code: 'access.denied' })));
    }
    expect((await new SendCampaignEmails(gate, deps).execute(writer, {})).ok).toBe(false);
    expect((await make(ViewCampaignEmails).execute(system, { campaignId: campaign.id })).ok).toBe(
      false,
    );
  });
});
