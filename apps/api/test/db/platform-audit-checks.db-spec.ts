import { devNull } from 'node:os';
import { Logger, type INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import pino from 'pino';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { AppModule } from '../../src/app.module';
import { AuditCheckRecorder, NO_PLACE } from '../../src/platform/audit/audit-check-recorder';
import { AuditCheckRunner } from '../../src/platform/audit/audit-check-runner';
import {
  AUDIT_CHECK_STORE,
  type AuditCheckStore,
} from '../../src/platform/audit/audit-check-store';
import {
  AUDIT_FINDING_EVENTS,
  type AuditFindingEvents,
} from '../../src/platform/audit/audit-finding-events';
import type {
  AuditFinding,
  AuditVerifier,
  VerifyMode,
  VerifyReport,
} from '../../src/platform/audit/audit-verifier';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { ID_GENERATOR } from '../../src/platform/ids/ids.module';
import { PLATFORM_TENANT_ID } from '../../src/platform/market-context/tenant';
import { PrismaAuditChecks } from '../../src/platform/persistence/audit/prisma-audit-checks';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { testAppConfig, TEST_MARKETS } from '../support/test-config';
import { asWorkerLogin, ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The results of the audit check on the real tables (docs/design/data/platform.md 11.16;
// platform-audit.md 8.1), through the worker's login, for both Market fixtures. The verifier is a
// double that answers what a case needs; the real one is in platform-audit-chain.db-spec.ts.

const ADMIN = '01990000-0000-7000-8000-00000000000a';
const ROW = '01990000-0000-7000-8000-0000000000b1';
const TABLES = ['audit_check_requests', 'audit_check_findings', 'audit_check_runs'];

describe('the results of the audit check', () => {
  const clock = new FixedClock(Temporal.Instant.from('2026-10-08T06:00:00Z'));
  let app: INestApplicationContext;
  let unitOfWork: UnitOfWork;
  let store: AuditCheckStore;
  let recorder: AuditCheckRecorder;
  let runner: AuditCheckRunner;
  let owner: Client;
  let modes: VerifyMode[];
  let answer: Partial<VerifyReport> | Error;
  /** Runs while the check is under way. */
  let during: () => Promise<void>;
  /** Every case starts ten days after the one before, so its events are its own. */
  let start = clock.now();
  const checks = new PrismaAuditChecks();

  const runnerWith = (events: AuditFindingEvents) =>
    new AuditCheckRunner(
      unitOfWork,
      store,
      new AuditCheckRecorder(unitOfWork, store, events, clock),
      events,
      {
        async verify(_context: unknown, mode: VerifyMode): Promise<VerifyReport> {
          modes.push(mode);
          await during();
          if (answer instanceof Error) throw answer;
          const findings = answer.findings ?? [];
          const totals: Record<string, number> = {};
          for (const { code } of findings) totals[code] = (totals[code] ?? 0) + 1;
          return {
            marketId: 'unused',
            mode,
            pinnedHead: 100n,
            fromSeq: 1n,
            sealsChecked: 100,
            lateSeals: 0,
            findings,
            findingTotals: totals,
            totalsAtLeast: [],
            anchors: 'not-set-up',
            complete: true,
            ...answer,
          };
        },
      } as unknown as AuditVerifier,
      app.get<IdGenerator>(ID_GENERATOR),
      clock,
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ DATABASE_URL: asWorkerLogin(testDatabaseUrl()) }),
          logDestination: pino.destination(devNull),
        }),
      ],
    })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = await moduleRef.init();
    unitOfWork = app.get<UnitOfWork>(UNIT_OF_WORK);
    store = app.get<AuditCheckStore>(AUDIT_CHECK_STORE);
    recorder = app.get(AuditCheckRecorder);
    runner = runnerWith(app.get<AuditFindingEvents>(AUDIT_FINDING_EVENTS));
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
    await app.close();
  });

  beforeEach(async () => {
    start = start.add({ hours: 240 });
    clock.set(start);
    modes = [];
    answer = {};
    during = () => Promise.resolve();
    for (const table of TABLES) await owner.query(`DELETE FROM platform.${table}`);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market: MarketContext = testMarketContext(code, PLATFORM_TENANT_ID);
    const context = testCallContext(market, 'system');
    const later = (duration: Temporal.DurationLike) =>
      clock.advance(Temporal.Duration.from(duration));
    const found = (
      problem: AuditFinding['code'],
      chainSeq: bigint | null,
      observed: number | null = null,
    ): AuditFinding => ({
      code: problem,
      marketId: code,
      epoch: 1,
      chainSeq,
      auditLogId: chainSeq === null ? ROW : null,
      observed: observed === null ? null : new Uint8Array(32).fill(observed),
    });

    /** `code count severity` of this Market's events since the case began. */
    async function events(): Promise<string[]> {
      const { rows } = await owner.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM platform.security_events
          WHERE type = 'platform.audit.finding' AND market_id = $1 AND occurred_at >= $2
          ORDER BY occurred_at, payload->>'code'`,
        [code, new Date(start.epochMilliseconds)],
      );
      return rows.map(({ payload }) =>
        [payload.code, payload.count, payload.severity].map(String).join(' '),
      );
    }
    async function findings(): Promise<string[]> {
      const { rows } = await owner.query<{ line: string }>(
        `SELECT concat_ws(' ', code, chain_seq, state) AS line
           FROM platform.audit_check_findings WHERE market_id = $1 ORDER BY code, chain_seq`,
        [code],
      );
      return rows.map(({ line }) => line);
    }
    async function runs(): Promise<string[]> {
      const { rows } = await owner.query<{ line: string }>(
        `SELECT concat_ws(' ', kind, trigger, state) AS line
           FROM platform.audit_check_runs WHERE market_id = $1 ORDER BY started_at, id`,
        [code],
      );
      return rows.map(({ line }) => line);
    }
    const ask = () =>
      unitOfWork.run(market, async () =>
        ok(
          await checks.request(market, {
            id: app.get<IdGenerator>(ID_GENERATOR).next<'AuditCheckRequest'>(),
            requestedBy: ADMIN,
            at: clock.now(),
          }),
        ),
      );

    it('keeps a finding once and alerts once, with one event per code and a count', async () => {
      const three = [
        found('audit.row.mismatch', 3n, 1),
        found('audit.row.mismatch', 4n, 1),
        found('audit.row.unsealed', null),
      ];
      answer = { findings: three };
      await runner.scheduled(context);
      expect(await events()).toEqual(['row-mismatch 2 s1', 'row-unsealed 1 s1']);

      later({ hours: 1 });
      await runner.scheduled(context);
      expect(await events()).toHaveLength(2);

      // The same row changed again is another finding.
      later({ hours: 1 });
      answer = { findings: [...three, found('audit.row.mismatch', 3n, 2)] };
      await runner.scheduled(context);
      expect((await events()).slice(2)).toEqual(['row-mismatch 1 s1']);
      expect(await findings()).toHaveLength(4);

      const other = code === 'AU' ? 'ZZ' : 'AU';
      const { rows } = await owner.query(
        'SELECT 1 FROM platform.audit_check_findings WHERE market_id = $1',
        [other],
      );
      expect(rows).toEqual([]);
      const { rows: linked } = await owner.query(
        `SELECT 1 FROM platform.audit_check_findings f
           JOIN platform.security_events e ON e.id = f.alert_event_id AND e.market_id = f.market_id`,
      );
      expect(linked).toHaveLength(4);
    });

    it('clears a finding only after a complete full check that covers it, and alerts when it is back', async () => {
      const both = [found('audit.row.mismatch', 3n, 1), found('audit.chain.gap', 150n)];
      answer = { findings: both };
      await runner.scheduled(context);
      const open = ['audit.chain.gap 150 open', 'audit.row.mismatch 3 open'];

      later({ hours: 1 });
      answer = {};
      await runner.scheduled(context);
      expect(modes).toEqual(['full', 'incremental']);
      expect(await findings()).toEqual(open);

      later({ hours: 24 });
      answer = { complete: false };
      await runner.scheduled(context);
      answer = new Error('stopped');
      later({ hours: 1 });
      await expect(runner.scheduled(context)).rejects.toThrow('stopped');
      expect(modes.slice(2)).toEqual(['full', 'full']);
      expect((await findings()).filter((line) => line.endsWith('open'))).toEqual([
        ...open,
        'audit.verify.incomplete open',
      ]);

      // 150 lies above the head this check walked to: a cut tail does not clear it.
      later({ hours: 1 });
      answer = {};
      await runner.scheduled(context);
      expect(await findings()).toEqual([
        'audit.chain.gap 150 open',
        'audit.row.mismatch 3 cleared',
        'audit.verify.incomplete cleared',
      ]);

      const before = (await events()).length;
      later({ hours: 1 });
      answer = { findings: both };
      await runner.scheduled(context);
      expect((await events()).slice(before)).toEqual(['row-mismatch 1 s1']);
      expect(await findings()).toContain('audit.row.mismatch 3 open');
    });

    it('does not clear a code whose findings were not all listed', async () => {
      answer = { findings: [found('audit.row.mismatch', 3n, 1)] };
      await runner.scheduled(context);
      later({ hours: 25 });
      answer = { findingTotals: { 'audit.row.mismatch': 5 } };
      await runner.scheduled(context);
      expect(await findings()).toEqual(['audit.row.mismatch 3 open']);
    });

    it('alerts again every day while a finding of severity s1 is open, not for the others', async () => {
      answer = {
        findings: [found('audit.row.mismatch', 3n, 1), found('audit.row.noncanonical', 5n)],
      };
      await runner.scheduled(context);
      later({ hours: 23 });
      await runner.scheduled(context);
      expect(await events()).toHaveLength(2);
      later({ hours: 1 });
      await runner.scheduled(context);
      later({ hours: 1 });
      await runner.scheduled(context);
      expect((await events()).slice(2)).toEqual(['row-mismatch 1 s1']);
    });

    it('stores no finding without its event', async () => {
      answer = { findings: [found('audit.row.mismatch', 3n, 1)] };
      const failing = runnerWith({ record: () => Promise.reject(new Error('refused')) });
      await expect(failing.scheduled(context)).rejects.toThrow('refused');
      expect(await findings()).toEqual([]);
    });

    it('takes the last full check from the table, runs one at a time and closes a dead run', async () => {
      let second: Promise<void> | null = null;
      during = () => {
        during = () => Promise.resolve();
        second = runner.scheduled(context);
        return second;
      };
      await runner.scheduled(context);
      expect(modes).toEqual(['full']);

      // A new process has no memory: the table says that a full check ran.
      later({ hours: 2 });
      await runnerWith(app.get<AuditFindingEvents>(AUDIT_FINDING_EVENTS)).scheduled(context);
      expect(modes).toEqual(['full', 'incremental']);

      // A process that died in a check leaves its row; after 15 minutes it no longer blocks.
      later({ minutes: 1 });
      const dead = '01990000-0000-7000-8000-0000000000d1' as Id<'AuditCheckRun'>;
      await unitOfWork.run(market, async () => {
        const run = { kind: 'full', trigger: 'schedule', requestedBy: null } as const;
        const startedAt = clock.now();
        return ok(await store.begin(market, { id: dead, ...run, startedAt }, startedAt));
      });
      later({ minutes: 14 });
      await runner.scheduled(context);
      expect(modes).toHaveLength(2);
      later({ minutes: 2 });
      await runner.scheduled(context);
      expect(await runs()).toEqual([
        'full schedule complete',
        'incremental schedule complete',
        'full schedule abandoned',
        'incremental schedule complete',
      ]);
    });

    it('runs a requested check once, in full, and at most one an hour', async () => {
      await runner.requested(context);
      expect(modes).toEqual([]);

      await expect(ask()).resolves.toMatchObject({ value: true });
      await expect(ask()).resolves.toMatchObject({ value: false });
      await runner.requested(context);
      await runner.requested(context);
      expect(await runs()).toEqual(['full request complete']);

      // Requests written past the API's own limit wait in the worker.
      later({ minutes: 30 });
      await ask();
      await runner.requested(context);
      expect(modes).toHaveLength(1);
      later({ minutes: 31 });
      await runner.requested(context);
      expect(modes).toEqual(['full', 'full']);
      const read = await unitOfWork.run(
        market,
        async () => ok(await checks.read(market, clock.now())),
        { readOnly: true },
      );
      expect(read).toMatchObject({
        value: { openRequest: null, last: { requestedBy: ADMIN, trigger: 'request' } },
      });
    });

    it('closes a request whose run died, without a second run', async () => {
      await ask();
      during = () => {
        // The process ends here: the row stays `running`, the request names it.
        throw new Error('killed');
      };
      jest.spyOn(store, 'finish').mockImplementationOnce(() => Promise.reject(new Error('killed')));
      await expect(runner.requested(context)).rejects.toThrow('killed');
      await runner.requested(context);
      expect(modes).toHaveLength(1);
      later({ minutes: 16 });
      await runner.requested(context);
      await runner.requested(context);
      expect(modes).toHaveLength(1);
      await expect(ask()).resolves.toMatchObject({ value: true });
    });

    it('keeps a condition of the sealer until it is over for ten minutes', async () => {
      const lagging = { code: 'audit.seal.lagging', ...NO_PLACE } as const;
      await recorder.sealerRan(context, [lagging], []);
      expect(await events()).toEqual(['seal-lagging 1 s2']);
      later({ minutes: 5 });
      await recorder.sealerRan(context, [], ['audit.seal.lagging']);
      expect(await findings()).toEqual(['audit.seal.lagging open']);
      // Back within the ten minutes: the same finding, no second alert.
      later({ minutes: 1 });
      await recorder.sealerRan(context, [lagging], []);
      expect(await events()).toHaveLength(1);
      later({ minutes: 11 });
      await recorder.sealerRan(context, [], ['audit.seal.lagging']);
      expect(await findings()).toEqual(['audit.seal.lagging cleared']);

      const read = await unitOfWork.run(
        market,
        async () => ok(await checks.read(market, clock.now())),
        { readOnly: true },
      );
      expect(read).toMatchObject({ value: { last: null, openFindings: { s1: 0, s2: 0, s3: 0 } } });
    });
  });
});
