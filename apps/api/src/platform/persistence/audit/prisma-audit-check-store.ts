import { Temporal } from '@mondapac/shared-kernel';
import type { IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import type { AuditAlertCode } from '../../audit/audit-alerts';
import {
  type AuditCheckOutcome,
  type AuditCheckStore,
  type AuditFindingClearance,
  type AuditFindingPlace,
  type NewAuditCheckRun,
  type OpenAuditCheckRequest,
} from '../../audit/audit-check-store';
import { ANY_POSITION_CODES } from '../../audit/audit-finding-policy';
import { auditTx } from './audit-transaction';

const dateOf = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);
const instantOf = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** A place as one text, to match what was read back with what was asked. */
function placeKey(place: {
  readonly epoch: number | null;
  readonly chainSeq: bigint | null;
  readonly auditLogId: string | null;
  readonly observed: Uint8Array | null;
}): string {
  const { epoch, chainSeq, auditLogId, observed } = place;
  const hash = observed === null ? '' : Buffer.from(observed).toString('hex');
  return `${epoch ?? ''}|${chainSeq ?? ''}|${auditLogId ?? ''}|${hash}`;
}

/**
 * The {@link AuditCheckStore} on the audit models of the open unit (`auditTx`), so every statement
 * passes the market guard. The worker's role may insert runs and findings and update the columns
 * used here; the API's role may do neither (docs/design/data/platform.md 11.16).
 */
export class PrismaAuditCheckStore implements AuditCheckStore {
  constructor(private readonly ids: IdGenerator) {}

  async begin(
    market: MarketContext,
    run: NewAuditCheckRun,
    abandonedAfter: Temporal.Duration,
  ): Promise<{ readonly began: boolean; readonly abandoned: number }> {
    const { marketId, tenantId } = market;
    const startedAt = dateOf(run.startedAt);
    const { count: abandoned } = await auditTx(market).auditCheckRun.updateMany({
      where: {
        marketId,
        state: 'running',
        OR: [
          { startedAt: { lt: dateOf(run.startedAt.subtract(abandonedAfter)) } },
          { startedAt: { gt: dateOf(run.startedAt.add(abandonedAfter)) } },
        ],
      },
      data: { state: 'abandoned', finishedAt: startedAt },
    });
    // ON CONFLICT DO NOTHING on the partial unique index: another process is checking.
    const { count } = await auditTx(market).auditCheckRun.createMany({
      data: [
        {
          id: run.id,
          marketId,
          tenantId,
          kind: run.kind,
          trigger: run.trigger,
          requestedBy: run.requestedBy,
          startedAt,
          state: 'running',
        },
      ],
      skipDuplicates: true,
    });
    return { began: count === 1, abandoned };
  }

  async finish(
    market: MarketContext,
    runId: string,
    at: Temporal.Instant,
    outcome: AuditCheckOutcome,
  ): Promise<boolean> {
    const { count } = await auditTx(market).auditCheckRun.updateMany({
      where: { marketId: market.marketId, id: runId, state: 'running' },
      data: { ...outcome, finishedAt: dateOf(at) },
    });
    return count === 1;
  }

  async lastCompleteFull(
    market: MarketContext,
    now: Temporal.Instant,
    outsideCopy: boolean,
  ): Promise<Temporal.Instant | null> {
    const run = await auditTx(market).auditCheckRun.findFirst({
      where: {
        marketId: market.marketId,
        kind: 'full',
        state: 'complete',
        pinnedHead: { not: null },
        startedAt: { lte: dateOf(now) },
        ...(outsideCopy ? { anchors: 'read' } : {}),
      },
      orderBy: { startedAt: 'desc' },
      select: { startedAt: true },
    });
    return run === null ? null : instantOf(run.startedAt);
  }

  async newestState(market: MarketContext, now: Temporal.Instant): Promise<string | null> {
    const run = await auditTx(market).auditCheckRun.findFirst({
      where: { marketId: market.marketId, startedAt: { lte: dateOf(now) } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      select: { state: true },
    });
    return run?.state ?? null;
  }

  async see(
    market: MarketContext,
    code: AuditAlertCode,
    places: readonly AuditFindingPlace[],
    at: Temporal.Instant,
    runId: string | null,
  ): Promise<readonly string[]> {
    const { marketId, tenantId } = market;
    const seenAt = dateOf(at);
    // Sorted, so two processes that insert the same places never wait for each other in a circle.
    const wanted = [...new Map(places.map((place) => [placeKey(place), place])).entries()].sort(
      ([a], [b]) => (a < b ? -1 : 1),
    );
    if (wanted.length === 0) return [];
    const mine = new Set<string>();
    await auditTx(market).auditCheckFinding.createMany({
      data: wanted.map(([, place]) => {
        const id = this.ids.next<'AuditCheckFinding'>();
        mine.add(id);
        return {
          id,
          marketId,
          tenantId,
          code,
          epoch: place.epoch,
          chainSeq: place.chainSeq,
          auditLogId: place.auditLogId,
          observedHash: place.observed === null ? null : Uint8Array.from(place.observed),
          state: 'open',
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
          firstRunId: runId,
          lastRunId: runId,
        };
      }),
      skipDuplicates: true,
    });
    const keys = new Set(wanted.map(([key]) => key));
    const chainSeqs = wanted.flatMap(([, { chainSeq }]) => (chainSeq === null ? [] : [chainSeq]));
    const rowIds = wanted.flatMap(([, { chainSeq, auditLogId }]) =>
      chainSeq === null && auditLogId !== null ? [auditLogId] : [],
    );
    const rows = await auditTx(market).auditCheckFinding.findMany({
      where: {
        marketId,
        code,
        OR: [
          { chainSeq: { in: chainSeqs } },
          { chainSeq: null, auditLogId: { in: rowIds } },
          { chainSeq: null, auditLogId: null },
        ],
      },
      select: {
        id: true,
        epoch: true,
        chainSeq: true,
        auditLogId: true,
        observedHash: true,
      },
    });
    const known = rows.filter((row) => keys.has(placeKey({ ...row, observed: row.observedHash })));
    const opened = known.filter((row) => mine.has(row.id)).map((row) => row.id);
    const before = known.filter((row) => !mine.has(row.id));
    // The sealer has no run: it leaves the last run that saw the finding.
    const seenBy = runId === null ? {} : { lastRunId: runId };
    const ids = before.map((row) => row.id);
    if (ids.length > 0) {
      await auditTx(market).auditCheckFinding.updateMany({
        // `lte`: a clock behind another process's never moves a time back.
        where: { marketId, id: { in: ids }, state: 'open', lastSeenAt: { lte: seenAt } },
        data: { lastSeenAt: seenAt, ...seenBy },
      });
      // Whatever is cleared now, also by another process since the read above, opens again. Each
      // statement answers its own rows, so only one process alerts about a finding.
      const reopen = async (
        lastSeenAt: { lte: Date } | { gt: Date },
        data: { lastSeenAt?: Date },
      ) => {
        const rows = await auditTx(market).auditCheckFinding.updateManyAndReturn({
          where: { marketId, id: { in: ids }, state: 'cleared', lastSeenAt },
          data: { state: 'open', clearedAt: null, ...data, ...seenBy },
          select: { id: true },
        });
        opened.push(...rows.map((row) => row.id));
      };
      await reopen({ lte: seenAt }, { lastSeenAt: seenAt });
      // Last seen by a clock ahead of this one: it opens all the same and keeps that time.
      await reopen({ gt: seenAt }, {});
    }
    return opened;
  }

  async alerted(
    market: MarketContext,
    findingIds: readonly string[],
    eventId: string,
    at: Temporal.Instant,
  ): Promise<void> {
    await auditTx(market).auditCheckFinding.updateMany({
      where: { marketId: market.marketId, id: { in: [...findingIds] } },
      data: { alertEventId: eventId, alertedAt: dateOf(at) },
    });
  }

  async clear(
    market: MarketContext,
    clearance: AuditFindingClearance,
    at: Temporal.Instant,
  ): Promise<number> {
    const { codes, notSeenSince, upTo } = clearance;
    const covered =
      upTo === undefined
        ? {}
        : {
            OR: [
              { chainSeq: null },
              { code: { in: [...ANY_POSITION_CODES] } },
              { epoch: { lt: upTo.epoch } },
              ...(upTo.chainSeq === null
                ? []
                : [{ epoch: upTo.epoch, chainSeq: { lte: upTo.chainSeq } }]),
            ],
          };
    const { count } = await auditTx(market).auditCheckFinding.updateMany({
      where: {
        marketId: market.marketId,
        code: { in: [...codes] },
        state: 'open',
        lastSeenAt: { lt: dateOf(notSeenSince) },
        ...covered,
      },
      data: { state: 'cleared', clearedAt: dateOf(at) },
    });
    return count;
  }

  async dueForReminder(
    market: MarketContext,
    code: AuditAlertCode,
    before: Temporal.Instant,
  ): Promise<{ readonly count: number; readonly newestId: string } | null> {
    const where = { marketId: market.marketId, code, state: 'open' };
    const newest = await auditTx(market).auditCheckFinding.findFirst({
      where,
      orderBy: [{ alertedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      select: { id: true, alertedAt: true },
    });
    if (newest === null) return null;
    if (newest.alertedAt !== null && newest.alertedAt.getTime() > before.epochMilliseconds) {
      return null;
    }
    return { count: await auditTx(market).auditCheckFinding.count({ where }), newestId: newest.id };
  }

  async openRequest(market: MarketContext): Promise<OpenAuditCheckRequest | null> {
    return auditTx(market).auditCheckRequest.findFirst({
      where: { marketId: market.marketId, closedAt: null },
      select: { id: true, requestedBy: true, runId: true },
    });
  }

  async isRunning(market: MarketContext, runId: string, since: Temporal.Instant): Promise<boolean> {
    const run = await auditTx(market).auditCheckRun.findFirst({
      where: {
        marketId: market.marketId,
        id: runId,
        state: 'running',
        startedAt: { gte: dateOf(since) },
      },
      select: { id: true },
    });
    return run !== null;
  }

  async requestedRunSince(
    market: MarketContext,
    since: Temporal.Instant,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const run = await auditTx(market).auditCheckRun.findFirst({
      where: {
        marketId: market.marketId,
        trigger: 'request',
        startedAt: { gt: dateOf(since), lte: dateOf(now) },
      },
      select: { id: true },
    });
    return run !== null;
  }

  async attachRun(market: MarketContext, requestId: string, runId: string): Promise<void> {
    await auditTx(market).auditCheckRequest.updateMany({
      where: { marketId: market.marketId, id: requestId, closedAt: null },
      data: { runId },
    });
  }

  async closeRequest(
    market: MarketContext,
    requestId: string,
    at: Temporal.Instant,
  ): Promise<void> {
    await auditTx(market).auditCheckRequest.updateMany({
      where: { marketId: market.marketId, id: requestId, closedAt: null },
      data: { closedAt: dateOf(at) },
    });
  }
}
