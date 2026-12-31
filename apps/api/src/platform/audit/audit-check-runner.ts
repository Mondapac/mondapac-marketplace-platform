import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork, UnitOfWorkOptions } from '../unit-of-work/unit-of-work';
import { AnchorStoreUnavailableError, type AnchorSink } from './anchor-sink';
import { logAuditAlert, type AuditAlertCode } from './audit-alerts';
import { FULL_VERIFY_EVERY } from './audit-chain-policy';
import type { AuditCheckRecorder } from './audit-check-recorder';
import type {
  AuditAnchorState,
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
  /**
   * Markets with a finding, or an error, in an earlier part of a full check: reading the outside
   * copy can take several runs of this process, so the last part alone says nothing about the rest.
   */
  private readonly foundOnTheWay = new Set<string>();

  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly store: AuditCheckStore,
    private readonly recorder: AuditCheckRecorder,
    private readonly events: AuditFindingEvents,
    private readonly verifier: AuditVerifier,
    private readonly anchors: AnchorSink,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
  ) {}

  /**
   * The hourly check: full when no full one completed in the last 24 hours, or when the check
   * before it did not complete, because only a full one shows that nothing was missed.
   */
  async scheduled(context: CallContext): Promise<void> {
    const { market } = context;
    const now = this.clock.now();
    let kind: AuditCheckKind = 'full';
    try {
      const { last, state } = await this.unit(
        context,
        async () => ({
          last: await this.store.lastCompleteFull(market, now, this.verifier.readsOutsideCopy),
          state: await this.store.newestState(market, now),
        }),
        { readOnly: true },
      );
      if (
        state === 'complete' &&
        last !== null &&
        Temporal.Instant.compare(now, last.add(FULL_VERIFY_EVERY)) < 0
      ) {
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
    let begin: { readonly began: boolean; readonly abandoned: number };
    try {
      begin = await this.unit(context, async () => {
        const answer = await this.store.begin(market, run, RUN_ABANDONED_AFTER);
        if (answer.began && request !== null) {
          await this.store.attachRun(market, request.id, run.id);
        }
        return answer;
      });
    } catch (error) {
      // No row for the result: the hourly check runs and logs all the same, then fails its job. A
      // request stays open and is looked at again in seconds, so it must not start a full check
      // each time.
      if (request === null) {
        const met: AuditFinding[] = [];
        try {
          await this.verifier.verify(context, kind, (finding) => met.push(finding));
        } finally {
          if (kind === 'full') this.foundOnTheWay.add(market.marketId);
          await this.record(context, null, met).catch(() => undefined);
        }
      }
      throw error;
    }
    if (begin.abandoned > 0) {
      // A process died in its check. Told before this one starts, which may die as well.
      await this.unfinished(context, null).catch((error: unknown) => {
        this.notRecorded(context, 'audit.verify.incomplete', error);
      });
    }
    if (!begin.began) {
      this.logger.log({ msg: 'audit.check.busy', marketId: market.marketId, kind });
      return;
    }

    const met: AuditFinding[] = [];
    let report: VerifyReport | null = null;
    let counts: boolean;
    try {
      report = await this.verifier.verify(context, kind, (finding) => met.push(finding));
      await this.record(context, run.id, report.findings);
      await this.recordConditions(context, run, report);
      counts = await this.tellOutside(context, run, report);
    } catch (error) {
      if (kind === 'full') this.foundOnTheWay.add(market.marketId);
      // What the check met before it stopped is kept and alerted like the rest.
      if (report === null) await this.record(context, run.id, met).catch(() => undefined);
      await this.end(context, run, null, request).catch(() => undefined);
      throw error;
    }
    await this.end(context, run, counts ? report : { ...report, complete: false }, request);
  }

  /**
   * After a full check that compared the chain with the whole outside copy and found nothing: says
   * so there ({@link AnchorSink.verified}), before the run counts. Answers whether a completed run
   * counts as the last full one; one that does not is made again an hour later.
   */
  private async tellOutside(
    context: CallContext,
    run: NewAuditCheckRun,
    report: VerifyReport,
  ): Promise<boolean> {
    const { marketId } = context.market;
    if (run.kind !== 'full') return true;
    if (!report.complete) {
      if (report.findings.length > 0) this.foundOnTheWay.add(marketId);
      return true;
    }
    const earlier = this.foundOnTheWay.delete(marketId);
    if (report.outsideCopy !== 'read') return true;
    // This run may have read only the rest of the copy.
    if (earlier) return false;
    const { epoch, pinnedHead: chainSeq } = report;
    // Rows that waited are over in minutes: checked again in an hour, or the copy hears nothing for a
    // day and its monitor rings for no reason.
    if (report.findings.length > 0)
      return report.findings.some(({ code }) => code !== 'audit.seal.lagging');
    if (chainSeq === null) return true;
    try {
      await this.anchors.verified({ marketId, epoch, chainSeq, at: this.clock.now() });
      return true;
    } catch (error) {
      const reason = error instanceof AnchorStoreUnavailableError ? error.reason : 'Unknown';
      logAuditAlert(
        this.logger,
        'audit.anchor.failed',
        { marketId, epoch },
        { anchor: 'verified', reason },
      );
      // Not the finding of the sealer's sends: that one is over as soon as the sealer can send.
      await this.unfinished(context, run.id);
      return false;
    }
  }

  /**
   * Every code, each in its own unit with its event, the worst first. A code the database refuses
   * never holds back the others; the first refusal is thrown at the end.
   */
  private async record(
    context: CallContext,
    runId: string | null,
    found: readonly AuditFinding[],
  ): Promise<void> {
    const byCode = new Map<AuditAlertCode, AuditFinding[]>();
    for (const finding of found) {
      byCode.set(finding.code, [...(byCode.get(finding.code) ?? []), finding]);
    }
    const worstFirst = [...byCode].sort(([a], [b]) =>
      AUDIT_FINDING_RULES[a].severity < AUDIT_FINDING_RULES[b].severity ? -1 : 1,
    );
    const refused: unknown[] = [];
    for (const [code, findings] of worstFirst) {
      try {
        await this.recorder.see(context, code, findings, runId);
      } catch (error) {
        refused.push(error);
        this.notRecorded(context, code, error);
      }
    }
    if (refused.length > 0) throw refused[0];
  }

  private async recordConditions(
    context: CallContext,
    run: NewAuditCheckRun,
    report: VerifyReport,
  ): Promise<void> {
    // One alert for one outage: a check without the outside copy is incomplete for that reason.
    if (report.anchorsMissing !== null) {
      await this.recorder.see(context, 'audit.anchor.unreadable', [], run.id);
    } else if (!report.complete) {
      await this.unfinished(context, run.id);
    }
  }

  private notRecorded(context: CallContext, code: AuditAlertCode, error: unknown): void {
    this.logger.error({
      msg: 'audit.finding.not-recorded',
      marketId: context.market.marketId,
      code,
      error: error instanceof Error ? error.name : 'unknown',
    });
  }

  /** A check that did not end, or not completely: one finding, however many of them. */
  private async unfinished(context: CallContext, runId: string | null): Promise<void> {
    await this.recorder.see(context, 'audit.verify.incomplete', [], runId);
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
      await this.unfinished(context, run.id);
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
              anchors: anchorStateOf(report),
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
    // Only a complete walk of the whole chain, against every anchor, shows that a check missed
    // nothing or that a place is in order again.
    if (run.kind !== 'full' || !report.complete) return;
    const over: AuditAlertCode[] = ['audit.verify.incomplete'];
    if (report.outsideCopy === 'read') over.push('audit.anchor.unreadable');
    // Only a check writes these two, and one runs at a time: whatever is there is from before.
    await this.store.clear(market, { codes: over, notSeenSince: at.add({ milliseconds: 1 }) }, at);
    // A place only for a code whose findings were all listed.
    const notSeenSince = run.startedAt.subtract(CLEAR_AFTER);
    const listed = new Map<AuditAlertCode, number>();
    for (const { code } of report.findings) listed.set(code, (listed.get(code) ?? 0) + 1);
    const codes = PLACE_CODES.filter(
      (code) =>
        (report.findingTotals[code] ?? 0) === (listed.get(code) ?? 0) &&
        !report.totalsAtLeast.includes(code) &&
        (code !== 'audit.anchor.mismatch' || report.outsideCopy === 'read'),
    );
    const upTo = { epoch: report.epoch, chainSeq: report.pinnedHead };
    await this.store.clear(market, { codes, notSeenSince, upTo }, at);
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

function anchorStateOf(report: VerifyReport): AuditAnchorState {
  if (report.outsideCopy === 'not-set-up') return 'not-set-up';
  if (report.anchorsMissing !== null) return 'unreadable';
  return report.mode === 'full' ? 'read' : 'recent';
}
