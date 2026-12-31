import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { RecordingAnchor } from '../../../test/support/in-memory-audit-chain';
import { TEST_MARKETS } from '../../../test/support/test-config';
import { PLATFORM_TENANT_ID } from '../market-context/tenant';
import type { JobContext } from '../scheduler/job-registry';
import { AUDIT_SEAL_JOB, AUDIT_VERIFY_JOB, auditSealJob, auditVerifyJob } from './audit-jobs';
import type { AuditSealer } from './audit-sealer';
import type { AuditVerifier, VerifyMode } from './audit-verifier';

// The two jobs of docs/design/domain/platform-audit.md 7 and 8: their schedule, and the
// verify job's choice of a full or an incremental run per Market.

const START = Temporal.Instant.from('2026-10-08T06:00:00Z');
const jobContextOf = (code: string) =>
  testCallContext(testMarketContext(code, PLATFORM_TENANT_ID), 'system') as JobContext;

describe('the audit jobs', () => {
  it('seal every 10 s from the worker start, at most 60 s a run', async () => {
    const run = jest.fn().mockResolvedValue(undefined);
    const job = auditSealJob({ run } as unknown as AuditSealer);
    expect(job).toMatchObject({ name: AUDIT_SEAL_JOB, runAtStart: true, maxRunMs: 60_000 });
    expect(job.every.total('seconds')).toBe(10);

    const context = jobContextOf('AU');
    await job.run(context);
    expect(run).toHaveBeenCalledWith(context);
  });

  it('verify hourly: full on the first run per Market and once a day, incremental between', async () => {
    const clock = new FixedClock(START);
    const modes: [string, VerifyMode][] = [];
    const verify = jest.fn((context: JobContext, mode: VerifyMode) => {
      modes.push([context.market.marketId, mode]);
      return Promise.resolve({ complete: true });
    });
    const job = auditVerifyJob(
      { verify } as unknown as AuditVerifier,
      clock,
      new RecordingAnchor(),
    );
    expect(job.name).toBe(AUDIT_VERIFY_JOB);
    expect(job.every.total('hours')).toBe(1);

    const [first, second] = TEST_MARKETS;
    await job.run(jobContextOf(first));
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    await job.run(jobContextOf(first));
    await job.run(jobContextOf(second));
    clock.advance(Temporal.Duration.from({ hours: 23 }));
    await job.run(jobContextOf(first));
    await job.run(jobContextOf(second));

    expect(modes).toEqual([
      [first, 'full'],
      [first, 'incremental'],
      [second, 'full'],
      [first, 'full'],
      [second, 'incremental'],
    ]);
  });

  it('runs the next verification full again when a full one failed', async () => {
    const clock = new FixedClock(START);
    const modes: VerifyMode[] = [];
    const verify = jest
      .fn()
      .mockImplementationOnce((_context: JobContext, mode: VerifyMode) => {
        modes.push(mode);
        return Promise.reject(new Error('database gone'));
      })
      .mockImplementation((_context: JobContext, mode: VerifyMode) => {
        modes.push(mode);
        return Promise.resolve({ complete: true });
      });
    const job = auditVerifyJob(
      { verify } as unknown as AuditVerifier,
      clock,
      new RecordingAnchor(),
    );

    await expect(job.run(jobContextOf('AU'))).rejects.toThrow('database gone');
    await job.run(jobContextOf('AU'));
    expect(modes).toEqual(['full', 'full']);
  });

  it('runs the next verification full again when a full one ran out of its budget (Mohammad C1)', async () => {
    const clock = new FixedClock(START);
    const modes: VerifyMode[] = [];
    const verify = jest
      .fn()
      .mockImplementationOnce((_context: JobContext, mode: VerifyMode) => {
        modes.push(mode);
        return Promise.resolve({ complete: false, findings: [] });
      })
      .mockImplementation((_context: JobContext, mode: VerifyMode) => {
        modes.push(mode);
        return Promise.resolve({ complete: true });
      });
    const job = auditVerifyJob(
      { verify } as unknown as AuditVerifier,
      clock,
      new RecordingAnchor(),
    );

    await job.run(jobContextOf('AU'));
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    await job.run(jobContextOf('AU'));
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    await job.run(jobContextOf('AU'));

    expect(modes).toEqual(['full', 'full', 'incremental']);
  });

  describe('after a full verification', () => {
    const clean = {
      complete: true,
      outsideCopy: 'read',
      epoch: 1,
      pinnedHead: 7n,
      findings: [] as unknown[],
    };
    const setUp = (report: object) => {
      const clock = new FixedClock(START);
      const anchor = new RecordingAnchor();
      const verify = jest.fn().mockResolvedValue({ ...clean, ...report });
      const job = auditVerifyJob({ verify } as unknown as AuditVerifier, clock, anchor);
      return { clock, anchor, verify, job };
    };

    it('tells the outside copy that the whole chain was compared and is clean, once a day', async () => {
      const { clock, anchor, job } = setUp({});
      await job.run(jobContextOf('AU'));
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await job.run(jobContextOf('AU'));
      expect(anchor.verifiedChains).toEqual([
        { marketId: 'AU', epoch: 1, chainSeq: 7n, at: START },
      ]);
    });

    it.each([
      ['a finding', { findings: [{}] }],
      ['no outside copy', { outsideCopy: 'not-set-up' }],
      ['a copy that was not read to the end', { complete: false, outsideCopy: 'incomplete' }],
      ['an empty chain', { pinnedHead: null }],
    ])('says nothing with %s', async (_what, report) => {
      const { anchor, job } = setUp(report);
      await job.run(jobContextOf('AU'));
      expect(anchor.verifiedChains).toEqual([]);
    });

    it('remembers a finding of an earlier part when the copy is read in several runs', async () => {
      const { clock, anchor, verify, job } = setUp({});
      verify.mockResolvedValueOnce({
        ...clean,
        complete: false,
        outsideCopy: 'incomplete',
        findings: [{}],
      });
      const signs: number[] = [];
      for (let run = 0; run < 3; run += 1) {
        await job.run(jobContextOf('AU'));
        signs.push(anchor.verifiedChains.length);
        clock.advance(Temporal.Duration.from({ hours: 1 }));
      }
      expect(signs).toEqual([0, 0, 1]);
      expect(verify.mock.calls.map(([, mode]: unknown[]) => mode)).toEqual([
        'full',
        'full',
        'full',
      ]);
    });

    it('verifies an empty chain fully again an hour later, so its first sign is not a day late', async () => {
      const { clock, anchor, verify, job } = setUp({});
      verify.mockResolvedValueOnce({ ...clean, pinnedHead: null });
      await job.run(jobContextOf('AU'));
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await job.run(jobContextOf('AU'));
      expect(anchor.verifiedChains).toHaveLength(1);
    });

    it('alerts and verifies fully again when that cannot be sent', async () => {
      const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { clock, anchor, verify, job } = setUp({});
      anchor.down = true;
      await job.run(jobContextOf('AU'));
      expect(errors).toHaveBeenCalledWith(
        expect.objectContaining({ msg: 'audit.anchor.failed', anchor: 'verified' }),
      );
      anchor.down = false;
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await job.run(jobContextOf('AU'));
      expect(verify.mock.calls.map(([, mode]: unknown[]) => mode)).toEqual(['full', 'full']);
      expect(anchor.verifiedChains).toHaveLength(1);
      errors.mockRestore();
    });
  });
});
