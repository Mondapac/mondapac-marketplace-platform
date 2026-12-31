import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { Clock } from '@mondapac/shared-kernel';
import type { JobContext, JobDefinition } from '../scheduler/job-registry';
import { AnchorStoreUnavailableError, type AnchorSink } from './anchor-sink';
import { logAuditAlert } from './audit-alerts';
import {
  FULL_VERIFY_EVERY,
  SEAL_JOB_EVERY,
  SEAL_JOB_MAX_RUN_MS,
  VERIFY_JOB_EVERY,
  VERIFY_JOB_MAX_RUN_MS,
} from './audit-chain-policy';
import type { AuditSealer } from './audit-sealer';
import type { AuditVerifier, VerifyMode } from './audit-verifier';

/** The job names (docs/design/domain/platform-audit.md 7, 8; P 7 "Phase 2"). */
export const AUDIT_SEAL_JOB = 'platform.audit-seal';
export const AUDIT_VERIFY_JOB = 'platform.audit-verify';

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
 * `platform.audit-verify` (PA 8): every hour an incremental check from the last checkpoint,
 * and a full check when this process has not completed one for that Market in the last 24
 * hours, so the first run after the worker starts is full; a full run that did not complete
 * is not counted. Findings are alerts only.
 *
 * A full run that compared the chain with the whole outside copy and found nothing says so there
 * ({@link AnchorSink.verified}). When that cannot be sent, the run is not counted either.
 */
export function auditVerifyJob(
  verifier: AuditVerifier,
  clock: Clock,
  anchors: AnchorSink,
): JobDefinition {
  const logger = new Logger('AuditVerifier');
  const lastFull = new Map<string, Temporal.Instant>();
  /** Markets whose full verification takes several runs, with a finding in an earlier one. */
  const foundOnTheWay = new Set<string>();
  return {
    name: AUDIT_VERIFY_JOB,
    every: VERIFY_JOB_EVERY,
    maxRunMs: VERIFY_JOB_MAX_RUN_MS,
    async run(context: JobContext): Promise<void> {
      const marketId = context.market.marketId;
      const started = clock.now();
      const previous = lastFull.get(marketId);
      const mode: VerifyMode =
        previous === undefined ||
        Temporal.Instant.compare(started, previous.add(FULL_VERIFY_EVERY)) >= 0
          ? 'full'
          : 'incremental';
      const report = await verifier.verify(context, mode);
      // Only a completed full run counts: one that ran out of budget is retried full on the
      // next tick (Mohammad, round 2 C1).
      if (mode !== 'full') return;
      const { outsideCopy, epoch, pinnedHead: chainSeq, findings } = report;
      if (!report.complete) {
        if (findings.length > 0) foundOnTheWay.add(marketId);
        return;
      }
      if (outsideCopy === 'read' && findings.length === 0) {
        // This run may have read only the rest of the copy. And a chain that is still empty gets
        // its sign as soon as it has a head, not a day later.
        if (foundOnTheWay.delete(marketId) || chainSeq === null) return;
        try {
          await anchors.verified({ marketId, epoch, chainSeq, at: clock.now() });
        } catch (error) {
          const reason = error instanceof AnchorStoreUnavailableError ? error.reason : 'Unknown';
          logAuditAlert(
            logger,
            'audit.anchor.failed',
            { marketId, epoch },
            { anchor: 'verified', reason },
          );
          return;
        }
      }
      foundOnTheWay.delete(marketId);
      lastFull.set(marketId, started);
    },
  };
}
