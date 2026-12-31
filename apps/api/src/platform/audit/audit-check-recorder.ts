import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import type { AuditAlertCode } from './audit-alerts';
import type { AuditCheckStore, AuditFindingPlace } from './audit-check-store';
import type { AuditFindingEvents } from './audit-finding-events';
import {
  AUDIT_FINDING_RULES,
  CLEAR_AFTER,
  FINDING_REPEAT_EVERY,
  MAX_WAITING_FINDINGS,
} from './audit-finding-policy';

/** One thing the sealer found. */
export interface SealerFinding extends AuditFindingPlace {
  readonly code: AuditAlertCode;
}

/** The place of a condition: the whole Market. */
export const NO_PLACE: AuditFindingPlace = Object.freeze({
  epoch: null,
  chainSeq: null,
  auditLogId: null,
  observed: null,
});

/** What the sealer tells about one of its runs. */
export interface SealerFindings {
  /** Notes the findings of a run and the conditions it showed to be over. Never throws. */
  sealerRan(
    context: CallContext,
    found: readonly SealerFinding[],
    over: readonly AuditAlertCode[],
  ): Promise<void>;
}

/** What the recorder remembers of a Market between runs of the sealer: in memory, per process. */
interface Waiting {
  /** Findings the database has not taken yet, by place. */
  readonly findings: Map<string, SealerFinding>;
  /** When a finding, or that a condition is over, was last written, by place or code. */
  readonly writtenAt: Map<string, Temporal.Instant>;
}

const keyOf = (finding: SealerFinding): string =>
  [
    finding.code,
    finding.epoch,
    finding.chainSeq,
    finding.auditLogId,
    finding.observed === null ? '' : Buffer.from(finding.observed).toString('hex'),
  ].join('|');

/**
 * Writes findings of the audit chain into `platform.audit_check_findings` and tells the security
 * centre (platform-audit.md 8.1). One read-write unit per code holds the findings and their event,
 * so a finding is never stored without its alert. The error-level log line of the finding stays
 * whatever happens here.
 */
export class AuditCheckRecorder implements SealerFindings {
  private readonly logger = new Logger('AuditCheckRecorder');
  private readonly markets = new Map<string, Waiting>();

  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly store: AuditCheckStore,
    private readonly events: AuditFindingEvents,
    private readonly clock: Clock,
  ) {}

  /**
   * Notes findings of one code, of a run or (null) of the sealer, and records one event with how
   * many of them are new or back. Throws when the database does not take it.
   */
  async see(
    context: CallContext,
    code: AuditAlertCode,
    places: readonly AuditFindingPlace[],
    runId: string | null,
  ): Promise<void> {
    const { market } = context;
    const rule = AUDIT_FINDING_RULES[code];
    const seen = rule.kind === 'condition' ? [NO_PLACE] : places;
    await this.unitOfWork.run(market, async () => {
      const at = this.clock.now();
      const opened = await this.store.see(market, code, seen, at, runId);
      if (opened.length > 0) {
        const eventId = await this.events.record(context, {
          code: rule.event,
          severity: rule.severity,
          count: opened.length,
        });
        await this.store.alerted(market, opened, eventId, at);
      }
      return ok(undefined);
    });
  }

  /**
   * The sealer runs every 10 seconds, so the same finding is written at most once in
   * {@link FINDING_REPEAT_EVERY}. What the database does not take waits in memory for the next run.
   */
  async sealerRan(
    context: CallContext,
    found: readonly SealerFinding[],
    over: readonly AuditAlertCode[],
  ): Promise<void> {
    const { market } = context;
    const state = this.stateOf(market.marketId);
    const now = this.clock.now();
    for (const [key, at] of state.writtenAt) {
      if (Temporal.Instant.compare(now, at.add(FINDING_REPEAT_EVERY)) >= 0) {
        state.writtenAt.delete(key);
      }
    }
    for (const finding of found) {
      const key = keyOf(finding);
      if (state.writtenAt.has(key) || state.findings.has(key)) continue;
      if (state.findings.size >= MAX_WAITING_FINDINGS) {
        this.notRecorded(context, finding.code, 'full');
        continue;
      }
      state.findings.set(key, finding);
    }

    const byCode = new Map<AuditAlertCode, [string, SealerFinding][]>();
    for (const entry of state.findings) {
      const { code } = entry[1];
      byCode.set(code, [...(byCode.get(code) ?? []), entry]);
    }
    for (const [code, entries] of byCode) {
      try {
        await this.see(
          context,
          code,
          entries.map(([, finding]) => finding),
          null,
        );
      } catch {
        this.notRecorded(context, code, 'database');
        continue;
      }
      for (const [key] of entries) {
        state.findings.delete(key);
        state.writtenAt.set(key, now);
      }
    }

    // `clear` leaves what was seen in the last minutes, by this process or another.
    const codes = over.filter((code) => !byCode.has(code) && !state.writtenAt.has(`over:${code}`));
    if (codes.length === 0) return;
    try {
      await this.unitOfWork.run(market, async () =>
        ok(await this.store.clear(market, { codes, notSeenSince: now.subtract(CLEAR_AFTER) }, now)),
      );
    } catch {
      // The next run says it again.
      return;
    }
    for (const code of codes) state.writtenAt.set(`over:${code}`, now);
  }

  private notRecorded(context: CallContext, code: AuditAlertCode, reason: string): void {
    this.logger.error({
      msg: 'audit.finding.not-recorded',
      alert: true,
      marketId: context.market.marketId,
      code,
      reason,
    });
  }

  private stateOf(marketId: string): Waiting {
    let state = this.markets.get(marketId);
    if (state === undefined) {
      state = { findings: new Map(), writtenAt: new Map() };
      this.markets.set(marketId, state);
    }
    return state;
  }
}
