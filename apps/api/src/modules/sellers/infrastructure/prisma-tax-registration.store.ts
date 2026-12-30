import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { TAX_CHANGE_KINDS, type TaxChangeKind } from '../domain/tax-registration-change';
import type {
  ReplacedTaxPeriod,
  SealedTaxReason,
  TaxReadiness,
  TaxRegistrationChange,
  TaxRegistrationDraft,
  TaxRegistrationStore,
} from '../application/ports/tax-registration.store';
import { identifierIndexKeyOf } from '../domain/business-identifier';
import { buyingClosedReason, type BuyingGateFacts } from '../domain/buying-gate';
import {
  TAX_CHECK_RESULTS,
  TAX_SETTLERS,
  standingFor,
  standingStateOf,
  type TaxRegistrationStanding,
} from '../domain/tax-registration-standing';
import {
  TAX_REPORT_REFUSALS,
  TAX_REPORT_STATUSES,
  type TaxReport,
  type TaxReportClosing,
} from '../domain/tax-report';
import { fromLocalDate, toLocalDate } from './local-date';
import { taxPeriodOf } from './prisma-tax-profile.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** A stored code outside its list: a fault of the data, never a value to use. */
function oneOf<T extends string>(list: readonly T[], value: string, column: string): T {
  if (!(list as readonly string[]).includes(value)) {
    throw new Error(`sellers tax registration: an invalid ${column} is stored`);
  }
  return value as T;
}

type Bytes = Uint8Array<ArrayBuffer>;

/** How many sellers one step of the readiness count reads. */
const READINESS_BATCH = 500;

type StandingRow = Prisma.SellersTaxRegistrationStandingGetPayload<object>;

const standingOf = (row: StandingRow): TaxRegistrationStanding => {
  const { settledAt, settledBy, differsSince, deadlineAt, lastResult, lastCheckedAt } = row;
  return {
    periodId: row.periodId as Id<'TaxRegistrationPeriod'>,
    identifierIndex: identifierIndexKeyOf(row.identifierIndex),
    settled:
      settledAt === null || settledBy === null
        ? null
        : { at: toInstant(settledAt), by: oneOf(TAX_SETTLERS, settledBy, 'settled_by') },
    confirmedAgainst: row.confirmedAgainst,
    difference:
      differsSince === null || deadlineAt === null
        ? null
        : { since: toInstant(differsSince), deadline: toInstant(deadlineAt) },
    lastCheck:
      lastResult === null || lastCheckedAt === null
        ? null
        : {
            result: oneOf(TAX_CHECK_RESULTS, lastResult, 'last_result'),
            at: toInstant(lastCheckedAt),
          },
    version: row.version,
  };
};

/** A seller file with the business number of its approved revision. */
export interface ApprovedFileRow {
  readonly sellerId: string;
  readonly approvedRevision: { readonly identifierIndex: Bytes | null } | null;
}

/**
 * The period in force at `at` of each file and its standing for the number the seller has now; null
 * without a number, a new standing without a stored one. A seller without a period is absent. The
 * buying gate and the readiness count share it, so the count says what the gate does.
 */
export async function standingsInForce(
  tx: ReturnType<PrismaService['tx']>,
  market: MarketContext,
  files: readonly ApprovedFileRow[],
  at: Temporal.Instant,
): Promise<
  ReadonlyMap<
    Id<'Seller'>,
    { readonly registered: boolean; readonly standing: TaxRegistrationStanding | null }
  >
> {
  const { marketId } = market;
  const instant = toDate(at);
  const periods = await tx.sellersTaxRegistrationPeriod.findMany({
    where: {
      marketId,
      sellerId: { in: files.map((file) => file.sellerId) },
      validFrom: { lte: instant },
      replacedAt: null,
      OR: [{ validTo: null }, { validTo: { gt: instant } }],
    },
    select: { id: true, sellerId: true, registeredForIndirectTax: true },
  });
  const standings = await tx.sellersTaxRegistrationStanding.findMany({
    // The seller leads the key of the standings, so the read stays an index scan.
    where: {
      marketId,
      sellerId: { in: periods.map((period) => period.sellerId) },
      periodId: { in: periods.map((period) => period.id) },
    },
  });
  const indexOf = new Map(
    files.map((file) => [file.sellerId, file.approvedRevision?.identifierIndex ?? null]),
  );
  const rowOf = new Map(standings.map((row) => [row.periodId, row]));
  return new Map(
    periods.map((period) => {
      const periodId = period.id as Id<'TaxRegistrationPeriod'>;
      const index = indexOf.get(period.sellerId) ?? null;
      const row = rowOf.get(period.id);
      const stored = row === undefined ? null : standingOf(row);
      return [
        period.sellerId as Id<'Seller'>,
        {
          registered: period.registeredForIndirectTax,
          standing:
            index === null ? null : standingFor(stored, periodId, identifierIndexKeyOf(index)),
        },
      ] as const;
    }),
  );
}

/** {@link TaxRegistrationStore} on the tables of tax section PR 0.5; every read names the Market. */
export class PrismaTaxRegistrationStore implements TaxRegistrationStore {
  constructor(private readonly prisma: PrismaService) {}

  async standing(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    periodId: Id<'TaxRegistrationPeriod'>,
  ): Promise<TaxRegistrationStanding | null> {
    const row = await this.prisma.tx(market).sellersTaxRegistrationStanding.findFirst({
      where: { marketId: market.marketId, sellerId, periodId },
    });
    if (row === null) return null;
    return standingOf(row);
  }

  async readiness(
    market: MarketContext,
    now: Temporal.Instant,
    unregisteredMaySell: boolean,
  ): Promise<TaxReadiness> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const counts = { approved: 0, differs: 0, notChecked: 0 };
    const closedWhen = { warn: 0, close: 0 };
    const closes = (facts: BuyingGateFacts | null, differenceCloses: boolean) =>
      buyingClosedReason(facts, now, { unregisteredMaySell, differenceCloses }) !== null;
    let after: string | null = null;
    for (;;) {
      const files: ApprovedFileRow[] = await tx.sellersSellerFile.findMany({
        where: {
          marketId,
          approvedRevisionId: { not: null },
          ...(after === null ? {} : { sellerId: { gt: after } }),
        },
        orderBy: { sellerId: 'asc' },
        take: READINESS_BATCH,
        select: { sellerId: true, approvedRevision: { select: { identifierIndex: true } } },
      });
      const inForce = await standingsInForce(tx, market, files, now);
      for (const file of files) {
        counts.approved += 1;
        const facts = inForce.get(file.sellerId as Id<'Seller'>) ?? null;
        if (closes(facts, false)) closedWhen.warn += 1;
        if (closes(facts, true)) closedWhen.close += 1;
        const standing = facts?.standing ?? null;
        const state = standing === null ? 'not-checked' : standingStateOf(standing);
        if (state === 'differs') counts.differs += 1;
        else if (state === 'not-checked') counts.notChecked += 1;
      }
      if (files.length < READINESS_BATCH) return { ...counts, closedWhen };
      after = files[files.length - 1]!.sellerId;
    }
  }

  async saveStanding(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    standing: TaxRegistrationStanding,
  ): Promise<boolean> {
    const { marketId, tenantId } = market;
    const { periodId, settled, difference, lastCheck, version } = standing;
    const values = {
      identifierIndex: Uint8Array.from(standing.identifierIndex),
      settledAt: settled === null ? null : toDate(settled.at),
      settledBy: settled?.by ?? null,
      confirmedAgainst: standing.confirmedAgainst,
      differsSince: difference === null ? null : toDate(difference.since),
      deadlineAt: difference === null ? null : toDate(difference.deadline),
      lastResult: lastCheck?.result ?? null,
      lastCheckedAt: lastCheck === null ? null : toDate(lastCheck.at),
      version,
    };
    const table = this.prisma.tx(market).sellersTaxRegistrationStanding;
    const { count } =
      version === 1
        ? await table.createMany({
            data: [{ marketId, tenantId, sellerId, periodId, ...values }],
            skipDuplicates: true,
          })
        : await table.updateMany({
            where: { marketId, sellerId, periodId, version: version - 1 },
            data: values,
          });
    return count === 1;
  }

  async addDraft(market: MarketContext, draft: TaxRegistrationDraft): Promise<void> {
    await this.prisma.tx(market).sellersTaxRegistrationDraft.create({
      data: {
        id: draft.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: draft.sellerId,
        kind: draft.kind,
        targetPeriodId: draft.targetPeriodId,
        registered: draft.registered,
        effectiveFromLocal:
          draft.effectiveFromLocal === null ? null : fromLocalDate(draft.effectiveFromLocal),
        effectiveZone: draft.zone,
        profileVersion: draft.profileVersion,
        identifierIndex:
          draft.identifierIndex === null ? null : Uint8Array.from(draft.identifierIndex),
        standingVersion: draft.standingVersion,
        registerCheckedAt:
          draft.registerCheckedAt === null ? null : toDate(draft.registerCheckedAt),
        ordersAffected: draft.ordersAffected,
        reasonCiphertext: draft.reason,
        evidenceFileIds: [...draft.evidenceIds],
        accountId: draft.accountId,
        createdAt: toDate(draft.createdAt),
      },
      select: { id: true },
    });
  }

  async draft(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'TaxRegistrationChange'>,
    accountId: Id<'Account'>,
  ): Promise<TaxRegistrationDraft | null> {
    const row = await this.prisma.tx(market).sellersTaxRegistrationDraft.findFirst({
      where: { marketId: market.marketId, sellerId, id, accountId },
    });
    if (row === null) return null;
    return {
      id,
      sellerId,
      kind: oneOf<TaxChangeKind>(TAX_CHANGE_KINDS, row.kind, 'kind'),
      targetPeriodId: row.targetPeriodId as Id<'TaxRegistrationPeriod'> | null,
      registered: row.registered,
      effectiveFromLocal:
        row.effectiveFromLocal === null ? null : toLocalDate(row.effectiveFromLocal),
      zone: row.effectiveZone,
      profileVersion: row.profileVersion,
      identifierIndex:
        row.identifierIndex === null ? null : identifierIndexKeyOf(row.identifierIndex),
      standingVersion: row.standingVersion,
      registerCheckedAt: row.registerCheckedAt === null ? null : toInstant(row.registerCheckedAt),
      ordersAffected: row.ordersAffected,
      reason: row.reasonCiphertext as SealedTaxReason,
      evidenceIds: row.evidenceFileIds as Id<'TaxEvidenceFile'>[],
      accountId,
      createdAt: toInstant(row.createdAt),
    };
  }

  async deleteDraft(market: MarketContext, id: Id<'TaxRegistrationChange'>): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersTaxRegistrationDraft.deleteMany({
      where: { marketId: market.marketId, id },
    });
    return count === 1;
  }

  async purgeDrafts(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).sellersTaxRegistrationDraft.deleteMany({
      where: { marketId: market.marketId, createdAt: { lt: toDate(before) } },
    });
    return count;
  }

  async addChange(market: MarketContext, change: TaxRegistrationChange): Promise<void> {
    await this.prisma.tx(market).sellersTaxRegistrationChange.create({
      data: {
        id: change.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: change.sellerId,
        kind: change.kind,
        periodId: change.periodId,
        replacedPeriodId: change.replacedPeriodId,
        registered: change.registered,
        ordersAffected: change.ordersAffected,
        reasonCiphertext: change.reason,
        accountId: change.accountId,
        createdAt: toDate(change.createdAt),
      },
      select: { id: true },
    });
  }

  async changes(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly TaxRegistrationChange[]> {
    const rows = await this.prisma.tx(market).sellersTaxRegistrationChange.findMany({
      where: { marketId: market.marketId, sellerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'TaxRegistrationChange'>,
      sellerId,
      kind: oneOf<TaxChangeKind>(TAX_CHANGE_KINDS, row.kind, 'kind'),
      periodId: row.periodId as Id<'TaxRegistrationPeriod'>,
      replacedPeriodId: row.replacedPeriodId as Id<'TaxRegistrationPeriod'> | null,
      registered: row.registered,
      ordersAffected: row.ordersAffected,
      reason: row.reasonCiphertext as SealedTaxReason,
      accountId: row.accountId as Id<'Account'>,
      createdAt: toInstant(row.createdAt),
    }));
  }

  async replacedPeriods(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly ReplacedTaxPeriod[]> {
    const rows = await this.prisma.tx(market).sellersTaxRegistrationPeriod.findMany({
      where: { marketId: market.marketId, sellerId, replacedAt: { not: null } },
      orderBy: [{ replacedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      ...taxPeriodOf(row),
      replacedAt: toInstant(row.replacedAt!),
      replacedBy: row.replacedByPeriodId as Id<'TaxRegistrationPeriod'>,
    }));
  }

  async addReport(market: MarketContext, report: TaxReport): Promise<void> {
    await this.prisma.tx(market).sellersTaxReport.create({
      data: {
        id: report.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: report.sellerId,
        registered: report.registered,
        effectiveFromLocal:
          report.effectiveFromLocal === null ? null : fromLocalDate(report.effectiveFromLocal),
        effectiveZone: report.zone,
        accountId: report.accountId,
        createdAt: toDate(report.createdAt),
        status: report.status,
        refusal: report.refusal,
        closedAt: report.closedAt === null ? null : toDate(report.closedAt),
        version: report.version,
      },
      select: { id: true },
    });
  }

  latestReport(market: MarketContext, sellerId: Id<'Seller'>): Promise<TaxReport | null> {
    return this.newestReport(market, sellerId);
  }

  latestMatchedReport(market: MarketContext, sellerId: Id<'Seller'>): Promise<TaxReport | null> {
    return this.newestReport(market, sellerId, 'matched');
  }

  private async newestReport(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    status?: TaxReport['status'],
  ): Promise<TaxReport | null> {
    const row = await this.prisma.tx(market).sellersTaxReport.findFirst({
      where: { marketId: market.marketId, sellerId, ...(status === undefined ? {} : { status }) },
      // An open one first, whatever the clocks of two nodes say.
      orderBy: [
        { closedAt: { sort: 'desc', nulls: 'first' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
    });
    if (row === null) return null;
    return {
      id: row.id as Id<'TaxReport'>,
      sellerId,
      registered: row.registered,
      effectiveFromLocal:
        row.effectiveFromLocal === null ? null : toLocalDate(row.effectiveFromLocal),
      zone: row.effectiveZone,
      accountId: row.accountId as Id<'Account'>,
      createdAt: toInstant(row.createdAt),
      status: oneOf(TAX_REPORT_STATUSES, row.status, 'status'),
      refusal: row.refusal === null ? null : oneOf(TAX_REPORT_REFUSALS, row.refusal, 'refusal'),
      closedAt: row.closedAt === null ? null : toInstant(row.closedAt),
      version: row.version,
    };
  }

  reportsSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<number> {
    return this.prisma.tx(market).sellersTaxReport.count({
      where: { marketId: market.marketId, sellerId, createdAt: { gt: toDate(since) } },
    });
  }

  async closeReport(
    market: MarketContext,
    { id, sellerId, version }: Pick<TaxReport, 'id' | 'sellerId' | 'version'>,
    { status, refusal }: TaxReportClosing,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersTaxReport.updateMany({
      where: { marketId: market.marketId, sellerId, id, version, status: 'open' },
      data: { status, refusal, closedAt: toDate(at), version: version + 1 },
    });
    return count === 1;
  }
}
