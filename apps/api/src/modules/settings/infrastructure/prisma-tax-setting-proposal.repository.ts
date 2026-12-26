import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  TaxSettingProposal,
  TaxSettingProposalRepository,
} from '../application/ports/tax-setting-proposal.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** {@link TaxSettingProposalRepository} on `settings.tax_setting_proposals`, scoped by `marketId`. */
export class PrismaTaxSettingProposalRepository implements TaxSettingProposalRepository {
  constructor(private readonly prisma: PrismaService) {}

  async open(market: MarketContext): Promise<readonly TaxSettingProposal[]> {
    // At most one per setting (partial unique index).
    const rows = await this.prisma.tx(market).settingsTaxSettingProposal.findMany({
      where: { marketId: market.marketId, state: 'open' },
      orderBy: { code: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id as Id<'TaxSettingProposal'>,
      code: row.code,
      value: row.value,
      seenVersion: row.seenVersion,
      reason: row.reason,
      proposedAt: Temporal.Instant.fromEpochMilliseconds(row.proposedAt.getTime()),
      proposedBy: row.proposedByAccountId as Id<'Account'>,
    }));
  }

  async add(market: MarketContext, proposal: TaxSettingProposal): Promise<void> {
    await this.prisma.tx(market).settingsTaxSettingProposal.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: proposal.id,
        code: proposal.code,
        value: proposal.value,
        seenVersion: proposal.seenVersion,
        reason: proposal.reason,
        proposedAt: toDate(proposal.proposedAt),
        proposedByAccountId: proposal.proposedBy,
        state: 'open',
      },
    });
  }

  async close(
    market: MarketContext,
    id: Id<'TaxSettingProposal'>,
    end: Parameters<TaxSettingProposalRepository['close']>[2],
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).settingsTaxSettingProposal.updateMany({
      where: { marketId: market.marketId, id, state: 'open' },
      data: { state: end.state, closedAt: toDate(end.at), closedByAccountId: end.by },
    });
    return count === 1;
  }
}
