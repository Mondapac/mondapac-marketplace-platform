import type { JobContext, JobDefinition } from '../scheduler/job-registry';
import {
  CHECK_REQUEST_JOB_EVERY,
  SEAL_JOB_EVERY,
  SEAL_JOB_MAX_RUN_MS,
  VERIFY_JOB_EVERY,
  VERIFY_JOB_MAX_RUN_MS,
} from './audit-chain-policy';
import type { AuditCheckRunner } from './audit-check-runner';
import type { AuditSealer } from './audit-sealer';

/** The job names (docs/design/domain/platform-audit.md 7, 8; P 7 "Phase 2"). */
export const AUDIT_SEAL_JOB = 'platform.audit-seal';
export const AUDIT_VERIFY_JOB = 'platform.audit-verify';
export const AUDIT_CHECK_REQUEST_JOB = 'platform.audit-check-request';

/**
 * `platform.audit-seal` (PA 7): every 10 s, at most 60 s a run, per hosted Market with the
 * scheduler's system context. It starts at once when the worker starts, so the late-row scan
 * of the first run is never pushed back by restarts (F3). Only the worker role runs jobs.
 */
export function auditSealJob(sealer: AuditSealer): JobDefinition {
  return {
    name: AUDIT_SEAL_JOB,
    every: SEAL_JOB_EVERY,
    maxRunMs: SEAL_JOB_MAX_RUN_MS,
    runAtStart: true,
    async run(context: JobContext): Promise<void> {
      await sealer.run(context);
    },
  };
}

/**
 * `platform.audit-verify` (PA 8): every hour a check from the last checkpoint, and a full one when
 * the table of runs has no completed full check of that Market in the last 24 hours, whichever
 * process made it (PA 8.1).
 */
export function auditVerifyJob(runner: AuditCheckRunner): JobDefinition {
  return {
    name: AUDIT_VERIFY_JOB,
    every: VERIFY_JOB_EVERY,
    maxRunMs: VERIFY_JOB_MAX_RUN_MS,
    run: (context: JobContext) => runner.scheduled(context),
  };
}

/** `platform.audit-check-request` (PA 8.1): starts the check an admin asked for within seconds. */
export function auditCheckRequestJob(runner: AuditCheckRunner): JobDefinition {
  return {
    name: AUDIT_CHECK_REQUEST_JOB,
    every: CHECK_REQUEST_JOB_EVERY,
    maxRunMs: VERIFY_JOB_MAX_RUN_MS,
    run: (context: JobContext) => runner.requested(context),
  };
}
