import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { PLATFORM_TENANT_ID } from '../market-context/tenant';
import type { JobContext } from '../scheduler/job-registry';
import type { AuditCheckRunner } from './audit-check-runner';
import {
  AUDIT_CHECK_REQUEST_JOB,
  AUDIT_SEAL_JOB,
  AUDIT_VERIFY_JOB,
  auditCheckRequestJob,
  auditSealJob,
  auditVerifyJob,
} from './audit-jobs';
import type { AuditSealer } from './audit-sealer';

// The jobs of docs/design/domain/platform-audit.md 7, 8 and 8.1: their schedule. Which kind of
// check runs is the runner's choice (audit-check-runner.spec.ts, platform-audit-checks.db-spec.ts).

const context = testCallContext(
  testMarketContext('AU', PLATFORM_TENANT_ID),
  'system',
) as JobContext;

describe('the audit jobs', () => {
  it('seal every 10 s from the worker start, at most 60 s a run', async () => {
    const run = jest.fn().mockResolvedValue(undefined);
    const job = auditSealJob({ run } as unknown as AuditSealer);
    expect(job).toMatchObject({ name: AUDIT_SEAL_JOB, runAtStart: true, maxRunMs: 60_000 });
    expect(job.every.total('seconds')).toBe(10);
    await job.run(context);
    expect(run).toHaveBeenCalledWith(context);
  });

  it('check hourly, and look for a requested check every 15 s, at most 10 min a run', async () => {
    const scheduled = jest.fn().mockResolvedValue(undefined);
    const requested = jest.fn().mockResolvedValue(undefined);
    const runner = { scheduled, requested } as unknown as AuditCheckRunner;
    const hourly = auditVerifyJob(runner);
    const asked = auditCheckRequestJob(runner);

    expect(hourly).toMatchObject({ name: AUDIT_VERIFY_JOB, maxRunMs: 600_000 });
    expect(hourly.every.total('hours')).toBe(1);
    expect(asked).toMatchObject({ name: AUDIT_CHECK_REQUEST_JOB, maxRunMs: 600_000 });
    expect(asked.every.total('seconds')).toBe(15);
    await hourly.run(context);
    await asked.run(context);
    expect(scheduled).toHaveBeenCalledWith(context);
    expect(requested).toHaveBeenCalledWith(context);
  });
});
