import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork, UnitOfWorkOptions } from '../unit-of-work/unit-of-work';
import type { AuditAlertCode } from './audit-alerts';
import { FULL_VERIFY_EVERY } from './audit-chain-policy';
import type { AuditCheckRecorder } from './audit-check-recorder';
import type {
  AuditCheckKind,
  AuditCheckStore,
  NewAuditCheckRun,
  OpenAuditCheckRequest,
} from './audit-check-store';
import type { AuditFindingEvents } from './audit-finding-events';
import {
  AUDIT_FINDING_RULES,
  CLEAR_AFTER,
  PLACE_CODES,
  REMIND_EVERY,
  REQUESTED_CHECK_EVERY,
  RUN_ABANDONED_AFTER,
  TAMPERING_CODES,
} from './audit-finding-policy';
import type { AuditFinding, AuditVerifier, VerifyReport } from './audit-verifier';

/**
 * Runs the verifier and keeps what it found (platform-audit.md 8.1): one row per run, one per
 * finding, an alert when a finding is new or back, and one a day while one of severity s1 is open.
 * The result is a report for people: the log lines and the copy outside the database are what an
 * attacker with the database cannot take back. So a check whose result cannot be written still
 * runs and logs, and then fails its job.
 */
export class AuditCheckRunner {
  private readonly logger = new Logger('AuditCheckRunner');

  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly store: AuditCheckStore,
    private readonly recorder: AuditCheckRecorder,
    private readonly events: AuditFindingEvents,
    private readonly verifier: AuditVerifier,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
  ) {}

  /** The hourly check: full when no full one completed in the last 24 hours. */
  async scheduled(context: CallContext): Promise<void> {
    const { market } = context;
    const now = this.clock.now();
    let kind: AuditCheckKind = 'full';
    try {
      const last = await this.unit(context, () => this.store.lastCompleteFull(market, now), {
        readOnly: true,
      });
      if (last !== null && Temporal.Instant.compare(now, last.add(FULL_VERIFY_EVERY)) < 0) {
        kind = 'incremental';
      }
    } catch {
      // Not known: the thorough one.
    }
    await this.check(context, kind, null);
  }

  /** An admin's open request, if there is one: a full check, at most one an hour. */
  async requested(context: CallContext): Promise<void> {
    const { market } = context;
    const now = this.clock.now();
    const request = await this.unit(context, () => this.store.openRequest(market), {
      readOnly: true,
    });
    if (request === null) return;
    const { runId } = request;
    if (runId !== null) {
      // Its run is on its way, or ended without closing it: never a second run for one request.
      const running = await this.unit(
        context,
        () => this.store.isRunning(market, runId, now.subtract(RUN_ABANDONED_AFTER)),
        { readOnly: true },
      );
      if (!running) {
        await this.unit(context, () => this.store.closeRequest(market, request.id, now));
      }
      return;
    }
    // The API holds the same limit; whoever writes requests past it waits here.
    const tooSoon = await this.unit(
      context,
      () => this.store.requestedRunSince(market, now.subtract(REQUESTED_CHECK_EVERY), now),
      { readOnly: true },
    );
    if (!tooSoon) await this.check(context, 'full', request);
  }

  private async check(
    context: CallContext,
    kind: AuditCheckKind,
    request: OpenAuditCheckRequest | null,
  ): Promise<void> {
    const { market } = context;
    const run: NewAuditCheckRun = {
      id: this.ids.next<'AuditCheckRun'>(),
      kind,
      trigger: request === null ? 'schedule' : 'request',
      requestedBy: request === null ? null : request.requestedBy,
      startedAt: this.clock.now(),
    };
    let began: boolean;
    try {
      began = await this.unit(context, async () => {
        const abandonedBefore = run.startedAt.subtract(RUN_ABANDONED_AFTER);
        const inserted = await this.store.begin(market, run, abandonedBefore);
        if (inserted && request !== null) await this.store.attachRun(market, request.id, run.id);
        return inserted;
      });
    } catch (error) {
      // No row for the result: check and log all the same, then fail the job.
      await this.verifier.verify(context, kind);
      throw error;
    }
    if (!began) {
      this.logger.log({ msg: 'audit.check.busy', marketId: market.marketId, kind });
      return;
    }

    let report: VerifyReport | null = null;
    try {
      report = await this.verifier.verify(context, kind);
      await this.record(context, run, report);
    } catch (error) {
      await this.end(context, run, null, request).catch(() => undefined);
      throw error;
    }
    await this.end(context, run, report, request);
  }

  /** Every code of the report, each in its own unit with its event. */
  private async record(
    context: CallContext,
    run: NewAuditCheckRun,
    report: VerifyReport,
  ): Promise<void> {
    const byCode = new Map<AuditAlertCode, AuditFinding[]>();
    for (const finding of report.findings) {
      byCode.set(finding.code, [...(byCode.get(finding.code) ?? []), finding]);
    }
    for (const [code, findings] of byCode) {
      await this.recorder.see(context, code, findings, run.id);
    }
    // One alert for one outage: a check without the outside copy is incomplete for that reason.
    if (report.anchors === 'unreadable') {
      await this.recorder.see(context, 'audit.anchor.unreadable', [], run.id);
    } else if (!report.complete) {
      await this.recorder.see(context, 'audit.verify.incomplete', [], run.id);
    }
  }

  /** Closes the run, clears what it showed to be over and reminds of what is still open. */
  private async end(
    context: CallContext,
    run: NewAuditCheckRun,
    report: VerifyReport | null,
    request: OpenAuditCheckRequest | null,
  ): Promise<void> {
    const { market } = context;
    if (report === null) {
      await this.recorder.see(context, 'audit.verify.incomplete', [], run.id);
    }
    await this.unit(context, async () => {
      const at = this.clock.now();
      const closed = await this.store.finish(
        market,
        run.id,
        at,
        report === null
          ? { state: 'failed' }
          : {
              state: report.complete ? 'complete' : 'incomplete',
              fromSeq: report.fromSeq,
              pinnedHead: report.pinnedHead,
              sealsChecked: report.sealsChecked,
              findings: Object.values(report.findingTotals).reduce((sum, n) => sum + n, 0),
              anchors: report.anchors,
            },
      );
      // A run closed as abandoned meanwhile proves nothing.
      if (closed && report !== null) await this.clear(context, run, report, at);
      for (const code of TAMPERING_CODES) {
        const due = await this.store.dueForReminder(market, code, at.subtract(REMIND_EVERY));
        if (due === null) continue;
        const { event, severity } = AUDIT_FINDING_RULES[code];
        const eventId = await this.events.record(context, {
          code: event,
          severity,
          count: due.count,
        });
        await this.store.alerted(market, [due.newestId], eventId, at);
      }
      if (request !== null) await this.store.closeRequest(market, request.id, at);
    });
  }

  private async clear(
    context: CallContext,
    run: NewAuditCheckRun,
    report: VerifyReport,
    at: Temporal.Instant,
  ): Promise<void> {
    const { market } = context;
    const notSeenSince = run.startedAt.subtract(CLEAR_AFTER);
    const over: AuditAlertCode[] = [];
    if (report.complete) over.push('audit.verify.incomplete');
    if (report.anchors === 'read') over.push('audit.anchor.unreadable');
    if (over.length > 0) {
      await this.store.clear(market, { codes: over, notSeenSince: run.startedAt }, at);
    }
    // Only a complete walk of the whole chain shows that a place is in order again, and only for a
    // code whose findings were all listed.
    if (run.kind !== 'full' || !report.complete) return;
    const listed = new Map<AuditAlertCode, number>();
    for (const { code } of report.findings) listed.set(code, (listed.get(code) ?? 0) + 1);
    const codes = PLACE_CODES.filter(
      (code) =>
        (report.findingTotals[code] ?? 0) === (listed.get(code) ?? 0) &&
        !report.totalsAtLeast.includes(code) &&
        (code !== 'audit.anchor.mismatch' || report.anchors === 'read'),
    );
    await this.store.clear(market, { codes, notSeenSince, upTo: report.pinnedHead }, at);
  }

  private async unit<T>(
    context: CallContext,
    work: () => Promise<T>,
    options?: UnitOfWorkOptions,
  ): Promise<T> {
    const result: Result<T, never> = await this.unitOfWork.run(
      context.market,
      async () => ok(await work()),
      options,
    );
    if (!result.ok) throw new Error('AuditCheckRunner: a unit returned err');
    return result.value;
  }
}
