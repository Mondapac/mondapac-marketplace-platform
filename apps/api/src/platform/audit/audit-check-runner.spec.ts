import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../test/support/in-memory-audit-chain';
import { TEST_MARKETS } from '../../../test/support/test-config';
import { PLATFORM_TENANT_ID } from '../market-context/tenant';
import { AuditCheckRecorder, NO_PLACE, type SealerFinding } from './audit-check-recorder';
import { AuditCheckRunner } from './audit-check-runner';
import type { AuditCheckStore } from './audit-check-store';
import type { AuditVerifier, VerifyReport } from './audit-verifier';

// What the runner and the recorder do when the database does not take a result
// (platform-audit.md 8.1). The rules over the real tables: test/db/platform-audit-checks.db-spec.ts.

const START = Temporal.Instant.from('2026-10-08T06:00:00Z');
const gone = () => Promise.reject(new Error('database gone'));

function setUp() {
  const clock = new FixedClock(START);
  const units = new FakeUnitOfWork();
  const store = {
    begin: jest.fn().mockResolvedValue({ began: true, abandoned: 0 }),
    finish: jest.fn().mockResolvedValue(true),
    lastCompleteFull: jest.fn().mockResolvedValue(null),
    newestState: jest.fn().mockResolvedValue(null),
    openRequest: jest.fn().mockResolvedValue({ id: 'request-1', requestedBy: 'a', runId: null }),
    requestedRunSince: jest.fn().mockResolvedValue(false),
    see: jest.fn().mockResolvedValue([]),
    alerted: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(0),
    dueForReminder: jest.fn().mockResolvedValue(null),
  };
  const events = { record: jest.fn().mockResolvedValue('event-1') };
  const verify = jest.fn<Promise<VerifyReport>, unknown[]>();
  const recorder = new AuditCheckRecorder(
    units,
    store as unknown as AuditCheckStore,
    events,
    clock,
  );
  const runner = new AuditCheckRunner(
    units,
    store as unknown as AuditCheckStore,
    recorder,
    events,
    { verify } as unknown as AuditVerifier,
    { next: () => 'run-1' } as unknown as IdGenerator,
    clock,
  );
  return { clock, store, events, verify, recorder, runner };
}

describe.each(TEST_MARKETS)('the audit check when the database fails, in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const context = testCallContext(market, 'system');
  const broken: SealerFinding = {
    code: 'audit.chain.broken',
    epoch: 1,
    chainSeq: 7n,
    auditLogId: null,
    observed: new Uint8Array(32),
  };
  let errors: jest.SpyInstance;

  beforeEach(() => {
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('checks, logs and alerts without a row for the result, then fails the job', async () => {
    const s = setUp();
    s.verify.mockImplementation((_context, _mode, onFinding) => {
      (onFinding as (finding: unknown) => void)({ ...broken, marketId: code });
      return Promise.resolve({} as VerifyReport);
    });
    s.store.lastCompleteFull.mockImplementation(gone);
    s.store.begin.mockImplementation(gone);

    await expect(s.runner.scheduled(context)).rejects.toThrow('database gone');

    // Not known when the last full one was: the thorough one.
    expect(s.verify).toHaveBeenCalledWith(context, 'full', expect.any(Function));
    expect(
      s.store.see.mock.calls.map(([, problem, , , runId]) => [String(problem), runId as unknown]),
    ).toEqual([['audit.chain.broken', null]]);
    expect(s.store.finish).not.toHaveBeenCalled();
  });

  it('closes a run whose check failed, tells of it and clears nothing', async () => {
    const s = setUp();
    s.verify.mockImplementation(gone);
    s.store.see.mockResolvedValue(['finding-1']);

    await expect(s.runner.scheduled(context)).rejects.toThrow('database gone');

    expect(s.store.finish).toHaveBeenCalledWith(market, 'run-1', START, { state: 'failed' });
    expect(s.store.clear).not.toHaveBeenCalled();
    expect(s.events.record).toHaveBeenCalledWith(context, {
      code: 'verify-incomplete',
      severity: 's2',
      count: 1,
    });
  });

  it('does not check for a request whose run cannot be written: it is asked again in seconds', async () => {
    const s = setUp();
    s.store.begin.mockImplementation(gone);
    await expect(s.runner.requested(context)).rejects.toThrow('database gone');
    expect(s.verify).not.toHaveBeenCalled();
  });

  it('keeps and alerts what a check met before it stopped', async () => {
    const s = setUp();
    s.verify.mockImplementation((_context, _mode, onFinding) => {
      (onFinding as (finding: unknown) => void)({ ...broken, marketId: code });
      return gone();
    });
    s.store.see.mockResolvedValue(['finding-1']);

    await expect(s.runner.scheduled(context)).rejects.toThrow('database gone');

    expect(s.events.record.mock.calls.map(([, { code: event }]) => event as string)).toEqual([
      'chain-broken',
      'verify-incomplete',
    ]);
  });

  it('records the other codes when the database refuses one, the worst first', async () => {
    const s = setUp();
    const at = (problem: string) => ({ ...broken, code: problem, marketId: code });
    s.verify.mockResolvedValue({
      findings: [at('audit.row.noncanonical'), at('audit.anchor.mismatch'), at('audit.chain.gap')],
      findingTotals: {},
      complete: true,
      anchors: 'read',
    } as unknown as VerifyReport);
    s.store.see.mockImplementationOnce(gone);

    await expect(s.runner.scheduled(context)).rejects.toThrow('database gone');

    expect(s.store.see.mock.calls.map(([, problem]) => problem as string)).toEqual([
      'audit.anchor.mismatch',
      'audit.chain.gap',
      'audit.row.noncanonical',
      'audit.verify.incomplete',
    ]);
    expect(s.store.finish).toHaveBeenCalledWith(market, 'run-1', START, { state: 'failed' });
  });

  it('keeps what the sealer found until the database takes it, and writes it once', async () => {
    const s = setUp();
    s.store.see.mockImplementationOnce(gone);

    await s.recorder.sealerRan(context, [broken], []);
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({ msg: 'audit.finding.not-recorded', marketId: code }),
    );

    // The next runs no longer meet it: it is still written, and then not every 10 seconds.
    await s.recorder.sealerRan(context, [], []);
    await s.recorder.sealerRan(context, [broken], []);
    expect(s.store.see).toHaveBeenCalledTimes(2);
    s.clock.advance(Temporal.Duration.from({ minutes: 5 }));
    await s.recorder.sealerRan(context, [broken], []);
    expect(s.store.see).toHaveBeenCalledTimes(3);
  });

  it('never says that a condition is over in the run that met it', async () => {
    const s = setUp();
    const lagging: SealerFinding = { code: 'audit.seal.lagging', ...NO_PLACE };

    await s.recorder.sealerRan(context, [lagging], ['audit.seal.lagging', 'audit.seal.stalled']);

    const clearance = {
      codes: ['audit.seal.stalled'],
      notSeenSince: START.subtract({ minutes: 10 }),
    };
    expect(s.store.clear).toHaveBeenCalledWith(market, clearance, START);
  });
});
