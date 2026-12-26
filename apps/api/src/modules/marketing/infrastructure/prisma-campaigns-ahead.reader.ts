import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  endsAhead,
  firstRows,
  mergeComingUp,
  startsAhead,
  type ComingUp,
  type ComingUpQuery,
} from '../../../platform/work-queue/coming-up';
import type { CampaignsAheadReader } from '../application/ports/campaigns-ahead.reader';
import type { CampaignAhead } from '../contracts/marketing-report.facade';
import type { CampaignEmailChannel, CampaignEmailStatus } from '../domain/campaign-email';
import type { CampaignStatus } from '../domain/campaign';
import { fromDate } from './instants';

const PLANNED: CampaignStatus = 'PLANNED';
const SCHEDULED: CampaignEmailStatus = 'SCHEDULED';

/**
 * {@link CampaignsAheadReader} on this module's own tables: starts by (market_id, starts_at), ends
 * by (market_id, status, ends_at), sends by (market_id, send_at). No text, recipient or budget is
 * read.
 */
export class PrismaCampaignsAheadReader implements CampaignsAheadReader {
  constructor(private readonly prisma: PrismaService) {}

  async campaignsAhead(
    market: MarketContext,
    query: Pick<ComingUpQuery, 'now' | 'until' | 'limit'>,
    channels: readonly CampaignEmailChannel[],
  ): Promise<ComingUp<CampaignAhead>> {
    const { marketId } = market;
    const { marketingCampaign: campaigns, marketingCampaignEmail: emails } = this.prisma.tx(market);
    const starting = { marketId, status: PLANNED, startsAt: startsAhead(query) };
    const ending = { marketId, status: PLANNED, endsAt: endsAhead(query) };
    const sending = {
      marketId,
      status: SCHEDULED,
      channel: { in: [...channels] },
      // Scheduled while the channel was in test: stopped before it goes out.
      countedMode: 'live',
      sendAt: startsAhead(query),
      campaign: { status: PLANNED },
    };
    const [starts, ends, sends] = await Promise.all([
      firstRows(
        query.limit,
        (take) =>
          campaigns.findMany({
            where: starting,
            select: { id: true, name: true, startsAt: true },
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
            take,
          }),
        () => campaigns.count({ where: starting }),
      ),
      firstRows(
        query.limit,
        (take) =>
          campaigns.findMany({
            where: ending,
            select: { id: true, name: true, endsAt: true },
            orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
            take,
          }),
        () => campaigns.count({ where: ending }),
      ),
      firstRows(
        query.limit,
        (take) =>
          emails.findMany({
            where: sending,
            select: {
              channel: true,
              sendAt: true,
              campaign: { select: { id: true, name: true } },
            },
            orderBy: [{ sendAt: 'asc' }, { id: 'asc' }],
            take,
          }),
        () => emails.count({ where: sending }),
      ),
    ]);
    const of = (
      kind: CampaignAhead['kind'],
      campaign: { readonly id: string; readonly name: string },
      at: Date,
    ): CampaignAhead => ({
      kind,
      ends: kind === 'campaign-ends',
      at: fromDate(at),
      campaignId: campaign.id as Id<'Campaign'>,
      name: campaign.name,
    });
    return mergeComingUp(
      [
        {
          items: starts.rows.map((row) => of('campaign-starts', row, row.startsAt)),
          total: starts.total,
        },
        { items: ends.rows.map((row) => of('campaign-ends', row, row.endsAt)), total: ends.total },
        {
          items: sends.rows.flatMap((row) =>
            row.sendAt === null
              ? []
              : [
                  of(
                    row.channel === 'push' ? 'campaign-push' : 'campaign-email',
                    row.campaign,
                    row.sendAt,
                  ),
                ],
          ),
          total: sends.total,
        },
      ],
      query.limit,
    );
  }
}
