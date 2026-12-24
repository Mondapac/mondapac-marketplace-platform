import type { Prisma } from '../../../generated/prisma/client';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  LivePlan,
  NewPublishedVersion,
  PlanBuilderRepository,
  PlanRecord,
  ProgramRecord,
} from '../application/ports/plan-builder.repository';
import type { VersionContent } from '../domain/version-content';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

/** The newest published version of each plan, and whether it has an offer. */
const LIVE = {
  versions: {
    where: { state: 'published' },
    orderBy: { number: 'desc' },
    take: 1,
    include: { offers: { select: { id: true }, take: 1 } },
  },
} as const satisfies Prisma.MembershipsPlanInclude;

type PlanRow = Prisma.MembershipsPlanGetPayload<{ include: typeof LIVE }>;

function livePlansOf(rows: readonly PlanRow[]): LivePlan[] {
  return rows.flatMap((row) => {
    const [version] = row.versions;
    if (version === undefined || version.number === null || version.publishedAt === null) return [];
    const content = {
      presentation: version.presentation,
      audience: version.audience,
      entryConditions: version.entryConditions,
      stayConditions: version.stayConditions,
      benefits: version.benefits,
      lifeCycle: version.lifeCycle,
    } as unknown as VersionContent;
    return [
      {
        id: row.id as Id<'MembershipPlan'>,
        key: row.key,
        isDefault: row.isDefault,
        version: {
          id: version.id as Id<'MembershipPlanVersion'>,
          number: version.number,
          publishedAt: toInstant(version.publishedAt),
          content,
          benefits: content.benefits,
          hasOffers: version.offers.length > 0,
        },
      },
    ];
  });
}

/** {@link PlanBuilderRepository} on the `memberships` schema, scoped by `marketId` in every `where`. */
export class PrismaPlanBuilderRepository implements PlanBuilderRepository {
  constructor(private readonly prisma: PrismaService) {}

  async livePlans(
    market: MarketContext,
    programKey: string,
    planKey: string | null,
  ): Promise<readonly LivePlan[]> {
    const rows = await this.prisma.tx(market).membershipsPlan.findMany({
      where: {
        marketId: market.marketId,
        program: { marketId: market.marketId, key: programKey },
        OR: [{ isDefault: true, retiredAt: null }, ...(planKey === null ? [] : [{ key: planKey }])],
      },
      include: LIVE,
    });
    return livePlansOf(rows);
  }

  async allLivePlans(market: MarketContext, programKey: string): Promise<readonly LivePlan[]> {
    const rows = await this.prisma.tx(market).membershipsPlan.findMany({
      where: {
        marketId: market.marketId,
        program: { marketId: market.marketId, key: programKey },
      },
      orderBy: { rank: 'asc' },
      include: LIVE,
    });
    return livePlansOf(rows);
  }

  async lockPlan(market: MarketContext, planId: Id<'MembershipPlan'>): Promise<boolean> {
    const updated = await this.prisma.tx(market).membershipsPlan.updateMany({
      where: { marketId: market.marketId, id: planId },
      data: { version: { increment: 1 } },
    });
    return updated.count === 1;
  }

  async addProgram(market: MarketContext, record: ProgramRecord): Promise<boolean> {
    const inserted = await this.prisma.tx(market).membershipsProgram.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          key: record.key,
          name: record.name,
          audience: record.audience,
          timeZone: record.timeZone,
          status: record.status,
          version: record.version,
          createdAt: toDate(record.createdAt),
          createdByAccountId: record.createdBy,
          updatedAt: toDate(record.createdAt),
          updatedByAccountId: record.createdBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async addPlan(market: MarketContext, record: PlanRecord): Promise<boolean> {
    const inserted = await this.prisma.tx(market).membershipsPlan.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          programId: record.programId,
          key: record.key,
          rank: record.rank,
          isDefault: record.isDefault,
          retiredAt: record.retiredAt === null ? null : toDate(record.retiredAt),
          version: record.version,
          createdAt: toDate(record.createdAt),
          createdByAccountId: record.createdBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async addPublishedVersion(market: MarketContext, version: NewPublishedVersion): Promise<boolean> {
    const at = toDate(version.publishedAt);
    const { content } = version;
    const inserted = await this.prisma.tx(market).membershipsPlanVersion.createMany({
      data: [
        {
          id: version.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          planId: version.planId,
          number: version.number,
          state: 'published',
          revision: 1,
          basedOnNumber: version.number === 1 ? null : version.number - 1,
          presentation: json(content.presentation),
          audience: json(content.audience),
          entryConditions: json(content.entryConditions),
          stayConditions: json(content.stayConditions),
          benefits: json(content.benefits),
          lifeCycle: json(content.lifeCycle),
          createdAt: at,
          createdByAccountId: version.publishedBy,
          updatedAt: at,
          updatedByAccountId: version.publishedBy,
          publishedAt: at,
          publishedByAccountId: version.publishedBy,
          reason: null,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }
}
