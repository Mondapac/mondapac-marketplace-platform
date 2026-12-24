import type { Prisma } from '../../../generated/prisma/client';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DraftRecord,
  LivePlan,
  LiveVersion,
  NewPublishedVersion,
  PagePlan,
  PageVersion,
  PlanBuilderRepository,
  PlanDetail,
  PlanRecord,
  ProgramRecord,
} from '../application/ports/plan-builder.repository';
import type { ProgramAudience, ProgramStatus } from '../domain/programs';
import type { PlanOffer, VersionContent } from '../domain/version-content';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

const OFFERS = { offers: { orderBy: { position: 'asc' } } } as const;
/** The newest published version of each plan. */
const LIVE = {
  versions: {
    where: { state: 'published' },
    orderBy: { number: 'desc' },
    take: 1,
    include: OFFERS,
  },
} as const satisfies Prisma.MembershipsPlanInclude;

type PlanRow = Prisma.MembershipsPlanGetPayload<{ include: typeof LIVE }>;
type VersionRow = PlanRow['versions'][number];

const contentOf = (row: VersionRow): VersionContent =>
  ({
    presentation: row.presentation,
    audience: row.audience,
    entryConditions: row.entryConditions,
    stayConditions: row.stayConditions,
    benefits: row.benefits,
    lifeCycle: row.lifeCycle,
  }) as unknown as VersionContent;

const contentColumns = (content: VersionContent) => ({
  presentation: json(content.presentation),
  audience: json(content.audience),
  entryConditions: json(content.entryConditions),
  stayConditions: json(content.stayConditions),
  benefits: json(content.benefits),
  lifeCycle: json(content.lifeCycle),
});

const offersOf = (row: VersionRow): readonly PlanOffer[] =>
  row.offers.map((offer) => ({
    kind: offer.kind as PlanOffer['kind'],
    price:
      offer.priceMinor === null || offer.currency === null
        ? null
        : { amountMinor: Number(offer.priceMinor), currency: offer.currency },
    months: offer.months,
    trialDays: offer.trialDays,
    capacity: offer.capacity,
  }));

function liveVersionOf(version: VersionRow | undefined): LiveVersion | null {
  if (version === undefined || version.number === null || version.publishedAt === null) return null;
  const content = contentOf(version);
  return {
    id: version.id as Id<'MembershipPlanVersion'>,
    number: version.number,
    publishedAt: toInstant(version.publishedAt),
    content,
    benefits: content.benefits,
    offers: offersOf(version),
  };
}

function livePlansOf(rows: readonly PlanRow[]): LivePlan[] {
  return rows.flatMap((row) => {
    const version = liveVersionOf(row.versions[0]);
    if (version === null) return [];
    return [
      { id: row.id as Id<'MembershipPlan'>, key: row.key, isDefault: row.isDefault, version },
    ];
  });
}

const draftOf = (row: VersionRow): DraftRecord => ({
  id: row.id as Id<'MembershipPlanVersion'>,
  planId: row.planId as Id<'MembershipPlan'>,
  revision: row.revision,
  basedOnNumber: row.basedOnNumber,
  content: contentOf(row),
  offers: offersOf(row),
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedByAccountId as Id<'Account'> | null,
});

const detailOf = (row: PlanRow, draft: VersionRow | undefined): PlanDetail => ({
  id: row.id as Id<'MembershipPlan'>,
  programId: row.programId as Id<'MembershipProgram'>,
  key: row.key,
  rank: row.rank,
  isDefault: row.isDefault,
  retiredAt: row.retiredAt === null ? null : toInstant(row.retiredAt),
  version: row.version,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdByAccountId as Id<'Account'> | null,
  live: liveVersionOf(row.versions[0]),
  draft: draft === undefined ? null : draftOf(draft),
});

const programOf = (row: Prisma.MembershipsProgramGetPayload<object>): ProgramRecord => ({
  id: row.id as Id<'MembershipProgram'>,
  key: row.key,
  name: row.name,
  audience: row.audience as ProgramRecord['audience'],
  timeZone: row.timeZone,
  status: row.status as ProgramRecord['status'],
  version: row.version,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdByAccountId as Id<'Account'> | null,
});

/** {@link PlanBuilderRepository} on the `memberships` schema, scoped by `marketId` in every `where`. */
export class PrismaPlanBuilderRepository implements PlanBuilderRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: IdGenerator,
  ) {}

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

  async programsForPages(
    market: MarketContext,
    programId?: Id<'MembershipProgram'>,
  ): Promise<readonly ProgramRecord[]> {
    const rows = await this.prisma.tx(market).membershipsProgram.findMany({
      where: {
        marketId: market.marketId,
        status: { not: 'retired' },
        ...(programId === undefined ? {} : { id: programId }),
      },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id as Id<'MembershipProgram'>,
      key: row.key,
      name: row.name,
      audience: row.audience as ProgramAudience,
      timeZone: row.timeZone,
      status: row.status as ProgramStatus,
      version: row.version,
      createdAt: toInstant(row.createdAt),
      createdBy: row.createdByAccountId as Id<'Account'> | null,
    }));
  }

  async plansForPages(
    market: MarketContext,
    programIds: readonly Id<'MembershipProgram'>[],
    drafts: boolean,
  ): Promise<readonly PagePlan[]> {
    const plansWith = (state: 'published' | 'draft') =>
      this.prisma.tx(market).membershipsPlan.findMany({
        where: { marketId: market.marketId, programId: { in: [...programIds] }, retiredAt: null },
        orderBy: [{ programId: 'asc' }, { rank: 'asc' }],
        include: {
          // The newest published version, or the one draft (drafts have no number).
          versions: {
            where: { state },
            orderBy: { number: 'desc' },
            take: 1,
            include: { offers: { orderBy: { position: 'asc' } } },
          },
        },
      });
    const versionOf = (row: { versions: VersionRow[] } | undefined): PageVersion | null => {
      const version = row?.versions[0];
      return version === undefined
        ? null
        : { content: contentOf(version), offers: offersOf(version) };
    };
    const live = await plansWith('published');
    const draft = new Map(
      drafts ? (await plansWith('draft')).map((row) => [row.id, row] as const) : [],
    );
    return live.map((row) => ({
      id: row.id as Id<'MembershipPlan'>,
      programId: row.programId as Id<'MembershipProgram'>,
      key: row.key,
      isDefault: row.isDefault,
      live: versionOf(row),
      draft: versionOf(draft.get(row.id)),
    }));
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
          ...contentColumns(version.content),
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

  async listPrograms(market: MarketContext, limit: number): Promise<readonly ProgramRecord[]> {
    const rows = await this.prisma.tx(market).membershipsProgram.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(programOf);
  }

  async program(market: MarketContext, id: Id<'MembershipProgram'>): Promise<ProgramRecord | null> {
    const row = await this.prisma
      .tx(market)
      .membershipsProgram.findFirst({ where: { marketId: market.marketId, id } });
    return row === null ? null : programOf(row);
  }

  plansOf(
    market: MarketContext,
    programIds: readonly Id<'MembershipProgram'>[],
  ): Promise<readonly PlanDetail[]> {
    return this.details(market, { programId: { in: [...programIds] } });
  }

  async plan(market: MarketContext, id: Id<'MembershipPlan'>): Promise<PlanDetail | null> {
    return (await this.details(market, { id }))[0] ?? null;
  }

  async publishedVersions(
    market: MarketContext,
    ids: readonly Id<'MembershipPlanVersion'>[],
  ): Promise<readonly LiveVersion[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).membershipsPlanVersion.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] }, state: 'published' },
      include: OFFERS,
    });
    return rows.flatMap((row) => liveVersionOf(row) ?? []);
  }

  private async details(
    market: MarketContext,
    where: Prisma.MembershipsPlanWhereInput,
  ): Promise<readonly PlanDetail[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.membershipsPlan.findMany({
      where: { ...where, marketId: market.marketId },
      orderBy: [{ rank: 'asc' }],
      include: LIVE,
    });
    const drafts = await tx.membershipsPlanVersion.findMany({
      where: {
        marketId: market.marketId,
        planId: { in: rows.map((row) => row.id) },
        state: 'draft',
      },
      include: OFFERS,
    });
    return rows.map((row) =>
      detailOf(
        row,
        drafts.find((draft) => draft.planId === row.id),
      ),
    );
  }

  async addDraft(market: MarketContext, draft: DraftRecord): Promise<boolean> {
    const at = toDate(draft.updatedAt);
    const inserted = await this.prisma.tx(market).membershipsPlanVersion.createMany({
      data: [
        {
          id: draft.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          planId: draft.planId,
          number: null,
          state: 'draft',
          revision: draft.revision,
          basedOnNumber: draft.basedOnNumber,
          ...contentColumns(draft.content),
          createdAt: at,
          createdByAccountId: draft.updatedBy,
          updatedAt: at,
          updatedByAccountId: draft.updatedBy,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count !== 1) return false;
    await this.addOffers(market, draft);
    return true;
  }

  async saveDraft(market: MarketContext, draft: DraftRecord, expected: number): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const updated = await tx.membershipsPlanVersion.updateMany({
      where: { marketId: market.marketId, id: draft.id, state: 'draft', revision: expected },
      data: {
        revision: draft.revision,
        ...contentColumns(draft.content),
        updatedAt: toDate(draft.updatedAt),
        updatedByAccountId: draft.updatedBy,
      },
    });
    if (updated.count !== 1) return false;
    await tx.membershipsPlanOffer.deleteMany({
      where: { marketId: market.marketId, planVersionId: draft.id },
    });
    await this.addOffers(market, draft);
    return true;
  }

  private async addOffers(market: MarketContext, draft: DraftRecord): Promise<void> {
    if (draft.offers.length === 0) return;
    await this.prisma.tx(market).membershipsPlanOffer.createMany({
      data: draft.offers.map((offer, index) => ({
        id: this.ids.next(),
        marketId: market.marketId,
        tenantId: market.tenantId,
        planVersionId: draft.id,
        position: index + 1,
        kind: offer.kind,
        priceMinor: offer.price === null ? null : BigInt(offer.price.amountMinor),
        currency: offer.price?.currency ?? null,
        months: offer.months,
        trialDays: offer.trialDays,
        capacity: offer.capacity,
      })),
    });
  }
}
