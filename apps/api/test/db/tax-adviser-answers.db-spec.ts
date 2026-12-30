import { AdviserLegalTopics } from '../../src/modules/tax/application/adviser-legal-topics';
import { randomUUID } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { TaxSecondAdminRule } from '../../src/modules/settings';
import {
  listAdviserAnswers,
  recordAdviserAnswer,
  type AdviserDependencies,
} from '../../src/modules/tax/application/adviser-answer-flow';
import { CreateAdviserAnswer } from '../../src/modules/tax/application/use-cases/create-adviser-answer.use-case';
import { DiscardAdviserAnswer } from '../../src/modules/tax/application/use-cases/discard-adviser-answer.use-case';
import { DownloadAdviserLetter } from '../../src/modules/tax/application/use-cases/download-adviser-letter.use-case';
import { ListAdviserAnswers } from '../../src/modules/tax/application/use-cases/list-adviser-answers.use-case';
import { PurgeAdviserLetters } from '../../src/modules/tax/application/use-cases/purge-adviser-letters.use-case';
import { ReadOpenTopics } from '../../src/modules/tax/application/use-cases/read-open-topics.use-case';
import { ReadOpenTopicsForSystem } from '../../src/modules/tax/application/use-cases/read-open-topics-for-system.use-case';
import { RecordAdviserAnswer } from '../../src/modules/tax/application/use-cases/record-adviser-answer.use-case';
import { UploadAdviserLetter } from '../../src/modules/tax/application/use-cases/upload-adviser-letter.use-case';
import { WithdrawAdviserAnswer } from '../../src/modules/tax/application/use-cases/withdraw-adviser-answer.use-case';
import {
  ADVISER_TOPICS,
  type AdviserTopic,
} from '../../src/modules/tax/contracts/adviser-topics.contract';
import {
  ConfigAdviserPolicy,
  SubjectKeyAdviserLetterVault,
} from '../../src/modules/tax/infrastructure/adviser-letters';
import { ConfigTaxPolicy } from '../../src/modules/tax/infrastructure/config-tax-policy';
import {
  PrismaAdviserAnswerRepository,
  PrismaAdviserLetterRepository,
} from '../../src/modules/tax/infrastructure/prisma-adviser-answer.repository';
import { AdviserTopicsFacadeImplementation } from '../../src/modules/tax/presentation/adviser-topics.facade';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { DocumentIntake } from '../../src/platform/documents/document-intake';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { MemoryObjectStore } from '../../src/platform/storage/disk-object-store';
import { TaggedSubjectKeys } from '../support/fake-subject-keys';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The answers of the tax adviser on PostgreSQL, as the application role, in both Market fixtures
// (ADR-0073 decision 4): the life of an answer and of its letter through the real use cases, which
// topics are open, and what the guard triggers refuse to everybody. A recorded answer cannot be removed,
// so each test has topics of its own.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2026-12-26T05:00:00Z');
const PDF = Buffer.from('%PDF-1.7\nletter of the adviser');
const REASON = 'The signed letter came today.';
const REFUSED = '23001';

/** One key per subject; a destroyed one never opens again. */
class LetterKeys extends TaggedSubjectKeys {
  readonly keys = new Set<string>();
  createKey(_market: MarketContext, subject: Id): Promise<void> {
    this.keys.add(subject);
    return Promise.resolve();
  }
  destroyKey(_market: MarketContext, subject: Id): Promise<void> {
    this.keys.delete(subject);
    return Promise.resolve();
  }
  override decrypt(market: MarketContext, subject: Id, field: string, cipher: string) {
    if (!this.keys.has(subject)) {
      return Promise.resolve(err({ code: 'subject-key.destroyed' as const }));
    }
    return super.decrypt(market, subject, field, cipher);
  }
}

describe.each(TEST_MARKETS)('answers of the tax adviser in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(START);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const adminNamed = (n: number, where = market): CallContext =>
    testCallContext(
      where,
      testAuthenticatedActor(where, {
        population: 'admin',
        sellerId: null,
        sessionId: ids.next<'Session'>(),
        accountId: `01928a3c-0000-7000-8000-0000000000${n.toString(16)}` as Id<'Account'>,
      }),
    );
  const admin = adminNamed(0xa1);
  const second = adminNamed(0xa2);
  const guest = testCallContext(market, 'anonymous');
  const system = testCallContext(market, 'system');

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: AdviserDependencies;
  let store: MemoryObjectStore;
  let keys: LetterKeys;
  let audited: AuditEntry[];
  let codes: (readonly [string, string | undefined])[];
  let hasCode: boolean;
  let rule: TaxSecondAdminRule;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
    await db.close();
  });
  beforeEach(() => {
    store = new MemoryObjectStore();
    keys = new LetterKeys();
    [audited, codes, hasCode] = [[], [], true];
    rule = { required: false, admins: [] };
    deps = {
      unitOfWork: db.unitOfWork,
      answers: new PrismaAdviserAnswerRepository(db.service),
      letters: new PrismaAdviserLetterRepository(db.service),
      letterVault: new SubjectKeyAdviserLetterVault(store, keys.port),
      letterIntake: new DocumentIntake({
        configured: true,
        scan: () => Promise.resolve({ status: 'clean' } as const),
      }),
      adviserPolicy: new ConfigAdviserPolicy(markets, {
        lawRule: () => Promise.resolve(ok(null)),
      }),
      policy: new ConfigTaxPolicy(markets),
      adminNames: { namesOf: () => Promise.resolve(new Map()) },
      secondAdmin: { rule: () => Promise.resolve(rule) },
      stepUp: {
        consume: (_context, actionKey, subject) => {
          codes.push([actionKey, subject]);
          return Promise.resolve(
            hasCode
              ? ok({ sessionId: ids.next<'Session'>(), verifiedAt: clock.now() })
              : err({ code: 'second-factor.required' as const, actionKey }),
          );
        },
      },
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids,
      clock,
    };
  });

  const letterBy = async (context = admin): Promise<Id<'TaxAdviserLetter'>> => {
    const uploaded = await new UploadAdviserLetter(gate, deps).execute(context, { bytes: PDF });
    if (!uploaded.ok) throw new Error(uploaded.error.code);
    return uploaded.value.id;
  };
  const prepare = async (topic: AdviserTopic, over: Record<string, unknown> = {}, by = admin) => {
    const letterId = 'letterId' in over ? over.letterId : await letterBy(by);
    return new CreateAdviserAnswer(gate, deps).execute(by, {
      body: {
        topic,
        verdict: 'confirmed',
        answer: 'Yes, the plan is right.\nSee section 2.',
        adviserName: 'Test Adviser',
        adviserNumber: '1234 5678',
        answeredOn: '2026-12-20',
        letterId,
        ...over,
      },
    });
  };
  const prepared = async (topic: AdviserTopic, over: Record<string, unknown> = {}, by = admin) => {
    const made = await prepare(topic, over, by);
    if (!made.ok) throw new Error(made.error.code);
    return made.value.id;
  };
  const record = (answerId: string, replacesId: string | null = null, by = admin) =>
    new RecordAdviserAnswer(gate, deps).execute(by, {
      answerId,
      version: 1,
      reason: REASON,
      replacesId,
    });
  const withdraw = (answerId: string, reason = REASON) =>
    new WithdrawAdviserAnswer(gate, deps).execute(admin, { answerId, version: 2, reason });
  const facade = () =>
    new AdviserTopicsFacadeImplementation(
      new ReadOpenTopics(gate, deps),
      new ReadOpenTopicsForSystem(gate, deps),
    );
  const isOpen = async (topic: AdviserTopic, context = guest) => {
    const read = await facade().openTopics(context, [topic]);
    if (!read.ok) throw new Error(read.error.code);
    return read.value.has(topic);
  };
  const topicOf = async (topic: AdviserTopic, by = admin) => {
    const listed = await new ListAdviserAnswers(gate, deps).execute(by, {});
    if (!listed.ok) throw new Error(listed.error.code);
    return listed.value.topics.find((one) => one.topic === topic)!;
  };
  const refusedBy = async (client: Client, statement: string, values: unknown[]) =>
    client.query(statement, values).then(
      () => null,
      (error: { code?: string }) => error.code,
    );

  it('refuses an admin without the key, and an answer or a letter of another Market', async () => {
    const id = await prepared('costs');
    const { letterId } = (await topicOf('costs')).draft!;
    const without = createUseCaseGate(markets, {
      check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
    });
    const denied = err({ code: 'access.denied' });
    const recording = { answerId: id, version: 1, reason: REASON, replacesId: null };
    const ending = { answerId: id, version: 2, reason: REASON };
    expect(await new ListAdviserAnswers(without, deps).execute(admin, {})).toEqual(denied);
    expect(await new RecordAdviserAnswer(without, deps).execute(admin, recording)).toEqual(denied);
    expect(await new WithdrawAdviserAnswer(without, deps).execute(admin, ending)).toEqual(denied);
    expect(await new DownloadAdviserLetter(without, deps).execute(admin, { letterId })).toEqual(
      denied,
    );

    // The gate takes no context made by hand, so the marker is checked behind it.
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { adminAccountId: randomUUID() } },
    } as unknown as CallContext;
    expect(await listAdviserAnswers(deps, actingAs)).toEqual(denied);
    expect(await recordAdviserAnswer(deps, actingAs, recording)).toEqual(denied);

    const elsewhere = adminNamed(0xa1, marketOf(otherMarketOf(code)));
    expect((await topicOf('costs', elsewhere)).draft).toBeNull();
    expect(await record(id, null, elsewhere)).toMatchObject({ ok: false });
    expect(await new WithdrawAdviserAnswer(gate, deps).execute(elsewhere, ending)).toMatchObject({
      ok: false,
    });
    expect(await new DownloadAdviserLetter(gate, deps).execute(elsewhere, { letterId })).toEqual(
      err({ code: 'tax.adviser-letter-not-found' }),
    );
    expect(await topicOf('costs')).toMatchObject({ draft: { id }, recorded: null });
    await new DiscardAdviserAnswer(gate, deps).execute(admin, { answerId: id, version: 1 });
  });

  it('starts with every topic closed and waiting', async () => {
    const read = await facade().openTopics(guest, ADVISER_TOPICS);
    expect(read).toEqual(ok(new Set()));
    expect(await new ListAdviserAnswers(gate, deps).execute(guest, {})).toEqual(
      err({ code: 'access.unauthenticated' }),
    );
    const listed = await new ListAdviserAnswers(gate, deps).execute(admin, {});
    if (!listed.ok) throw new Error(listed.error.code);
    expect(listed.value.topics).toEqual(
      ADVISER_TOPICS.map((topic) => ({
        topic,
        state: 'waiting',
        draft: null,
        recorded: null,
        history: [],
      })),
    );
  });

  it('opens a legal topic for the modules that ask through the platform port, and closes it again', async () => {
    const legal = new AdviserLegalTopics(deps);
    expect(await legal.isOpen(guest, 'guest-sign-up-forms')).toBe(false);
    const id = await prepared('guest-sign-up-forms');
    expect(await record(id)).toEqual(ok({ id, version: 2 }));
    for (const context of [guest, system]) {
      expect(await legal.isOpen(context, 'guest-sign-up-forms')).toBe(true);
      expect(await legal.isOpen(context, 'google-one-tap')).toBe(false);
    }
    expect(await topicOf('guest-sign-up-forms')).toMatchObject({ state: 'in-use' });
    const ended = { answerId: id, version: 2, reason: REASON };
    expect(await new WithdrawAdviserAnswer(gate, deps).execute(admin, ended)).toMatchObject({
      ok: true,
    });
    expect(await legal.isOpen(guest, 'guest-sign-up-forms')).toBe(false);
  });

  it('opens a topic only with a recorded, confirmed answer, and closes it when it is withdrawn', async () => {
    const id = await prepared('commission');
    expect(await isOpen('commission')).toBe(false);
    expect(await topicOf('commission')).toMatchObject({
      state: 'waiting',
      draft: { id, version: 1, subject: `${id}:1`, blockedBy: null, letterStored: true },
    });

    expect(await record(id)).toEqual(ok({ id, version: 2 }));
    expect(codes).toEqual([['tax.adviser-answer.record', `${id}:1`]]);
    for (const context of [guest, admin, system]) {
      expect(await isOpen('commission', context)).toBe(true);
    }
    // Another topic and another Market stay closed.
    expect(await isOpen('delivery')).toBe(false);
    const elsewhere = testCallContext(marketOf(otherMarketOf(code)), 'system');
    expect((await facade().openTopics(elsewhere, ['delivery'])).ok).toBe(true);
    expect(await topicOf('commission')).toMatchObject({
      state: 'in-use',
      draft: null,
      recorded: { id, status: 'recorded', recorded: { reason: REASON } },
    });

    expect(await withdraw(id)).toEqual(ok({ id, version: 3 }));
    expect(codes[1]).toEqual(['tax.adviser-answer.withdraw', `${id}:2`]);
    expect(await isOpen('commission')).toBe(false);
    expect(await topicOf('commission')).toMatchObject({
      state: 'waiting',
      recorded: null,
      history: [{ id, status: 'withdrawn' }],
    });
    expect(audited.map(({ action }) => action)).toEqual([
      'tax.adviser-letter.upload',
      'tax.adviser-answer.create',
      'tax.adviser-answer.record',
      'tax.adviser-answer.withdraw',
    ]);
    // The audit never holds who the adviser is, what was written or why.
    expect(JSON.stringify(audited)).not.toMatch(/Test Adviser|1234 5678|the plan|signed letter/);
  });

  it('changes nothing without the code, with a stale page or a short reason', async () => {
    const id = await prepared('delivery');
    hasCode = false;
    expect(await record(id)).toMatchObject({ error: { code: 'second-factor.required' } });
    hasCode = true;
    expect(await record(id, ids.next())).toMatchObject({ error: { code: 'conflict.stale' } });
    expect(
      await new RecordAdviserAnswer(gate, deps).execute(admin, {
        answerId: id,
        version: 1,
        reason: 'short',
        replacesId: null,
      }),
    ).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await withdraw(id)).toMatchObject({ error: { code: 'conflict.stale' } });
    expect(await topicOf('delivery')).toMatchObject({
      state: 'waiting',
      draft: { id, version: 1 },
    });
    expect(await isOpen('delivery')).toBe(false);
    // One prepared answer per topic.
    expect(await prepare('delivery')).toMatchObject({
      error: { code: 'tax.adviser-answer-prepared' },
    });
    expect(
      await new DiscardAdviserAnswer(gate, deps).execute(admin, { answerId: id, version: 1 }),
    ).toEqual(ok({ id, version: 1 }));
    expect(await topicOf('delivery')).toMatchObject({ draft: null, history: [] });
  });

  it('replaces an answer with a newer one: "must change" closes the topic', async () => {
    const first = await prepared('costs');
    await record(first);
    expect(await isOpen('costs')).toBe(true);
    const next = await prepared('costs', { verdict: 'must-change' });
    // The page did not show the recorded one yet.
    expect(await record(next, null)).toMatchObject({ error: { code: 'conflict.stale' } });
    expect(await isOpen('costs')).toBe(true);
    expect(await record(next, first)).toEqual(ok({ id: next, version: 2 }));
    expect(await isOpen('costs')).toBe(false);
    expect(await topicOf('costs')).toMatchObject({
      state: 'must-change',
      recorded: { id: next },
      history: [{ id: first, status: 'replaced' }],
    });
  });

  it('lets only another admin record while a second admin is required', async () => {
    const accountOf = ({ actor }: CallContext) =>
      actor.kind === 'authenticated' ? [actor.accountId] : [];
    rule = { required: true, admins: [admin, second].flatMap(accountOf) };
    const id = await prepared('accounting-method');
    expect(await topicOf('accounting-method')).toMatchObject({
      draft: { blockedBy: 'tax.second-admin-required' },
    });
    expect(await record(id)).toMatchObject({ error: { code: 'tax.second-admin-required' } });
    expect(await isOpen('accounting-method')).toBe(false);
  });

  it('records an answer without a letter', async () => {
    const id = await prepared('commission', { letterId: null });
    expect(await topicOf('commission')).toMatchObject({
      draft: { id, letterId: null, letterStored: false },
    });
    expect(await record(id)).toEqual(ok({ id, version: 2 }));
    expect(await isOpen('commission')).toBe(true);
    await withdraw(id);
    // Something that is no letter is refused, never taken for "none".
    expect(await prepare('commission', { letterId: 'x' })).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path: 'letterId', code: 'format' }] },
    });
  });

  it('keeps a topic on hold closed, also with a confirmed answer', async () => {
    const id = await prepared('platform-free-delivery');
    expect(await record(id)).toEqual(ok({ id, version: 2 }));
    expect(await isOpen('platform-free-delivery')).toBe(false);
    expect(await topicOf('platform-free-delivery')).toMatchObject({ state: 'on-hold' });
    expect(audited.at(-1)).toMatchObject({ action: 'tax.adviser-answer.record' });
    // The discounts have an answer of their own, and it opens them alone.
    const discounts = await prepared('platform-discounts');
    await record(discounts);
    expect(await isOpen('platform-discounts')).toBe(true);
    expect(await isOpen('platform-free-delivery')).toBe(false);
    await withdraw(discounts);
    await withdraw(id);
    expect(await topicOf('platform-free-delivery')).toMatchObject({ state: 'waiting' });
  });

  it('takes a letter of this admin, or one an answer has already', async () => {
    const hers = await letterBy(second);
    expect(await prepare('own-registration', { letterId: hers })).toMatchObject({
      error: { code: 'tax.adviser-letter-not-found' },
    });
    expect(await new DownloadAdviserLetter(gate, deps).execute(admin, { letterId: hers })).toEqual(
      err({ code: 'tax.adviser-letter-not-found' }),
    );
    await prepared('own-registration', { letterId: hers }, second);
    await prepared('tax-invoice', { letterId: hers });
    const opened = await new DownloadAdviserLetter(gate, deps).execute(admin, { letterId: hers });
    expect(opened).toEqual(ok({ mediaType: 'application/pdf', bytes: PDF }));
    // Encrypted where it is kept.
    expect([...store.objects.values()].some((stored) => Buffer.from(stored).includes(PDF))).toBe(
      false,
    );
    expect(audited.at(-1)?.action).toBe('tax.adviser-letter.download');
  });

  it('keeps nothing of a letter the store refused', async () => {
    store.put = () => Promise.reject(new Error('store down'));
    expect(await new UploadAdviserLetter(gate, deps).execute(admin, { bytes: PDF })).toEqual(
      err({ code: 'tax.unavailable' }),
    );
    expect(keys.keys.size).toBe(0);
    const { rows } = await owner.query(
      'SELECT count(*)::int AS n FROM tax.adviser_letters WHERE market_id = $1 AND id::text = ANY($2)',
      [code, audited.map(({ targetId }) => targetId)],
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  it('purges a letter nobody used after a day, and a used one after the Market’s period', async () => {
    const purge = () => new PurgeAdviserLetters(gate, deps).execute(system, undefined);
    const unused = await letterBy();
    const used = await letterBy();
    const id = await prepared('adjustment-document', { letterId: used });
    await record(id);
    await withdraw(id);
    expect(await purge()).toMatchObject({ ok: true, value: { failed: 0 } });
    expect(store.objects.size).toBe(2);
    clock.advance(Temporal.Duration.from({ hours: 25 }));
    await purge();
    expect([keys.keys.has(unused), keys.keys.has(used)]).toEqual([false, true]);
    expect(store.objects.size).toBe(1);

    const days = markets.get(market.marketId).tax?.adviserLetterRetentionDays;
    clock.advance(Temporal.Duration.from({ hours: 24 * ((days ?? 3650) + 1) }));
    await purge();
    // A Market without a period keeps its letters.
    expect(keys.keys.has(used)).toBe(days === undefined);
    expect(await topicOf('adjustment-document')).toMatchObject({
      history: [{ id, letterStored: days === undefined }],
    });
    // The database takes no answer with a letter whose content is gone, whatever the software read.
    if (days !== undefined) {
      const again = `INSERT INTO tax.adviser_answers (id, market_id, tenant_id, topic, version, status,
           verdict, answer, adviser_name, adviser_number, answered_on, letter_id, created_at, created_by)
         SELECT $2, market_id, tenant_id, topic, 1, 'draft', verdict, answer, adviser_name,
           adviser_number, answered_on, letter_id, created_at, created_by
         FROM tax.adviser_answers WHERE id = $1`;
      expect(await refusedBy(sql, again, [id, randomUUID()])).toBe(REFUSED);
    }
    clock.set(START);
  });

  it('is unavailable, and never a "no", when the answers cannot be read', async () => {
    deps = {
      ...deps,
      answers: Object.assign(new PrismaAdviserAnswerRepository(db.service), {
        confirmed: () => Promise.reject(new Error('down')),
      }),
    };
    expect(await facade().openTopics(guest, ['commission'])).toEqual(
      err({ code: 'tax.unavailable' }),
    );
  });

  it('keeps recorded answers and used letters as they are, whoever asks', async () => {
    const id = await prepared('platform-discounts');
    const letterId = (await topicOf('platform-discounts')).draft!.letterId;
    await record(id);
    for (const client of [sql, owner]) {
      expect(await refusedBy(client, 'DELETE FROM tax.adviser_answers WHERE id = $1', [id])).toBe(
        REFUSED,
      );
      expect(
        await refusedBy(
          client,
          "UPDATE tax.adviser_answers SET status = 'draft', version = 1 WHERE id = $1",
          [id],
        ),
      ).toBe(REFUSED);
      expect(
        await refusedBy(client, 'UPDATE tax.adviser_letters SET purged_at = now() WHERE id = $1', [
          letterId,
        ]),
      ).toBe(REFUSED);
    }
    expect(
      await refusedBy(owner, "UPDATE tax.adviser_answers SET answer = 'no' WHERE id = $1", [id]),
    ).toBe(REFUSED);
    expect(
      await refusedBy(
        owner,
        `INSERT INTO tax.adviser_answers SELECT (jsonb_populate_record(a, jsonb_build_object(
           'id', $2::text, 'topic', 'unregistered-sellers'))).* FROM tax.adviser_answers a WHERE id = $1`,
        [id, randomUUID()],
      ),
    ).toBe(REFUSED);
    // The application cannot even name the content columns.
    expect(
      await refusedBy(sql, "UPDATE tax.adviser_answers SET verdict = 'confirmed' WHERE id = $1", [
        id,
      ]),
    ).toBe('42501');
    expect(await refusedBy(owner, 'TRUNCATE tax.adviser_answers', [])).toBe(REFUSED);
  });
});
