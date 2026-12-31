import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import {
  MAX_FINDING_SPANS,
  MAX_WAITING_ROWS,
  type AuditCheckFilter,
  type AuditCheckFindingView,
  type AuditCheckReading,
  type AuditCheckRunDetail,
  type AuditCheckRunState,
  type AuditCheckRunView,
  type AuditChecks,
  type AuditOutsideCopyReading,
  type AuditSealingReading,
} from '../../audit/audit-checks';
import type {
  AuditAnchorState,
  AuditCheckKind,
  AuditCheckTrigger,
} from '../../audit/audit-check-store';
import type { AuditAlertCode } from '../../audit/audit-alerts';
import { chainEpochs, currentEpoch } from '../../audit/audit-chain-epochs';
import { compareKeys } from '../../audit/audit-chain-store';
import { AUDIT_FINDING_RULES, type AuditFindingSeverity } from '../../audit/audit-finding-policy';
import { above, IN_RANGE, PrismaAuditChainStore, ROW_ORDER } from './prisma-audit-chain-store';
import { auditTx } from './audit-transaction';

const dateOf = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);
const instantOf = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

const RUN_COLUMNS = {
  id: true,
  kind: true,
  trigger: true,
  requestedBy: true,
  startedAt: true,
  finishedAt: true,
  state: true,
  sealsChecked: true,
  findings: true,
  anchors: true,
} as const;

type RunRow = Prisma.AuditCheckRunGetPayload<{ select: typeof RUN_COLUMNS }>;

const runOf = (run: RunRow): AuditCheckRunView => ({
  id: run.id,
  // The CHECKs of the table keep these four to their lists.
  kind: run.kind as AuditCheckKind,
  trigger: run.trigger as AuditCheckTrigger,
  state: run.state as AuditCheckRunState,
  anchors: run.anchors as AuditAnchorState | null,
  requestedBy: run.requestedBy,
  startedAt: instantOf(run.startedAt),
  finishedAt: run.finishedAt === null ? null : instantOf(run.finishedAt),
  sealsChecked: run.sealsChecked,
  findings: run.findings,
});

/** A code this build does not know (an older or newer worker wrote it) counts as the worst. */
const severityOf = (code: string): AuditFindingSeverity =>
  Object.hasOwn(AUDIT_FINDING_RULES, code)
    ? AUDIT_FINDING_RULES[code as AuditAlertCode].severity
    : 's1';

const WORST_FIRST = ['s1', 's2', 's3'] as const;

/** The findings that were open at some moment from `from` to `to`. */
const openBetween = (from: Date, to: Date | null): Prisma.AuditCheckFindingWhereInput => ({
  lastSeenAt: { gte: from },
  ...(to === null ? {} : { firstSeenAt: { lte: to } }),
});

/** The {@link AuditChecks} on the open unit's audit models: reads, and the insert of a request. */
export class PrismaAuditChecks implements AuditChecks {
  private readonly chain = new PrismaAuditChainStore();

  async read(market: MarketContext, now: Temporal.Instant): Promise<AuditCheckReading> {
    const { marketId } = market;
    const until = { lte: dateOf(now) };
    const newest = async (where: {
      kind?: AuditCheckKind;
      state?: AuditCheckRunState | { not: AuditCheckRunState };
      pinnedHead?: { not: null };
      anchors?: AuditAnchorState;
    }): Promise<AuditCheckRunView | null> => {
      const run = await auditTx(market).auditCheckRun.findFirst({
        where: { marketId, startedAt: until, ...where },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        select: RUN_COLUMNS,
      });
      return run === null ? null : runOf(run);
    };
    const last = await newest({});
    const lastEnded =
      last?.state === 'running' ? await newest({ state: { not: 'running' } }) : last;
    const lastComplete = await newest({ state: 'complete' });
    const outsideCopy = await this.outsideCopy(market, now);
    // As the worker counts it (AuditCheckStore.lastCompleteFull).
    const lastCompleteFull = await newest({
      state: 'complete',
      kind: 'full',
      pinnedHead: { not: null },
      ...(outsideCopy.state === null || outsideCopy.state === 'not-set-up'
        ? {}
        : { anchors: 'read' }),
    });
    const columns = { requestedBy: true, requestedAt: true } as const;
    const open = await auditTx(market).auditCheckRequest.findFirst({
      where: { marketId, closedAt: null },
      select: columns,
    });
    const newestRequest = await auditTx(market).auditCheckRequest.findFirst({
      where: { marketId, requestedAt: until },
      orderBy: { requestedAt: 'desc' },
      select: columns,
    });
    const counts = await auditTx(market).auditCheckFinding.groupBy({
      by: ['code'],
      where: { marketId, state: 'open' },
      _count: { _all: true, lastRunId: true },
    });
    const openFindings = { s1: 0, s2: 0, s3: 0 };
    for (const { code, _count } of counts) openFindings[severityOf(code)] += _count._all;
    return {
      last,
      lastEnded,
      lastComplete,
      lastCompleteFull,
      openRequest:
        open === null
          ? null
          : { requestedBy: open.requestedBy, requestedAt: instantOf(open.requestedAt) },
      lastRequestAt: newestRequest === null ? null : instantOf(newestRequest.requestedAt),
      openFindings,
      foundByCheck: counts.some(({ _count }) => _count.lastRunId > 0),
      openCodes: counts.map(({ code }) => code),
      sealing: await this.sealing(market),
      outsideCopy,
    };
  }

  /**
   * The newest seal of the current epoch and the rows above it, read by the keys the sealer uses.
   * The epoch comes from the opened epochs, never from the seals: a planted seal names any epoch.
   */
  private async sealing(market: MarketContext): Promise<AuditSealingReading> {
    const { marketId } = market;
    const { number: epoch, start } = currentEpoch(
      chainEpochs(await this.chain.openedEpochs(market)),
    );
    const where = { marketId, epoch, sealedAt: IN_RANGE, auditOccurredAt: IN_RANGE };
    const head = await auditTx(market).auditLogSeal.findFirst({
      where,
      orderBy: { chainSeq: 'desc' },
      select: { sealedAt: true },
    });
    const greatest = await auditTx(market).auditLogSeal.findFirst({
      where,
      orderBy: [{ auditOccurredAt: 'desc' }, { auditLogId: 'desc' }],
      select: { auditOccurredAt: true, auditLogId: true },
    });
    const sealed =
      greatest === null
        ? null
        : { occurredAt: instantOf(greatest.auditOccurredAt), auditLogId: greatest.auditLogId };
    const watermark =
      start !== null && (sealed === null || compareKeys(sealed, start) < 0) ? start : sealed;
    const rows = await auditTx(market).auditLog.findMany({
      where: {
        marketId,
        AND: [{ occurredAt: IN_RANGE }, ...(watermark === null ? [] : above(watermark))],
      },
      orderBy: ROW_ORDER,
      take: MAX_WAITING_ROWS,
      select: { occurredAt: true },
    });
    const oldest = rows[0];
    return {
      lastSealedAt: head === null ? null : instantOf(head.sealedAt),
      waiting: rows.length,
      oldestWaitingAt: oldest === undefined ? null : instantOf(oldest.occurredAt),
    };
  }

  private async outsideCopy(
    market: MarketContext,
    now: Temporal.Instant,
  ): Promise<AuditOutsideCopyReading> {
    const newest = (anchors: Prisma.StringNullableFilter) =>
      auditTx(market).auditCheckRun.findFirst({
        where: { marketId: market.marketId, startedAt: { lte: dateOf(now) }, anchors },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        select: { anchors: true, startedAt: true },
      });
    const state = await newest({ not: null });
    const compared = await newest({ in: ['read', 'recent'] });
    return {
      state: (state?.anchors ?? null) as AuditAnchorState | null,
      lastComparedAt: compared === null ? null : instantOf(compared.startedAt),
    };
  }

  async list(
    market: MarketContext,
    filter: AuditCheckFilter,
    page: Parameters<AuditChecks['list']>[2],
  ): ReturnType<AuditChecks['list']> {
    const where = await this.whereOf(market, filter);
    if (where === null) return 'too-wide';
    const { sort, direction, offset, limit } = page;
    const empty = { sort: direction, nulls: 'last' as const };
    const first: Prisma.AuditCheckRunOrderByWithRelationInput =
      sort === 'started'
        ? { startedAt: direction }
        : sort === 'records'
          ? { sealsChecked: empty }
          : { findings: empty };
    const rows = await auditTx(market).auditCheckRun.findMany({
      where,
      orderBy: [
        first,
        ...(sort === 'started' ? [] : [{ startedAt: 'desc' as const }]),
        { id: direction },
      ],
      skip: offset,
      take: limit,
      select: RUN_COLUMNS,
    });
    const total = page.counted ? await auditTx(market).auditCheckRun.count({ where }) : null;
    return { rows: rows.map(runOf), total };
  }

  /** The filter as conditions; null when its findings lie in too many spans of time. */
  private async whereOf(
    market: MarketContext,
    filter: AuditCheckFilter,
  ): Promise<Prisma.AuditCheckRunWhereInput | null> {
    const { from, to, kind, trigger, copy, found, states, codes, about } = filter;
    const range = {
      ...(from === null ? {} : { gte: dateOf(from) }),
      ...(to === null ? {} : { lt: dateOf(to) }),
    };
    const dead = dateOf(filter.deadBefore);
    const inState = (state: AuditCheckRunState): Prisma.AuditCheckRunWhereInput[] =>
      state === 'running'
        ? [{ state, startedAt: { gte: dead } }]
        : state === 'abandoned'
          ? [{ state }, { state: 'running', startedAt: { lt: dead } }]
          : [{ state }];
    const parts: Prisma.AuditCheckRunWhereInput[] = [
      { startedAt: range },
      ...(kind === null ? [] : [{ kind }]),
      ...(trigger === null ? [] : [{ trigger }]),
      ...(copy === null ? [] : [{ anchors: copy }]),
      ...(found === null
        ? []
        : [found ? { findings: { gt: 0 } } : { OR: [{ findings: 0 }, { findings: null }] }]),
      ...(states === null ? [] : [{ OR: states.flatMap(inState) }]),
    ];
    if (codes !== null) {
      const during = await this.during(market, filter, { code: { in: [...codes] } });
      if (during === null) return null;
      parts.push({ OR: during });
    }
    if (about !== null) {
      const during = await this.during(
        market,
        filter,
        'id' in about ? { auditLogId: about.id } : { chainSeq: about.chainSeq },
      );
      if (during === null) return null;
      parts.push({ OR: 'id' in about ? [{ id: about.id }, ...during] : during });
    }
    return { marketId: market.marketId, AND: parts };
  }

  /**
   * The runs that went on while a finding was open. A finding is not tied to each run that saw it, so
   * the spans of the findings are read first, and spans that touch become one: a thousand records
   * found together are one span.
   */
  private async during(
    market: MarketContext,
    { from, to }: AuditCheckFilter,
    about: Prisma.AuditCheckFindingWhereInput,
  ): Promise<Prisma.AuditCheckRunWhereInput[] | null> {
    const spans: { from: Date; to: Date }[] = [];
    const seen = await auditTx(market).auditCheckFinding.groupBy({
      by: ['firstSeenAt', 'lastSeenAt'],
      where: {
        marketId: market.marketId,
        ...about,
        ...(from === null ? {} : { lastSeenAt: { gte: dateOf(from) } }),
        // A run that starts before `to` ends within the hour.
        ...(to === null ? {} : { firstSeenAt: { lt: dateOf(to.add({ hours: 1 })) } }),
      },
      orderBy: [{ firstSeenAt: 'asc' }, { lastSeenAt: 'asc' }],
      take: MAX_FINDING_SPANS + 1,
    });
    if (seen.length > MAX_FINDING_SPANS) return null;
    for (const { firstSeenAt, lastSeenAt } of seen) {
      const last = spans.at(-1);
      if (last === undefined || firstSeenAt > last.to) {
        spans.push({ from: firstSeenAt, to: lastSeenAt });
      } else if (lastSeenAt > last.to) {
        last.to = lastSeenAt;
      }
    }
    // An empty OR beside other conditions is no condition for Prisma, so "none" is said in full.
    if (spans.length === 0) return [{ id: { in: [] } }];
    return spans.map((span) => ({
      startedAt: { lte: span.to },
      OR: [{ finishedAt: { gte: span.from } }, { finishedAt: null }],
    }));
  }

  async byIds(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<readonly AuditCheckRunDetail[]> {
    const rows = await auditTx(market).auditCheckRun.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: { ...RUN_COLUMNS, fromSeq: true, pinnedHead: true },
    });
    return rows.map(({ fromSeq, pinnedHead, ...run }) => ({ ...runOf(run), fromSeq, pinnedHead }));
  }

  async findingsDuring(
    market: MarketContext,
    run: Pick<AuditCheckRunView, 'startedAt' | 'finishedAt'>,
    limit: number,
  ): ReturnType<AuditChecks['findingsDuring']> {
    const where = {
      marketId: market.marketId,
      ...openBetween(
        dateOf(run.startedAt),
        run.finishedAt === null ? null : dateOf(run.finishedAt),
      ),
    };
    const counts = await auditTx(market).auditCheckFinding.groupBy({
      by: ['code'],
      where,
      _count: { _all: true },
    });
    const findings: AuditCheckFindingView[] = [];
    for (const severity of WORST_FIRST) {
      const codes = counts.map(({ code }) => code).filter((code) => severityOf(code) === severity);
      if (codes.length === 0 || findings.length >= limit) continue;
      const rows = await auditTx(market).auditCheckFinding.findMany({
        where: { ...where, code: { in: codes } },
        orderBy: [{ firstSeenAt: 'desc' }, { id: 'desc' }],
        take: limit - findings.length,
        select: {
          id: true,
          code: true,
          chainSeq: true,
          auditLogId: true,
          state: true,
          firstSeenAt: true,
          lastSeenAt: true,
          firstRunId: true,
          alertEventId: true,
        },
      });
      findings.push(
        ...rows.map(({ state, firstSeenAt, lastSeenAt, ...row }) => ({
          ...row,
          severity,
          open: state === 'open',
          firstSeenAt: instantOf(firstSeenAt),
          lastSeenAt: instantOf(lastSeenAt),
        })),
      );
    }
    return { findings, total: counts.reduce((sum, { _count }) => sum + _count._all, 0) };
  }

  async request(
    market: MarketContext,
    request: Parameters<AuditChecks['request']>[1],
  ): Promise<boolean> {
    // ON CONFLICT DO NOTHING on the partial unique index: one open request per Market.
    const { count } = await auditTx(market).auditCheckRequest.createMany({
      data: [
        {
          id: request.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          requestedBy: request.requestedBy,
          requestedAt: dateOf(request.at),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }
}
