import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { OPEN_DISPUTE_BUCKETS } from '../domain/dispute';
import type {
  DisputeCaseWorkRepository,
  StoredDisputeNote,
} from '../application/ports/dispute-case-work.repository';
import type {
  ClosedCaseGroup,
  DisputeNoteKind,
  DisputeOwner,
  DisputeReminder,
} from '../domain/dispute-case-work';

const toDate = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);
const toInstant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());

interface NoteRow {
  readonly id: string;
  readonly disputeId: string;
  readonly kind: string;
  readonly sellerOrderId: string | null;
  readonly authorAccountId: string;
  readonly bodyCiphertext: string;
  readonly createdAt: Date;
}

const toNote = (row: NoteRow): StoredDisputeNote => ({
  id: row.id as Id<'DisputeNote'>,
  disputeId: row.disputeId as Id<'Dispute'>,
  // The CHECK keeps it to the known values.
  kind: row.kind as DisputeNoteKind,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'> | null,
  authorAccountId: row.authorAccountId as Id<'Account'>,
  bodySealed: row.bodyCiphertext,
  createdAt: toInstant(row.createdAt),
});

/** {@link DisputeCaseWorkRepository} on its three tables and `dispute_cases`, by `marketId`. */
export class PrismaDisputeCaseWorkRepository implements DisputeCaseWorkRepository {
  constructor(private readonly prisma: PrismaService) {}

  async ownerOf(market: MarketContext, disputeId: Id<'Dispute'>): Promise<DisputeOwner> {
    const row = await this.prisma.tx(market).commissionPayoutsDisputeOwner.findFirst({
      where: { marketId: market.marketId, disputeId },
      select: { ownerAccountId: true, version: true },
    });
    return {
      accountId: (row?.ownerAccountId ?? null) as Id<'Account'> | null,
      version: row?.version ?? 0,
    };
  }

  async ownersOf(market: MarketContext, disputeIds: readonly Id<'Dispute'>[]) {
    if (disputeIds.length === 0) return new Map<string, Id<'Account'>>();
    const rows = await this.prisma.tx(market).commissionPayoutsDisputeOwner.findMany({
      where: {
        marketId: market.marketId,
        disputeId: { in: [...disputeIds] },
        ownerAccountId: { not: null },
      },
      select: { disputeId: true, ownerAccountId: true },
    });
    return new Map(rows.map((row) => [row.disputeId, row.ownerAccountId as Id<'Account'>]));
  }

  async saveOwner(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
    owner: DisputeOwner,
    change: { readonly by: Id<'Account'>; readonly at: Temporal.Instant },
  ): Promise<void> {
    const next = {
      ownerAccountId: owner.accountId,
      version: owner.version,
      changedBy: change.by,
      changedAt: toDate(change.at),
    };
    if (owner.version === 1) {
      await this.prisma.tx(market).commissionPayoutsDisputeOwner.create({
        data: { marketId: market.marketId, tenantId: market.tenantId, disputeId, ...next },
      });
      return;
    }
    const saved = await this.prisma.tx(market).commissionPayoutsDisputeOwner.updateMany({
      where: { marketId: market.marketId, disputeId, version: owner.version - 1 },
      data: next,
    });
    // The caller compared the version under the case's lock, so this cannot miss.
    if (saved.count !== 1) throw new Error('commission-payouts: the dispute owner was not saved');
  }

  async insertNote(market: MarketContext, note: StoredDisputeNote): Promise<void> {
    await this.prisma.tx(market).commissionPayoutsDisputeNote.create({
      data: {
        id: note.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        disputeId: note.disputeId,
        kind: note.kind,
        sellerOrderId: note.sellerOrderId,
        authorAccountId: note.authorAccountId,
        bodyCiphertext: note.bodySealed,
        createdAt: toDate(note.createdAt),
      },
    });
  }

  async notesOf(market: MarketContext, disputeId: Id<'Dispute'>, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsDisputeNote.findMany({
      where: { marketId: market.marketId, disputeId, kind: 'note' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toNote);
  }

  async latestAnswers(market: MarketContext, disputeId: Id<'Dispute'>) {
    const rows = await this.prisma.tx(market).commissionPayoutsDisputeNote.findMany({
      where: { marketId: market.marketId, disputeId, kind: 'seller-answer' },
      orderBy: [{ sellerOrderId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['sellerOrderId'],
    });
    return rows.map(toNote);
  }

  async hasAnswer(
    market: MarketContext,
    disputeId: Id<'Dispute'>,
    sellerOrderId: Id<'SellerOrder'>,
  ) {
    const row = await this.prisma.tx(market).commissionPayoutsDisputeNote.findFirst({
      where: { marketId: market.marketId, disputeId, kind: 'seller-answer', sellerOrderId },
      select: { id: true },
    });
    return row !== null;
  }

  async insertReminder(market: MarketContext, reminder: DisputeReminder): Promise<void> {
    await this.prisma.tx(market).commissionPayoutsDisputeReminder.create({
      data: {
        id: reminder.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        disputeId: reminder.disputeId,
        sellerOrderId: reminder.sellerOrderId,
        remindedBy: reminder.remindedBy,
        remindedAt: toDate(reminder.remindedAt),
      },
    });
  }

  async lastReminders(market: MarketContext, disputeId: Id<'Dispute'>) {
    const groups = await this.prisma.tx(market).commissionPayoutsDisputeReminder.groupBy({
      by: ['sellerOrderId'],
      where: { marketId: market.marketId, disputeId },
      _max: { remindedAt: true },
    });
    return new Map(
      groups.flatMap((group): [string, Temporal.Instant][] =>
        group._max.remindedAt === null
          ? []
          : [[group.sellerOrderId, toInstant(group._max.remindedAt)]],
      ),
    );
  }

  async closedSince(market: MarketContext, from: Temporal.Instant | null) {
    const groups = await this.prisma.tx(market).commissionPayoutsDisputeCase.groupBy({
      by: ['outcome', 'inquiry', 'fundsReinstated', 'currency'],
      where: {
        marketId: market.marketId,
        closed: true,
        ...(from === null ? {} : { closedAt: { gte: toDate(from) } }),
      },
      _count: { _all: true },
      _sum: { amountMinor: true },
    });
    return groups.map((group): ClosedCaseGroup => ({
      outcome: group.outcome as ClosedCaseGroup['outcome'],
      inquiry: group.inquiry,
      fundsReinstated: group.fundsReinstated,
      amount: money(group._sum.amountMinor ?? 0n, group.currency),
      count: group._count._all,
    }));
  }

  async openTotals(market: MarketContext) {
    const groups = await this.prisma.tx(market).commissionPayoutsDisputeCase.groupBy({
      by: ['currency'],
      where: { marketId: market.marketId, bucket: { in: [...OPEN_DISPUTE_BUCKETS] } },
      _count: { _all: true },
      _sum: { amountMinor: true },
      orderBy: { currency: 'asc' },
    });
    return groups.map((group) => ({
      count: group._count._all,
      amount: money(group._sum.amountMinor ?? 0n, group.currency),
    }));
  }
}
