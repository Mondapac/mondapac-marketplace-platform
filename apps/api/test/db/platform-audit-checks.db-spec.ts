import { devNull } from 'node:os';
import { Logger, type INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import pino from 'pino';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { AppModule } from '../../src/app.module';
import type { AuditCheckFilter, AuditChecks } from '../../src/platform/audit/audit-checks';
import { AuditCheckRecorder, NO_PLACE } from '../../src/platform/audit/audit-check-recorder';
import { AuditCheckRunner } from '../../src/platform/audit/audit-check-runner';
import { RUN_ABANDONED_AFTER } from '../../src/platform/audit/audit-finding-policy';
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
import { RecordingAnchor } from '../support/in-memory-audit-chain';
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
            anchorsMissing: null,
            epoch: 1,
            outsideCopy: 'not-set-up',
            anchorsRead: 0,
            newestAnchor: null,
            proven: [],
            anchorsHeld: [],
            closedEpochs: [],
            complete: true,
            ...answer,
          };
        },
      } as unknown as AuditVerifier,
      new RecordingAnchor(),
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
    /** Until another session waits for a lock the owner's open transaction holds. */
    async function waitForLock(): Promise<void> {
      const watcher = new Client({ connectionString: ownerTestDatabaseUrl() });
      await watcher.connect();
      try {
        for (let tries = 0; tries < 200; tries += 1) {
          const { rows } = await watcher.query(
            `SELECT 1 FROM pg_locks WHERE NOT granted AND pid <> pg_backend_pid()
                AND transactionid IS NOT NULL`,
          );
          if (rows.length > 0) return;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        throw new Error('nobody waited');
      } finally {
        await watcher.end();
      }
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
        return ok(await store.begin(market, { id: dead, ...run, startedAt }, RUN_ABANDONED_AFTER));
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
        'full schedule complete',
      ]);
      // Somebody hears of the dead one, once; the full check after it closes the finding.
      expect(await events()).toEqual(['verify-incomplete 1 s2']);
      expect(await findings()).toEqual(['audit.verify.incomplete cleared']);
    });

    it('never takes over a run whose process is only a little ahead', async () => {
      const begin = (last: string, startedAt: Temporal.Instant) =>
        unitOfWork.run(market, async () =>
          ok(
            await store.begin(
              market,
              {
                id: `01990000-0000-7000-8000-0000000000${last}` as Id<'AuditCheckRun'>,
                kind: 'full',
                trigger: 'schedule',
                requestedBy: null,
                startedAt,
              },
              RUN_ABANDONED_AFTER,
            ),
          ),
        );
      await begin('d2', clock.now().add({ milliseconds: 200 }));
      await expect(begin('d3', clock.now())).resolves.toMatchObject({
        value: { began: false, abandoned: 0 },
      });
      expect(await runs()).toEqual(['full schedule running']);
    });

    it('opens a finding again that another process clears at the same moment', async () => {
      const lagging = 'audit.seal.lagging' as const;
      await recorder.see(context, lagging, [], null);
      const id = (await owner.query<{ id: string }>('SELECT id FROM platform.audit_check_findings'))
        .rows[0]!.id;
      later({ minutes: 20 });
      await owner.query('BEGIN');
      await owner.query(
        `UPDATE platform.audit_check_findings SET state = 'cleared', cleared_at = now() WHERE id = $1`,
        [id],
      );
      // It reads the finding as open and waits for the row; then the other one commits.
      const seen = recorder.see(context, lagging, [], null);
      await waitForLock();
      await owner.query('COMMIT');
      await seen;
      expect(await findings()).toEqual([`${lagging} open`]);
      expect(await events()).toEqual(['seal-lagging 1 s2', 'seal-lagging 1 s2']);
    });

    it('opens a cleared finding again although its last sight lies ahead of the clock', async () => {
      const see = () => recorder.see(context, 'audit.seal.lagging', [], null);
      await see();
      const ahead = new Date(clock.now().add({ hours: 1 }).epochMilliseconds);
      await owner.query(
        `UPDATE platform.audit_check_findings SET state = 'cleared', cleared_at = $1, last_seen_at = $1`,
        [ahead],
      );
      await see();
      expect(await findings()).toEqual(['audit.seal.lagging open']);
      expect(await events()).toHaveLength(2);
      const { rows } = await owner.query('SELECT last_seen_at FROM platform.audit_check_findings');
      expect(rows).toEqual([{ last_seen_at: ahead }]);
    });

    it('checks in full after a check that did not complete, and only that one clears it', async () => {
      await runner.scheduled(context);
      later({ hours: 1 });
      answer = { complete: false, outsideCopy: 'incomplete', anchorsMissing: 'Unknown' };
      await runner.scheduled(context);
      expect(await findings()).toEqual(['audit.anchor.unreadable open']);
      later({ hours: 1 });
      answer = { outsideCopy: 'read' };
      await runner.scheduled(context);
      expect(modes).toEqual(['full', 'incremental', 'full']);
      expect(await findings()).toEqual(['audit.anchor.unreadable cleared']);
    });

    it('leaves the other Market alone', async () => {
      const other = testCallContext(
        testMarketContext(code === 'AU' ? 'ZZ' : 'AU', PLATFORM_TENANT_ID),
        'system',
      );
      const same = { findings: [found('audit.row.mismatch', 3n, 1)] };
      answer = same;
      await runner.scheduled(other);
      await runner.scheduled(context);
      later({ hours: 25 });
      answer = {};
      await ask();
      await runner.requested(other);
      expect(modes).toHaveLength(2);
      await runner.requested(context);
      expect(await findings()).toEqual(['audit.row.mismatch 3 cleared']);
      const { rows } = await owner.query(
        `SELECT state, alerted_at = first_seen_at AS once FROM platform.audit_check_findings
          WHERE market_id = $1`,
        [other.market.marketId],
      );
      expect(rows).toEqual([{ state: 'open', once: true }]);
    });

    it("gives the API's login no way to write or close a result", async () => {
      const api = new Client({ connectionString: testDatabaseUrl() });
      await api.connect();
      try {
        const values = `'01990000-0000-7000-8000-0000000000e1', '${code}', 'default', '${ADMIN}'`;
        const columns = 'id, market_id, tenant_id, requested_by, requested_at';
        const into = 'INSERT INTO platform.audit_check_requests';
        const refused = { code: '42501' };
        await expect(
          api.query(`${into} (${columns}, closed_at) VALUES (${values}, now(), now())`),
        ).rejects.toMatchObject(refused);
        for (const statement of [
          `UPDATE platform.audit_check_findings SET state = 'open'`,
          `UPDATE platform.audit_check_runs SET state = 'complete'`,
          'DELETE FROM platform.audit_check_findings',
          'INSERT INTO platform.audit_check_runs DEFAULT VALUES',
          'INSERT INTO platform.audit_check_findings DEFAULT VALUES',
        ]) {
          await expect(api.query(statement)).rejects.toMatchObject(refused);
        }
        // A time no Date can hold would stop every read of the page.
        await expect(
          api.query(`${into} (${columns}) VALUES (${values}, 'infinity')`),
        ).rejects.toMatchObject({ constraint: 'audit_check_requests_requested_at_check' });
      } finally {
        await api.end();
      }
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

    describe('the list of checks', () => {
      const none = {
        ...{ from: null, to: null, kind: null, trigger: null, copy: null },
        ...{ found: null, states: null, codes: null, about: null },
      } as const;
      const list = async (
        filter: Partial<AuditCheckFilter> = {},
        page: Partial<Parameters<AuditChecks['list']>[2]> = {},
        by = market,
      ) => {
        const result = await unitOfWork.run(
          by,
          async () =>
            ok(
              await checks.list(
                by,
                { ...none, deadBefore: clock.now().subtract({ minutes: 15 }), ...filter },
                {
                  sort: 'started',
                  direction: 'desc',
                  offset: 0,
                  limit: 50,
                  counted: true,
                  ...page,
                },
              ),
            ),
          { readOnly: true },
        );
        if (!result.ok || result.value === 'too-wide') throw new Error('no list');
        const { rows, total } = result.value;
        const hours = rows.map(({ startedAt }) => start.until(startedAt).total({ unit: 'hours' }));
        return { hours, rows, total };
      };
      const hoursOf = async (filter: Partial<AuditCheckFilter>) => (await list(filter)).hours;

      /** Hours 0 to 6: clean, a finding seen at 1, 2 and 3, a failure, a requested one, a dead one. */
      beforeEach(async () => {
        const takesTime = () => {
          later({ seconds: 10 });
          return Promise.resolve();
        };
        during = takesTime;
        const at = (hour: number) => clock.set(start.add({ hours: hour }));
        await runner.scheduled(context);
        answer = {
          findings: [found('audit.row.mismatch', 3n, 1), found('audit.row.unsealed', null)],
        };
        for (const hour of [1, 2, 3]) {
          at(hour);
          await runner.scheduled(context);
        }
        at(4);
        answer = new Error('stopped');
        await expect(runner.scheduled(context)).rejects.toThrow('stopped');
        at(5);
        answer = {};
        await ask();
        await runner.requested(context);
        at(6);
        jest.spyOn(store, 'finish').mockRejectedValueOnce(new Error('killed'));
        during = () => Promise.reject(new Error('killed'));
        await expect(runner.scheduled(context)).rejects.toThrow('killed');
      });

      it('pages, counts and sorts, an empty number last, and shows another Market nothing', async () => {
        const all = await list();
        expect(all).toMatchObject({ hours: [6, 5, 4, 3, 2, 1, 0], total: 7 });
        expect(all.rows.map(({ findings: n }) => n)).toEqual([null, 0, null, 2, 2, 2, 0]);
        await expect(list({}, { offset: 2, limit: 2, counted: false })).resolves.toMatchObject({
          hours: [4, 3],
          total: null,
        });
        const byFindings = await list({}, { sort: 'findings' });
        expect(byFindings.hours).toEqual([3, 2, 1, 5, 0, 6, 4]);
        expect((await list({}, { sort: 'records', direction: 'asc' })).hours.slice(-2)).toEqual([
          6, 4,
        ]);
        const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', PLATFORM_TENANT_ID);
        await expect(list({}, {}, other)).resolves.toMatchObject({ rows: [], total: 0 });
      });

      it('meets every condition', async () => {
        const at = (hours: number) => start.add({ hours });
        expect(await hoursOf({ from: at(2), to: at(4) })).toEqual([3, 2]);
        expect(await hoursOf({ kind: 'incremental' })).toEqual([6, 4, 3, 2, 1]);
        expect(await hoursOf({ kind: 'full' })).toEqual([5, 0]);
        expect(await hoursOf({ trigger: 'request' })).toEqual([5]);
        expect(await hoursOf({ copy: 'not-set-up' })).toEqual([5, 3, 2, 1, 0]);
        expect(await hoursOf({ found: true })).toEqual([3, 2, 1]);
        expect(await hoursOf({ states: ['complete'], found: false })).toEqual([5, 0]);
        // A check that says running is running for 15 minutes; then it died.
        expect(await hoursOf({ states: ['running'] })).toEqual([6]);
        expect(await hoursOf({ states: ['failed', 'abandoned'] })).toEqual([4]);
        later({ minutes: 16 });
        expect(await hoursOf({ states: ['running'] })).toEqual([]);
        expect(await hoursOf({ states: ['failed', 'abandoned'] })).toEqual([6, 4]);
      });

      it('finds the checks that ran while a finding was open, also the one in the middle', async () => {
        expect(await hoursOf({ codes: ['audit.row.mismatch'] })).toEqual([3, 2, 1]);
        expect(await hoursOf({ codes: ['audit.chain.gap'] })).toEqual([]);
        expect(await hoursOf({ about: { chainSeq: 3n } })).toEqual([3, 2, 1]);
        expect(await hoursOf({ about: { chainSeq: 4n } })).toEqual([]);
        expect(await hoursOf({ about: { id: ROW } })).toEqual([3, 2, 1]);
        const [newest] = (await list()).rows;
        expect(await hoursOf({ about: { id: newest!.id } })).toEqual([6]);
        const from = start.add({ hours: 2 });
        expect(await hoursOf({ codes: ['audit.row.mismatch'], from })).toEqual([3, 2]);
        expect(
          await hoursOf({ codes: ['audit.row.mismatch'], about: { id: ROW }, to: from }),
        ).toEqual([1]);
      });

      it('answers too-wide for findings in more spans of time than it reads', async () => {
        await owner.query(
          `INSERT INTO platform.audit_check_findings
             (id, market_id, tenant_id, code, chain_seq, state, first_seen_at, last_seen_at, cleared_at)
           SELECT gen_random_uuid(), $1, $2, 'audit.seal.late-row', n, 'cleared', t, t, t
             FROM generate_series(1, 501) n, LATERAL (SELECT $3::timestamptz + n * interval '1 minute') s(t)`,
          [code, PLATFORM_TENANT_ID, new Date(start.epochMilliseconds)],
        );
        await expect(list({ codes: ['audit.seal.late-row'] })).rejects.toThrow('no list');
        const to = start.add({ hours: 2 });
        expect(await hoursOf({ codes: ['audit.seal.late-row'], to })).toEqual([1]);
      });

      it('opens a check with the findings of its time, the worst first', async () => {
        const middle = (await list()).rows[4]!;
        const read = async (limit: number) => {
          const result = await unitOfWork.run(
            market,
            async () => ok(await checks.findingsDuring(market, middle, limit)),
            { readOnly: true },
          );
          if (!result.ok) throw new Error('no findings');
          return result.value;
        };
        await owner.query(
          `INSERT INTO platform.audit_check_findings
             (id, market_id, tenant_id, code, state, first_seen_at, last_seen_at)
           VALUES (gen_random_uuid(), $1, $2, 'audit.seal.lagging', 'open', $3, $4),
                  (gen_random_uuid(), $1, $2, 'audit.new.code', 'open', $3, $4),
                  (gen_random_uuid(), $1, $2, 'audit.seal.stalled', 'open', $4, $4)`,
          [
            code,
            PLATFORM_TENANT_ID,
            new Date(start.epochMilliseconds),
            new Date(start.add({ hours: 3 }).epochMilliseconds),
          ],
        );
        const { findings: during, total } = await read(100);
        expect(total).toBe(4);
        expect(during.map((one) => one.severity)).toEqual(['s1', 's1', 's1', 's2']);
        expect(during.map((one) => one.code)).toEqual(
          expect.arrayContaining(['audit.row.mismatch', 'audit.row.unsealed', 'audit.new.code']),
        );
        const mismatch = during.find((one) => one.code === 'audit.row.mismatch')!;
        expect(mismatch).toMatchObject({
          chainSeq: 3n,
          open: false,
          alertEventId: expect.any(String) as unknown,
        });
        expect(mismatch.firstRunId).toBe((await list()).rows[5]!.id);
        await expect(read(2)).resolves.toMatchObject({ total: 4, findings: { length: 2 } });

        const byIds = await unitOfWork.run(
          market,
          async () => ok(await checks.byIds(market, [middle.id, ROW])),
          { readOnly: true },
        );
        expect(byIds).toMatchObject({ value: [{ id: middle.id, fromSeq: 1n, pinnedHead: 100n }] });
      });

      it('counts a full check without the outside copy no longer once there is one', async () => {
        const lastFull = async (outsideCopy: boolean) => {
          const result = await unitOfWork.run(
            market,
            async () => ok(await store.lastCompleteFull(market, clock.now(), outsideCopy)),
            { readOnly: true },
          );
          return result.ok ? result.value : undefined;
        };
        expect((await lastFull(false))?.toString()).toBe(start.add({ hours: 5 }).toString());
        await expect(lastFull(true)).resolves.toBeNull();
      });

      it('reads the state of the copy and of the sealing', async () => {
        const reading = async () => {
          const result = await unitOfWork.run(
            market,
            async () => ok(await checks.read(market, clock.now())),
            { readOnly: true },
          );
          if (!result.ok) throw new Error('no reading');
          return result.value;
        };
        await expect(reading()).resolves.toMatchObject({
          outsideCopy: { state: 'not-set-up', lastComparedAt: null },
          sealing: { waiting: expect.any(Number) as unknown },
          lastCompleteFull: { anchors: 'not-set-up' },
          foundByCheck: true,
        });
        during = () => Promise.resolve();
        later({ hours: 1 });
        answer = { outsideCopy: 'read' };
        await runner.scheduled(context);
        const compared = clock.now();
        later({ hours: 1 });
        answer = { anchorsMissing: 'Gone', outsideCopy: 'incomplete', complete: false };
        await runner.scheduled(context);
        const read = await reading();
        expect(read.outsideCopy).toEqual({ state: 'unreadable', lastComparedAt: compared });
        expect(read.openCodes).toContain('audit.anchor.unreadable');
        // The full checks from before there was a copy no longer count, as for the worker.
        expect(read.lastCompleteFull).toMatchObject({ anchors: 'read', startedAt: compared });
      });

      it('reads the sealing of the newest opened epoch, above where it started', async () => {
        const sealing = async () => {
          const result = await unitOfWork.run(
            market,
            async () => ok(await checks.read(market, clock.now())),
            { readOnly: true },
          );
          if (!result.ok) throw new Error('no reading');
          return result.value.sealing;
        };
        // Both lie above every record another file leaves in this database.
        const waitingId = app.get<IdGenerator>(ID_GENERATOR).next<'AuditLog'>();
        await owner.query(
          `INSERT INTO platform.audit_log
             (id, market_id, tenant_id, occurred_at, actor_type, action, target_type, target_id,
              correlation_id)
           VALUES ($1::uuid, $2, $3, '2199-12-31T00:00:00Z', 'SYSTEM', 'alpha.thing.changed',
                   'alpha.thing', $1::text, 'audit-checks-epoch-fixture')`,
          [waitingId, code, PLATFORM_TENANT_ID],
        );
        try {
          expect((await sealing()).waiting).toBeGreaterThan(0);
          await owner.query(
            `INSERT INTO platform.audit_chain_epochs
               (market_id, tenant_id, epoch, reason_code, genesis_epoch, genesis_chain_seq,
                genesis_prev_hash, genesis_hash_version, start_occurred_at, start_audit_log_id,
                closed_chain_seq, opened_at, correlation_id)
             VALUES ($1, $2, 1000000, 'restore', 1, 1, $3, 1, $4, $5, 1, $4, 'operator-0001')`,
            [code, PLATFORM_TENANT_ID, Buffer.alloc(32, 7), '2200-01-01T00:00:00.000Z', ROW],
          );
          await expect(sealing()).resolves.toEqual({
            lastSealedAt: null,
            waiting: 0,
            oldestWaitingAt: null,
          });
        } finally {
          // Both tables are append-only, also for their owner; one implicit transaction.
          await owner.query(
            `ALTER TABLE platform.audit_chain_epochs DISABLE TRIGGER USER;
             ALTER TABLE platform.audit_log DISABLE TRIGGER USER;
             DELETE FROM platform.audit_chain_epochs WHERE epoch = 1000000;
             DELETE FROM platform.audit_log WHERE correlation_id = 'audit-checks-epoch-fixture';
             ALTER TABLE platform.audit_log ENABLE TRIGGER USER;
             ALTER TABLE platform.audit_chain_epochs ENABLE TRIGGER USER`,
          );
        }
      });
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
