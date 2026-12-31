import { Logger } from '@nestjs/common';
import type { CallContext, Clock, Id, Temporal } from '@mondapac/shared-kernel';
import { AuditWriteRefusedError, type AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SellerCultureApprovalTakenBackAudit } from '../../domain/audit';
import { demoteMembership, type SellerCultureState } from '../../domain/seller-culture';
import type { CultureDirectory } from '../ports/culture-directory';
import type { SellerCultureRepository } from '../ports/seller-culture.repository';
import { announce } from './seller-culture-views';

/** An approval just written, and the required certification type it was approved against. */
export interface FreshApproval {
  readonly state: SellerCultureState;
  /** The type the certificate check covered; null when none was required at the time. */
  readonly verifiedType: string | null;
}

export interface CultureGuardDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerCultures: SellerCultureRepository;
  readonly cultureDirectory: CultureDirectory;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/** Why a unit failed, for the log: a name and a code, never a message. */
export const failureOf = (error: unknown): { error: string; reason?: string } => ({
  error: error instanceof Error ? error.name : 'unknown',
  ...(error instanceof AuditWriteRefusedError ? { reason: error.reason } : {}),
});

export interface GuardOutcome {
  /** The cultures whose approval was taken back, because the culture changed after the read. */
  readonly demoted: ReadonlySet<Id<'Culture'>>;
  /** True when the cultures could not be read again: every fresh approval was taken back. */
  readonly unreadable: boolean;
  /** True when taking a stale approval back failed twice: the approval may still stand (fail closed). */
  readonly demoteFailed: boolean;
}

const logger = new Logger('CultureGuard');

/**
 * Takes one approval back to requested, inside the caller's unit: the row under its version, its
 * event and its audit row. False when the row changed since it was read, and nothing is written.
 */
export async function takeApprovalBack(
  deps: Pick<CultureGuardDependencies, 'sellerCultures' | 'outbox' | 'audit'>,
  context: CallContext,
  approved: SellerCultureState,
  at: Temporal.Instant,
): Promise<boolean> {
  const next = demoteMembership(approved, at);
  const won = await deps.sellerCultures.transition(context.market, next, {
    version: approved.version,
    status: 'approved',
  });
  if (!won) return false;
  await announce(deps.outbox, context, next);
  await deps.audit.record(
    context,
    SellerCultureApprovalTakenBackAudit.entry(approved.sellerId, {
      before: { status: 'approved' },
      after: {
        cultureId: approved.cultureId,
        status: 'requested',
        boundSubjectId: approved.sellerId,
      },
    }),
  );
  return true;
}

/**
 * The guard against a stale read (ADR-0048, security review M1). A membership is approved on a read
 * of the culture made before the write, and catalog is another schema, so the write unit cannot read
 * it again. The culture is therefore read again right after the commit, and an approval whose
 * culture is no longer Active, or whose required certification type is no longer the one the
 * approval was checked against, is taken back to requested at once (guarded on the version, with an
 * event). Catalog closes the other side: it refuses to change a required type while anyone is
 * approved, and reverts a change that raced with an approval. If the read fails, every fresh
 * approval is taken back (fail closed). A reviewer then decides again with the seller's certificate.
 */
export async function demoteStaleApprovals(
  deps: CultureGuardDependencies,
  context: CallContext,
  approvals: readonly FreshApproval[],
): Promise<GuardOutcome> {
  if (approvals.length === 0) return { demoted: new Set(), unreadable: false, demoteFailed: false };
  const { market } = context;
  const current = await deps.cultureDirectory.byIds(
    context,
    approvals.map((a) => a.state.cultureId),
  );
  const stale = approvals.filter((a) => {
    if (!current.ok) return true;
    const culture = current.value.get(a.state.cultureId);
    return (
      culture === undefined ||
      culture.status !== 'active' ||
      culture.requiredCertificationType !== a.verifiedType
    );
  });
  const demoted = new Set<Id<'Culture'>>();
  let demoteFailed = false;
  let cause: unknown;
  if (stale.length > 0) {
    // One retry: a failed demotion rolls back its whole unit, so the second try starts clean.
    const attempt = () =>
      deps.unitOfWork.run(market, async () => {
        const at = deps.clock.now();
        for (const { state } of stale) {
          if (await takeApprovalBack(deps, context, state, at)) demoted.add(state.cultureId);
        }
        return { ok: true as const, value: undefined };
      });
    for (let tries = 1; tries <= 2; tries += 1) {
      demoted.clear();
      try {
        await attempt();
        demoteFailed = false;
        break;
      } catch (error) {
        demoteFailed = true;
        cause = error;
      }
    }
    if (demoteFailed) {
      logger.error({
        msg: 'sellers.culture-guard.demote-failed',
        ...failureOf(cause),
        approvals: stale.length,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
  }
  return { demoted, unreadable: !current.ok, demoteFailed };
}
