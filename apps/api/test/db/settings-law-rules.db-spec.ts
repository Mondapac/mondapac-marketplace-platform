import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  LAW_RULE_NAMES,
  LAW_RULES,
  RETENTION_RULE_NAMES,
} from '../../src/modules/settings/domain/law-rules';
import type { LawRuleHold, LawRuleVersion } from '../../src/modules/settings/domain/law-rules';
import type { LawRuleProposal } from '../../src/modules/settings/application/ports/law-rule-proposal.repository';
import { PrismaLawRuleProposalRepository } from '../../src/modules/settings/infrastructure/prisma-law-rule-proposal.repository';
import { PrismaLawRuleRepository } from '../../src/modules/settings/infrastructure/prisma-law-rule.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The versions of the law and tax rules as the application role on both Market fixtures (ADR-0076):
// one chain per rule that never forks, cancelled before its start or never, and nothing else changed or
// deleted, whoever asks. The table keeps its rows, so every test works on what the last one left.

const TABLE = 'settings.law_rule_versions';
const [CHECK, UNIQUE, RESTRICT, NO_PRIVILEGE] = ['23514', '23505', '23001', '42501'];
const REASON = 'The law changed on 1 July.';

const sleep = (ms: number) => new Promise<string>((done) => setTimeout(() => done('waits'), ms));

describe.each(TEST_MARKETS)('law and tax rules in market %s (database)', (code) => {
  const market = marketOf(code);
  // The trigger compares with the clock of the database, so these tests live in real time.
  const now = () => Temporal.Now.instant().round('millisecond');
  const ids = new UuidV7IdGenerator(new FixedClock(now()));
  const ADMIN = ids.next<'Account'>();
  let db: Persistence;
  let store: PrismaLawRuleRepository;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaLawRuleRepository(db.service);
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
  const versionOf = (patch: Partial<LawRuleVersion> = {}): LawRuleVersion => {
    const scheduledAt = now();
    return {
      ...{ id: ids.next<'LawRuleVersion'>(), rule: 'tax-year', values: { startMonth: 4 } },
      ...{ startsAt: scheduledAt.add({ hours: 24 }), followsId: null, reason: REASON },
      ...{ scheduledAt, scheduledBy: ADMIN, cancelled: null },
      ...patch,
    };
  };
  const add = (version: LawRuleVersion) => inUnit(() => store.add(market, version));
  const cancel = ({ id }: LawRuleVersion, where = market) =>
    inUnit(() => store.cancel(where, id, { at: now(), by: ADMIN, reason: REASON }), where);
  const row = (patch: Record<string, unknown> = {}) => {
    const at = now();
    return {
      ...{ market_id: code, tenant_id: market.tenantId, id: ids.next(), rule: 'tax-year' },
      ...{ values: { startMonth: 4 }, starts_at: at.add({ hours: 24 }).toString() },
      ...{ follows_id: null, reason: REASON, scheduled_at: at.toString(), scheduled_by: ADMIN },
      ...patch,
    };
  };
  const insert = (patch: Record<string, unknown>) => {
    const values = row(patch);
    const keys = Object.keys(values);
    return app.query(
      `INSERT INTO ${TABLE} (${keys.map((key) => `"${key}"`).join(', ')})
       VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
      Object.values(values),
    );
  };

  it('keeps what waits for a second admin: one of a rule, closed once, never changed', async () => {
    const PROPOSALS = 'settings.law_rule_proposals';
    const proposals = new PrismaLawRuleProposalRepository(db.service);
    const proposal = (change: LawRuleProposal['change']): LawRuleProposal => ({
      ...{ id: ids.next<'LawRuleProposal'>(), rule: 'tax-year', change, reason: REASON },
      ...{ proposedAt: now(), proposedBy: ADMIN },
    });
    const put = (one: LawRuleProposal) => inUnit(() => proposals.add(market, one));
    const close = ({ id }: LawRuleProposal, state: 'applied' | 'withdrawn', where = market) =>
      inUnit(() => proposals.close(where, id, { state, at: now(), by: ADMIN }), where);
    const open = () => inUnit(() => proposals.open(market));

    const elsewhere = marketOf(TEST_MARKETS.find((one) => one !== code)!);
    const schedule = { kind: 'schedule', values: { startMonth: 4 } } as const;
    const changes: LawRuleProposal['change'][] = [
      { ...schedule, startsOn: null, followsId: null },
      { ...schedule, startsOn: '2027-07-01', followsId: ids.next<'LawRuleVersion'>() },
      { kind: 'cancel', versionId: ids.next<'LawRuleVersion'>() },
      { kind: 'release', seq: 3 },
    ];
    for (const change of changes) {
      const waits = proposal(change);
      await put(waits);
      expect(await open()).toEqual([waits]);
      await expect(put(proposal(change))).rejects.toThrow();
      expect(await close(waits, 'applied', elsewhere)).toBe(false);
      expect(await close(waits, 'applied')).toBe(true);
      expect(await close(waits, 'withdrawn')).toBe(false);
      expect(await open()).toEqual([]);
    }

    const waits = proposal({ kind: 'release', seq: 4 });
    await put(waits);
    const update = (client: Client, set: string) =>
      client.query(`UPDATE ${PROPOSALS} SET ${set} WHERE id = $1`, [waits.id]);
    const closing = "state = 'applied', closed_at = proposed_at, closed_by = proposed_by";
    for (const [client, set, refused] of [
      [app, "reason = 'Something else entirely'", NO_PRIVILEGE],
      [owner, "state = 'open'", RESTRICT],
      [owner, `hold_seq = 5, ${closing}`, RESTRICT],
      [owner, "state = 'applied'", CHECK],
    ] as const) {
      await expect(update(client, set)).rejects.toMatchObject({ code: refused });
    }
    expect(await close(waits, 'withdrawn')).toBe(true);

    const insertRaw = (patch: Record<string, unknown>) => {
      const values = {
        ...{ market_id: code, tenant_id: market.tenantId, id: ids.next(), rule: 'tax-year' },
        ...{ kind: 'release', hold_seq: 1, reason: REASON, proposed_at: now().toString() },
        ...{ proposed_by: ADMIN, state: 'open', ...patch },
      };
      const keys = Object.keys(values);
      return app.query(
        `INSERT INTO ${PROPOSALS} (${keys.map((key) => `"${key}"`).join(', ')})
         VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
        Object.values(values),
      );
    };
    for (const patch of [
      { kind: 'other' },
      { kind: 'cancel' },
      { kind: 'schedule', hold_seq: null },
      { kind: 'schedule', hold_seq: null, values: '[1]' },
      { hold_seq: 0 },
      { starts_on: '2027-07-01' },
      { reason: 'short' },
      { rule: 'Tax year' },
    ]) {
      await expect(insertRaw(patch)).rejects.toMatchObject({ code: CHECK });
    }
    // A stored change this release cannot read still shows, so that it can be withdrawn.
    await insertRaw({ kind: 'schedule', hold_seq: null, values: '{"startMonth": 13}' });
    const [damaged] = await open();
    expect(damaged).toMatchObject({ rule: 'tax-year', change: null });
    expect(await close(damaged as LawRuleProposal, 'withdrawn')).toBe(true);
    const closed = { state: 'applied', closed_at: now().toString(), closed_by: ADMIN };
    await expect(insertRaw(closed)).rejects.toMatchObject({ code: RESTRICT });
  });

  it('takes exactly the limits of the registry for every rule', async () => {
    for (const rule of LAW_RULE_NAMES) {
      const { fields } = LAW_RULES[rule];
      const values = (pick: 'min' | 'max'): Record<string, number | string> => ({
        ...Object.fromEntries(
          fields.map((field) => [
            field.name,
            'options' in field ? field.options.at(pick === 'min' ? 0 : -1)! : field[pick],
          ]),
        ),
        // Quiet hours never start and end at the same time.
        ...(rule === 'marketing-mail' ? { quietFrom: 1 } : {}),
      });
      // Taken, and then undone: the table keeps every row.
      const fits = async (candidate: unknown) => {
        await app.query('BEGIN');
        const refused = await insert({ rule, values: JSON.stringify(candidate) }).then(
          () => null,
          (error: { constraint?: string }) => error.constraint,
        );
        await app.query('ROLLBACK');
        if (refused !== null) {
          expect(refused).toBe(`law_rule_versions_${rule.replaceAll('-', '_')}_check`);
        }
        return refused === null;
      };
      expect(await fits(values('min'))).toBe(true);
      expect(await fits(values('max'))).toBe(true);
      for (const field of fields) {
        const { name } = field;
        if ('options' in field) {
          for (const option of field.options) {
            expect(await fits({ ...values('min'), [name]: option })).toBe(true);
          }
          for (const bad of ['', 'other', 0, true, null, [...field.options]]) {
            expect(await fits({ ...values('min'), [name]: bad })).toBe(false);
          }
        } else {
          const { min, max } = field;
          expect(await fits({ ...values('max'), [name]: max + 1 })).toBe(false);
          expect(await fits({ ...values('min'), [name]: min - 1 })).toBe(false);
          expect(await fits({ ...values('min'), [name]: String(min) })).toBe(false);
          expect(await fits({ ...values('min'), [name]: min + 0.5 })).toBe(false);
        }
        const rest = Object.entries(values('min')).filter(([key]) => key !== name);
        expect(await fits(Object.fromEntries(rest))).toBe(false);
      }
      expect(await fits({ ...values('min'), extra: 1 })).toBe(false);
      expect(await fits([1])).toBe(false);
      expect(await fits(null)).toBe(false);
    }
    await expect(insert({ rule: 'gst-rate' })).rejects.toMatchObject({ code: CHECK });
    for (const [rule, values] of [
      ['invoice-limits', { requiredMinor: 2, buyerDetailsMinor: 1 }],
      ['was-price', { windowDays: 30, minDaysAtPrice: 31 }],
      ['marketing-mail', { maxMessages: 1, perDays: 7, quietFrom: 60, quietUntil: 60 }],
    ] as const) {
      await expect(insert({ rule, values })).rejects.toMatchObject({ code: CHECK });
    }
  });

  it('refuses a start or a decision that is not now or ahead', async () => {
    const at = now();
    const ago = (minutes: number) => at.subtract({ minutes }).toString();
    for (const patch of [
      { starts_at: ago(1) },
      { scheduled_at: ago(6), starts_at: ago(6) },
      { scheduled_at: at.add({ minutes: 3 }).toString() },
      { starts_at: at.add({ seconds: 30 }).toString() },
      { cancelled_at: at.toString(), cancelled_by: ADMIN, cancel_reason: REASON },
      { follows_id: ids.next() },
    ]) {
      await expect(insert(patch)).rejects.toMatchObject({
        code: expect.stringMatching(/^(23514|23001|23503)$/) as string,
      });
    }
  });

  it('keeps one chain: no fork, no second start, cancelled from the end', async () => {
    const first = versionOf();
    await add(first);
    await expect(add(versionOf())).rejects.toThrow();
    await expect(insert({ starts_at: first.startsAt.toString() })).rejects.toMatchObject({
      code: UNIQUE,
    });
    const second = versionOf({
      ...{ followsId: first.id, startsAt: first.startsAt.add({ hours: 24 }) },
      values: { startMonth: 5 },
    });
    await expect(add({ ...second, startsAt: first.startsAt })).rejects.toThrow();
    await add(second);
    const live = await inUnit(() => store.live(market));
    expect(live.filter(({ rule }) => rule === 'tax-year')).toEqual([first, second]);

    await expect(cancel(first)).rejects.toThrow();
    expect(await cancel(second)).toBe(true);
    expect(await cancel(second)).toBe(false);
    expect(await cancel(first)).toBe(true);
    const [newest] = await inUnit(() => store.history(market, 1));
    expect(newest).toMatchObject({ id: second.id, cancelled: { by: ADMIN, reason: REASON } });
    // What was cancelled makes room for another change, and is never followed.
    await expect(add(versionOf({ followsId: first.id }))).rejects.toThrow();
    const again = versionOf();
    await add(again);
    expect(await cancel(again)).toBe(true);
  });

  it('is in force from its start on, in its own Market only, and then never cancelled', async () => {
    const at = now();
    const version = versionOf({
      ...{
        rule: 'tax-status-evidence',
        values: { retentionDays: 2000 },
        scheduledAt: at,
        startsAt: at,
      },
    });
    await add(version);
    const inForce = (where: MarketContext, when: Temporal.Instant) =>
      inUnit(() => store.inForce(where, 'tax-status-evidence', when), where);
    expect(await inForce(market, at.subtract({ seconds: 1 }))).toBeNull();
    expect(await inForce(market, at)).toEqual(version);
    const other = marketOf(TEST_MARKETS.find((one) => one !== code)!);
    expect((await inForce(other, at))?.id).not.toBe(version.id);
    expect(await inUnit(() => store.find(other, version.id), other)).toBeNull();
    await expect(cancel(version)).rejects.toThrow();
  });

  it('lets nobody cancel a change while another one is following it', async () => {
    const first = versionOf();
    await add(first);
    const other = new Client({ connectionString: testDatabaseUrl() });
    await other.connect();
    const end = `UPDATE ${TABLE} SET cancelled_at = clock_timestamp(), cancelled_by = scheduled_by,
      cancel_reason = reason WHERE market_id = $1 AND id = $2`;
    const second = ids.next();
    await app.query('BEGIN');
    await insert({ id: second, starts_at: first.startsAt.add({ hours: 1 }), follows_id: first.id });
    const cancelled = other.query(end, [code, first.id]).then(
      () => null,
      (error: { code?: string }) => error.code,
    );
    // It waits for the one that follows, and then sees it.
    expect(await Promise.race([cancelled, sleep(300)])).toBe('waits');
    await app.query('COMMIT');
    expect(await cancelled).toBe(RESTRICT);
    await other.end();
    await app.query(end, [code, second]);
    await app.query(end, [code, first.id]);
  });

  it('lets no change follow one that is being cancelled', async () => {
    const first = versionOf();
    await add(first);
    const other = new Client({ connectionString: testDatabaseUrl() });
    await other.connect();
    await other.query('BEGIN');
    await other.query(
      `UPDATE ${TABLE} SET cancelled_at = clock_timestamp(), cancelled_by = scheduled_by,
       cancel_reason = reason WHERE market_id = $1 AND id = $2`,
      [code, first.id],
    );
    const following = insert({
      id: ids.next(),
      starts_at: first.startsAt.add({ hours: 1 }),
      follows_id: first.id,
    }).then(
      () => null,
      (error: { code?: string }) => error.code,
    );
    expect(await Promise.race([following, sleep(300)])).toBe('waits');
    await other.query('COMMIT');
    expect(await following).toBe(RESTRICT);
    await other.end();
  });

  it('takes a cancellation now only, never one of another day', async () => {
    const version = versionOf();
    await add(version);
    const at = (moment: string) =>
      app.query(
        `UPDATE ${TABLE} SET cancelled_at = ${moment}, cancelled_by = scheduled_by,
         cancel_reason = reason WHERE market_id = $1 AND id = $2`,
        [code, version.id],
      );
    for (const moment of [`'1970-01-01'`, `now() + interval '2 minutes'`]) {
      await expect(at(moment)).rejects.toMatchObject({ code: RESTRICT });
    }
    await at('now()');
  });

  it('never changes what a code was given for, and keeps every row', async () => {
    const version = versionOf();
    await add(version);
    const touch = (client: Client, set: string) =>
      client.query(`UPDATE ${TABLE} SET ${set} WHERE market_id = $1 AND id = $2`, [
        code,
        version.id,
      ]);
    const values = `"values" = '{"startMonth": 9}'`;
    const end = `cancelled_at = now(), cancelled_by = scheduled_by, cancel_reason = reason`;
    await expect(touch(app, values)).rejects.toMatchObject({ code: NO_PRIVILEGE });
    for (const set of [values, `${end}, ${values}`, `starts_at = starts_at + interval '1 day'`]) {
      await expect(touch(owner, set)).rejects.toMatchObject({ code: RESTRICT });
    }
    await touch(app, end);
    await expect(
      touch(app, `cancelled_at = NULL, cancelled_by = NULL, cancel_reason = NULL`),
    ).rejects.toMatchObject({ code: RESTRICT });
    const remove = `DELETE FROM ${TABLE} WHERE market_id = $1 AND id = $2`;
    await expect(app.query(remove, [code, version.id])).rejects.toMatchObject({
      code: NO_PRIVILEGE,
    });
    await expect(owner.query(remove, [code, version.id])).rejects.toMatchObject({ code: RESTRICT });
    await expect(owner.query(`TRUNCATE ${TABLE}`)).rejects.toMatchObject({ code: RESTRICT });
  });

  it('keeps every hold decision: numbered, each the opposite of the last, its end 30 days later', async () => {
    const holdOf = (seq: number, patch: Partial<LawRuleHold> = {}): LawRuleHold => {
      const at = now();
      const held = patch.held ?? seq % 2 === 1;
      return {
        ...{ id: ids.next<'LawRuleHold'>(), rule: 'behaviour', seq, held, reason: REASON },
        ...{ effectiveAt: held ? at : at.add({ hours: 720 }), decidedAt: at, decidedBy: ADMIN },
        ...patch,
      };
    };
    const decide = (hold: LawRuleHold) => inUnit(() => store.addHold(market, hold));
    expect(await inUnit(() => store.lastHold(market, 'behaviour'))).toBeNull();
    // The first one is a hold and has the number 1.
    await expect(decide(holdOf(1, { held: false }))).rejects.toThrow();
    await expect(decide(holdOf(2, { held: true }))).rejects.toThrow();
    const hold = holdOf(1);
    await decide(hold);
    for (const bad of [
      holdOf(1),
      holdOf(2, { held: true }),
      holdOf(3),
      holdOf(2, { effectiveAt: now().add({ hours: 719 }) }),
      holdOf(2, { reason: 'too short' }),
      holdOf(2, { decidedAt: now().subtract({ minutes: 6 }) }),
      holdOf(1, { rule: 'tax-year' as never }),
    ]) {
      await expect(decide(bad)).rejects.toThrow();
    }
    const end = holdOf(2);
    await decide(end);
    await decide(holdOf(1, { rule: 'email-mark' }));
    expect(await inUnit(() => store.lastHold(market, 'behaviour'))).toEqual(end);
    const last = await inUnit(() => store.lastHolds(market));
    expect(last.map(({ rule, seq }) => [rule, seq])).toEqual([
      ['behaviour', 2],
      ['email-mark', 1],
    ]);
    expect(await inUnit(() => store.holdHistory(market, 1))).toMatchObject([
      { rule: 'email-mark' },
    ]);
    for (const client of [app, owner]) {
      for (const text of [
        'UPDATE settings.law_rule_holds SET held = NOT held',
        'DELETE FROM settings.law_rule_holds',
        'TRUNCATE settings.law_rule_holds',
      ]) {
        await expect(client.query(text)).rejects.toMatchObject({
          code: client === app ? NO_PRIVILEGE : RESTRICT,
        });
      }
    }
  });

  it('can put exactly the retention rules on hold', async () => {
    const check = await owner.query<{ text: string }>(
      `SELECT pg_get_constraintdef(oid) AS text FROM pg_constraint
       WHERE conname = 'law_rule_holds_rule_check'`,
    );
    const named = [...check.rows[0]!.text.matchAll(/'([a-z-]+)'/g)].map(([, name]) => name);
    expect(named.sort()).toEqual([...RETENTION_RULE_NAMES].sort());
  });
});
