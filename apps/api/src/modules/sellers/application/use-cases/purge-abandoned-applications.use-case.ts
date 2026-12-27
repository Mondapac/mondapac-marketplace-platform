import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SellerFilePurgedAudit } from '../../domain/audit';
import { SellerFilePurged } from '../../domain/events';
import type {
  AbandonedApplication,
  AbandonedApplicationStore,
  ApplicationRetention,
  ApplicationRetentionPolicy,
  DraftWork,
  PurgedApplication,
  PurgeReason,
  SellerDraftWork,
  SellerStandingReader,
} from '../ports/abandoned-applications';
import type { TaxEvidenceVault } from '../ports/tax-evidence';

/** Applications one run purges at most (data design 10.1); the next run takes the rest. */
export const PURGE_APPLICATIONS_BATCH = 50;

/** Faults after which a run stops. They do not use up the batch: old broken files hide no others. */
export const PURGE_APPLICATIONS_MAX_FAILURES = 200;

/**
 * Below PostgreSQL's deadlock check (1 s): when the purge and a save of the seller wait for each other, the
 * purge gives way and the next run looks again.
 */
const PURGE_LOCK_TIMEOUT_MS = 500;

/** Files one read looks at; the other modules are asked about at most as many at once. */
export const PURGE_APPLICATIONS_PAGE = 100;

/** Reads one run makes at most, so that files that are kept never hide the ones behind them for long. */
export const PURGE_APPLICATIONS_MAX_PAGES = 100;

/** From here on an erasure that `identity` has not confirmed is worth a warning. */
export const ACCESS_ERASURE_LATE_HOURS = 24;

export interface PurgeAbandonedApplicationsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly abandoned: AbandonedApplicationStore;
  readonly retention: ApplicationRetentionPolicy;
  readonly standings: SellerStandingReader;
  readonly draftWork: SellerDraftWork;
  readonly objectStore: ObjectStore;
  readonly taxEvidenceVault: TaxEvidenceVault;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
}

export interface PurgedApplications {
  readonly unfinished: number;
  readonly rejected: number;
  /** Looked at and kept: approved, suspended, unknown, too young, worked on, or more than a draft. */
  readonly kept: number;
  readonly failed: number;
  /** Purged sellers whose access `identity` has not erased within a day. */
  readonly accessNotErased: number;
}

/**
 * `sellers.purge-abandoned-files` (sellers design 8.4; ADR-0071; seller sign-up PR 0.6b), system
 * actor, one Market per run: deletes the applications of sellers that were never approved once the
 * months of the law rule `seller-applications` (ADR-0076) have passed since the last work on them.
 * **Without a period, on hold, or in a Market that has not switched the purge on, nothing is purged.**
 * The period is read again before every single purge. An application with GST evidence stays while the
 * rule `tax-status-evidence` is on hold or cannot be read.
 *
 * It never touches a seller that is approved, suspended, waiting for a decision or being decided, one
 * `identity` does not know, or one with anything beyond a draft in `catalog`, `pricing` or `certification`. Work
 * on a draft, a certificate, an opening hour or a picture counts as work on the application, and so does a new application
 * after a rejection, a member that joined or an invitation. A module that cannot answer
 * ends the run: nothing is deleted on a guess. Each seller has a unit of its own, which claims the file
 * and checks again; a change of the application itself meanwhile wins. What another module records
 * between its answer and this unit is lost (docs/modules/sellers/notes.md). The other modules delete their part from
 * `sellers.seller-file-purged.v1`. Files are deleted after the unit; the daily sweep of store pictures
 * takes what a crash left, and a tax evidence object cannot be opened without its row.
 */
export class PurgeAbandonedApplications extends UseCase<void, PurgedApplications, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.purge-abandoned-applications',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgeAbandonedApplications');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeAbandonedApplicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<PurgedApplications, never>> {
    const retention = await this.deps.retention.retentionOf(context);
    const done = { unfinished: 0, rejected: 0, kept: 0, failed: 0 };
    if (retention !== null) await this.#purgeAll(context, retention, done);
    return ok({ ...done, accessNotErased: await this.#accessNotErased(context) });
  }

  async #purgeAll(
    context: CallContext,
    retention: ApplicationRetention,
    done: Record<PurgeReason | 'kept' | 'failed', number>,
  ): Promise<void> {
    const { market } = context;
    const now = this.deps.clock.now();
    const { evidenceHeld } = retention;
    const before = cutoffOf(now, Math.min(retention.unfinished, retention.rejected));
    let after: AbandonedApplication | null = null;
    for (let read = 0; read < PURGE_APPLICATIONS_MAX_PAGES; read += 1) {
      const place: AbandonedApplication | null = after;
      const page: Result<readonly AbandonedApplication[], never> = await this.deps.unitOfWork.run<
        readonly AbandonedApplication[],
        never
      >(
        market,
        async () =>
          ok(
            await this.deps.abandoned.page(
              market,
              { before, now, evidenceHeld },
              place,
              PURGE_APPLICATIONS_PAGE,
            ),
          ),
        { readOnly: true },
      );
      if (!page.ok || page.value.length === 0) return;
      for (const [application, reason] of await this.#due(context, page.value, retention, now)) {
        if (reason === null) {
          done.kept += 1;
          continue;
        }
        if (done.unfinished + done.rejected >= PURGE_APPLICATIONS_BATCH) return;
        if (done.failed >= PURGE_APPLICATIONS_MAX_FAILURES) return;
        // The page was read some purges ago: the period and the other modules are asked again.
        const kept = await this.deps.retention.retentionOf(context);
        if (kept === null) return;
        const [[, still] = [application, null]] = await this.#due(
          context,
          [application],
          kept,
          now,
        );
        if (still !== reason) {
          done.kept += 1;
          continue;
        }
        const outcome = await this.#purge(context, application, reason, kept, now);
        done[outcome === 'purged' ? reason : outcome] += 1;
      }
      if (page.value.length < PURGE_APPLICATIONS_PAGE) return;
      after = page.value.at(-1)!;
    }
  }

  /** Each application with the reason it is due for, or null: kept. */
  async #due(
    context: CallContext,
    applications: readonly AbandonedApplication[],
    retention: ApplicationRetention,
    now: Temporal.Instant,
  ): Promise<readonly (readonly [AbandonedApplication, PurgeReason | null])[]> {
    const standings = await this.deps.standings.standingsOf(
      context,
      applications.map((application) => application.sellerId),
    );
    const old = applications.map((application) => {
      const standing = standings.get(application.sellerId);
      const state = standing?.state;
      const reason: PurgeReason | null =
        state === 'rejected' ? 'rejected' : state === 'pending' ? 'unfinished' : null;
      if (reason === null) return { application, reason, cutoff: now };
      const cutoff = cutoffOf(now, retention[reason]);
      const before =
        Temporal.Instant.compare(application.lastWorkAt, cutoff) < 0 &&
        Temporal.Instant.compare(standing!.lastActivityAt, cutoff) < 0;
      return { application, reason: before ? reason : null, cutoff };
    });
    const asked = old.filter((entry) => entry.reason !== null);
    const drafts =
      asked.length === 0
        ? new Map<Id<'Seller'>, DraftWork>()
        : await this.deps.draftWork.workOf(
            context,
            asked.map((entry) => entry.application.sellerId),
          );
    return old.map(({ application, reason, cutoff }) => {
      const draft = drafts.get(application.sellerId);
      if (reason === null || draft === undefined) return [application, reason] as const;
      if (draft.beyondDraft) {
        this.#logger.warn({
          msg: 'sellers.purge-abandoned-applications.beyond-draft',
          sellerId: application.sellerId,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
        return [application, null] as const;
      }
      const worked =
        draft.lastWorkAt !== null && Temporal.Instant.compare(draft.lastWorkAt, cutoff) >= 0;
      return [application, worked ? null : reason] as const;
    });
  }

  async #purge(
    context: CallContext,
    application: AbandonedApplication,
    reason: PurgeReason,
    kept: ApplicationRetention,
    now: Temporal.Instant,
  ): Promise<'purged' | 'kept' | 'failed'> {
    const { market, correlationId } = context;
    const { sellerId } = application;
    const { deps } = this;
    const keptMonths = kept[reason];
    try {
      const unit = await deps.unitOfWork.run<PurgedApplication, 'changed'>(
        market,
        async () => {
          const purged = await deps.abandoned.purge(market, application, reason, {
            before: cutoffOf(now, keptMonths),
            now,
            evidenceHeld: kept.evidenceHeld,
          });
          // The refusal rolls the claim back: the seller finds the file as it was.
          if (purged === null) return { ok: false, error: 'changed' };
          await deps.audit.record(
            context,
            SellerFilePurgedAudit.entry(sellerId, {
              after: { reason, lastWorkAt: application.lastWorkAt, keptMonths },
            }),
          );
          await deps.outbox.append(context, [
            SellerFilePurged.record({
              aggregateId: sellerId,
              aggregateVersion: purged.version,
              occurredAt: now,
              payload: { sellerId },
            }),
          ]);
          return ok(purged);
        },
        { lockTimeoutMs: PURGE_LOCK_TIMEOUT_MS },
      );
      if (!unit.ok) return 'kept';
      this.#logger.log({
        msg: 'sellers.seller-file.purged',
        sellerId,
        reason,
        marketId: market.marketId,
        correlationId,
      });
      await Promise.all([
        ...unit.value.imageKeys.map((key) => deps.objectStore.delete(key).catch(() => undefined)),
        ...unit.value.evidenceKeys.map((key) =>
          deps.taxEvidenceVault.discard(key).catch(() => undefined),
        ),
      ]);
      return 'purged';
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.purge-abandoned-applications.seller-failed',
        error: error instanceof Error ? error.name : 'unknown',
        sellerId,
        marketId: market.marketId,
        correlationId,
      });
      return 'failed';
    }
  }

  async #accessNotErased(context: CallContext): Promise<number> {
    const { market } = context;
    const before = this.deps.clock.now().subtract({ hours: ACCESS_ERASURE_LATE_HOURS });
    const late = await this.deps.unitOfWork.run<number, never>(
      market,
      async () => ok(await this.deps.abandoned.countAccessNotErased(market, before)),
      { readOnly: true },
    );
    const count = late.ok ? late.value : 0;
    if (count > 0) {
      this.#logger.error({
        msg: 'sellers.purge-abandoned-applications.access-not-erased',
        count,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return count;
  }
}

/** The instant before which the last work must lie: calendar months on the UTC calendar. */
const cutoffOf = (now: Temporal.Instant, months: number): Temporal.Instant =>
  now.toZonedDateTimeISO('UTC').subtract({ months }).toInstant();
