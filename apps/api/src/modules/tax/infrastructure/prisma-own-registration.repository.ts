import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { TaxOwnRegistration } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  OwnRegistrationRecord,
  OwnRegistrationRepository,
  OwnRegistrationStamp,
} from '../application/ports/own-registrations';
import type { OwnRegistrationStatus } from '../domain/own-registration';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null) => (date === null ? null : toInstant(date));

// Only this module writes the rows, and CHECKs hold the closed lists.
const toRecord = (row: TaxOwnRegistration): OwnRegistrationRecord => ({
  id: row.id as Id<'TaxOwnRegistration'>,
  status: row.status as OwnRegistrationStatus,
  version: row.version,
  registered: row.registered,
  startsOn: Temporal.PlainDate.from(row.startsOn.toISOString().slice(0, 10)),
  startsAt: toInstant(row.startsAt),
  timeZone: row.timeZone,
  replacesId: row.replacesId as Id<'TaxOwnRegistration'> | null,
  ordersAffected: row.ordersAffected,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdBy as Id<'Account'>,
  recordedAt: maybeInstant(row.recordedAt),
  recordedBy: row.recordedBy as Id<'Account'> | null,
  recordReason: row.recordReason,
  endedAt: maybeInstant(row.endedAt),
  endedBy: row.endedBy as Id<'Account'> | null,
  withdrawReason: row.withdrawReason,
});

/** {@link OwnRegistrationRepository} on `tax.own_registrations`; every query names the Market. */
export class PrismaOwnRegistrationRepository implements OwnRegistrationRepository {
  constructor(private readonly prisma: PrismaService) {}

  #rows(market: MarketContext) {
    return this.prisma.tx(market).taxOwnRegistration;
  }

  async inForceAt(market: MarketContext, instant: Temporal.Instant) {
    const row = await this.#rows(market).findFirst({
      where: {
        marketId: market.marketId,
        status: 'recorded',
        startsAt: { lte: toDate(instant) },
      },
      orderBy: { startsAt: 'desc' },
    });
    return row === null ? null : toRecord(row);
  }

  async current(market: MarketContext) {
    const rows = await this.#rows(market).findMany({
      where: { marketId: market.marketId, status: { in: ['draft', 'recorded'] } },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(toRecord);
  }

  async ended(market: MarketContext, limit: number) {
    const rows = await this.#rows(market).findMany({
      where: { marketId: market.marketId, status: { in: ['replaced', 'withdrawn'] } },
      orderBy: [{ endedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async find(market: MarketContext, id: Id<'TaxOwnRegistration'>) {
    const row = await this.#rows(market).findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : toRecord(row);
  }

  async insertDraft(
    market: MarketContext,
    draft: Parameters<OwnRegistrationRepository['insertDraft']>[1],
  ) {
    await this.#rows(market).create({
      data: {
        id: draft.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        status: 'draft',
        version: 1,
        registered: draft.registered,
        startsOn: new Date(`${draft.startsOn.toString()}T00:00:00Z`),
        startsAt: toDate(draft.startsAt),
        timeZone: draft.timeZone,
        replacesId: draft.replacesId,
        ordersAffected: draft.ordersAffected,
        createdAt: toDate(draft.at),
        createdBy: draft.by,
      },
      select: { id: true },
    });
  }

  async removeDraft(market: MarketContext, id: Id<'TaxOwnRegistration'>) {
    const { count } = await this.#rows(market).deleteMany({
      where: { marketId: market.marketId, id, status: 'draft' },
    });
    if (count !== 1) throw new StaleAggregateError('TaxOwnRegistration', id);
  }

  record(
    market: MarketContext,
    { id, at, by, reason }: OwnRegistrationStamp & { readonly reason: string },
  ) {
    return this.#step(market, id, 'draft', {
      status: 'recorded',
      version: 2,
      recordedAt: toDate(at),
      recordedBy: by,
      recordReason: reason,
    });
  }

  end(
    market: MarketContext,
    { id, at, by, reason }: OwnRegistrationStamp & { readonly reason: string | null },
  ) {
    return this.#step(market, id, 'recorded', {
      status: reason === null ? 'replaced' : 'withdrawn',
      version: 3,
      endedAt: toDate(at),
      endedBy: by,
      withdrawReason: reason,
    });
  }

  async #step(
    market: MarketContext,
    id: Id<'TaxOwnRegistration'>,
    from: OwnRegistrationStatus,
    data: object,
  ): Promise<void> {
    const where = { marketId: market.marketId, id, status: from };
    const { count } = await this.#rows(market).updateMany({ where, data });
    if (count !== 1) throw new StaleAggregateError('TaxOwnRegistration', id);
  }
}
