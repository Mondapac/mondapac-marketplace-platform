import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  GrantedConsent,
  InstantWindow,
  MarketingConsentChange,
  MarketingConsentRecord,
  MarketingConsentRepository,
} from '../application/ports/marketing-consent.repository';
import type {
  ConsentSource,
  ConsentWording,
  EmailKind,
  MarketingChannel,
} from '../domain/marketing-consent';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * The kinds and the words of a row. Both are recorded together or not at all (a CHECK): without
 * words there are no kinds recorded, which Prisma reads as an empty list.
 */
const agreedOf = (row: { readonly kinds: readonly string[]; readonly wording: string | null }) => ({
  kinds: row.wording === null ? null : (row.kinds as readonly EmailKind[]),
  wording: row.wording as ConsentWording | null,
});

const changesWhere = (
  market: MarketContext,
  accountId: Id<'Account'>,
  channels: readonly MarketingChannel[] | null,
) => ({
  marketId: market.marketId,
  accountId,
  ...(channels === null ? {} : { channel: { in: [...channels] } }),
});

/**
 * {@link MarketingConsentRepository} on `legal.marketing_consents` and its append-only history
 * `legal.marketing_consent_changes`, scoped by `marketId` and the account in every `where`.
 */
export class PrismaMarketingConsentRepository implements MarketingConsentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(
    market: MarketContext,
    accountId: Id<'Account'>,
    channel: MarketingChannel,
  ): Promise<MarketingConsentRecord | null> {
    const row = await this.prisma.tx(market).legalMarketingConsent.findFirst({
      where: { marketId: market.marketId, accountId, channel },
    });
    if (row === null) return null;
    return {
      id: row.id as Id<'MarketingConsent'>,
      accountId: row.accountId as Id<'Account'>,
      channel: row.channel as MarketingChannel,
      granted: row.granted,
      source: row.source as ConsentSource,
      ...agreedOf(row),
      changedAt: toInstant(row.changedAt),
      createdAt: toInstant(row.createdAt),
    };
  }

  async grantedPage(
    market: MarketContext,
    channel: MarketingChannel,
    after: Id<'Account'> | null,
    limit: number,
    changed?: InstantWindow,
  ): Promise<readonly GrantedConsent[]> {
    const rows = await this.prisma.tx(market).legalMarketingConsent.findMany({
      where: {
        marketId: market.marketId,
        channel,
        granted: true,
        ...(after === null ? {} : { accountId: { gt: after } }),
        // Through marketing_consents_granted_changed_at_idx.
        ...(changed === undefined
          ? {}
          : { changedAt: { gte: toDate(changed.from), lt: toDate(changed.to) } }),
      },
      select: { accountId: true, granted: true, source: true, kinds: true, wording: true },
      orderBy: { accountId: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      accountId: row.accountId as Id<'Account'>,
      granted: row.granted,
      source: row.source as ConsentSource,
      kinds: agreedOf(row).kinds,
    }));
  }

  async agreedBefore(
    market: MarketContext,
    channel: MarketingChannel,
    accountIds: readonly Id<'Account'>[],
    before: Temporal.Instant,
  ): Promise<ReadonlySet<Id<'Account'>>> {
    if (accountIds.length === 0) return new Set();
    const rows = await this.prisma.tx(market).legalMarketingConsentChange.groupBy({
      by: ['accountId'],
      where: {
        marketId: market.marketId,
        accountId: { in: [...accountIds] },
        channel,
        granted: true,
        occurredAt: { lt: toDate(before) },
      },
    });
    return new Set(rows.map((row) => row.accountId as Id<'Account'>));
  }

  async changesOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    channels: readonly MarketingChannel[] | null,
    direction: 'asc' | 'desc',
    window: { readonly offset: number; readonly limit: number },
  ): Promise<MarketingConsentChange[]> {
    const rows = await this.prisma.tx(market).legalMarketingConsentChange.findMany({
      where: changesWhere(market, accountId, channels),
      select: {
        id: true,
        accountId: true,
        channel: true,
        granted: true,
        source: true,
        kinds: true,
        wording: true,
        occurredAt: true,
      },
      orderBy: [{ occurredAt: direction }, { id: direction }],
      skip: window.offset,
      take: window.limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'MarketingConsentChange'>,
      accountId: row.accountId as Id<'Account'>,
      channel: row.channel as MarketingChannel,
      granted: row.granted,
      source: row.source as ConsentSource,
      ...agreedOf(row),
      occurredAt: toInstant(row.occurredAt),
    }));
  }

  countChangesOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    channels: readonly MarketingChannel[] | null,
  ): Promise<number> {
    return this.prisma.tx(market).legalMarketingConsentChange.count({
      where: changesWhere(market, accountId, channels),
    });
  }

  async record(
    market: MarketContext,
    current: MarketingConsentRecord,
    change: MarketingConsentChange,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const changed = await tx.legalMarketingConsent.updateMany({
      where: { marketId: market.marketId, accountId: current.accountId, channel: current.channel },
      data: {
        granted: current.granted,
        source: current.source,
        kinds: [...(current.kinds ?? [])],
        wording: current.wording,
        changedAt: toDate(current.changedAt),
      },
    });
    if (changed.count === 0) {
      await tx.legalMarketingConsent.create({
        data: {
          id: current.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: current.accountId,
          channel: current.channel,
          granted: current.granted,
          source: current.source,
          kinds: [...(current.kinds ?? [])],
          wording: current.wording,
          changedAt: toDate(current.changedAt),
          createdAt: toDate(current.createdAt),
        },
      });
    }
    await tx.legalMarketingConsentChange.create({
      data: {
        id: change.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: change.accountId,
        channel: change.channel,
        granted: change.granted,
        source: change.source,
        kinds: [...(change.kinds ?? [])],
        wording: change.wording,
        occurredAt: toDate(change.occurredAt),
      },
    });
  }
}
