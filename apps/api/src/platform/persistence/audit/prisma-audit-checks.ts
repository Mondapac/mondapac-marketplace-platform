import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  AuditCheckReading,
  AuditCheckRunState,
  AuditCheckRunView,
  AuditChecks,
} from '../../audit/audit-checks';
import type {
  AuditAnchorState,
  AuditCheckKind,
  AuditCheckTrigger,
} from '../../audit/audit-check-store';
import type { AuditAlertCode } from '../../audit/audit-alerts';
import { AUDIT_FINDING_RULES } from '../../audit/audit-finding-policy';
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

/** The {@link AuditChecks} on the open unit's audit models: reads, and the insert of a request. */
export class PrismaAuditChecks implements AuditChecks {
  async read(market: MarketContext, now: Temporal.Instant): Promise<AuditCheckReading> {
    const { marketId } = market;
    const until = { lte: dateOf(now) };
    const newest = async (where: {
      kind?: AuditCheckKind;
      state?: AuditCheckRunState | { not: AuditCheckRunState };
    }): Promise<AuditCheckRunView | null> => {
      const run = await auditTx(market).auditCheckRun.findFirst({
        where: { marketId, startedAt: until, ...where },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        select: RUN_COLUMNS,
      });
      return run === null
        ? null
        : {
            ...run,
            // The CHECKs of the table keep these three to their lists.
            kind: run.kind as AuditCheckKind,
            trigger: run.trigger as AuditCheckTrigger,
            state: run.state as AuditCheckRunState,
            anchors: run.anchors as AuditAnchorState | null,
            startedAt: instantOf(run.startedAt),
            finishedAt: run.finishedAt === null ? null : instantOf(run.finishedAt),
          };
    };
    const last = await newest({});
    const lastEnded =
      last?.state === 'running' ? await newest({ state: { not: 'running' } }) : last;
    const lastComplete = await newest({ state: 'complete' });
    const lastCompleteFull = await newest({ state: 'complete', kind: 'full' });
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
      _count: { _all: true },
    });
    const openFindings = { s1: 0, s2: 0, s3: 0 };
    for (const { code, _count } of counts) {
      // A code this build does not know (an older or newer worker wrote it) counts as the worst.
      const rule = Object.hasOwn(AUDIT_FINDING_RULES, code)
        ? AUDIT_FINDING_RULES[code as AuditAlertCode]
        : null;
      openFindings[rule?.severity ?? 's1'] += _count._all;
    }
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
    };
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
