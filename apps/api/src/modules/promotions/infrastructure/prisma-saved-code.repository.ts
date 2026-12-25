import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  SavedCodeHold,
  SavedCodeRepository,
} from '../application/ports/saved-code.repository';
import type { SavedCode, SavedCodeRecord } from '../domain/saved-code';

const WITH_CODE = { generated: true } satisfies Prisma.PromotionsSavedCodeInclude;
type Row = Prisma.PromotionsSavedCodeGetPayload<{ include: typeof WITH_CODE }>;
interface Uses {
  readonly live: number;
  readonly confirmed: number;
}

/** The uses that hold and the paid ones of them, by the key of each group. */
function usesBy(
  groups: readonly { readonly key: string | null; readonly status: string; readonly n: number }[],
): ReadonlyMap<string, Uses> {
  const uses = new Map<string, Uses>();
  for (const { key, status, n } of groups) {
    if (key === null) continue;
    const { live, confirmed } = uses.get(key) ?? { live: 0, confirmed: 0 };
    uses.set(key, { live: live + n, confirmed: confirmed + (status === 'CONFIRMED' ? n : 0) });
  }
  return uses;
}

/** {@link SavedCodeRepository} on `promotions.promotion_saved_codes`, scoped by `marketId`. */
export class PrismaSavedCodeRepository implements SavedCodeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async save(market: MarketContext, saved: SavedCode): Promise<'saved' | 'taken'> {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    const { id, customerAccountId, promotionId, code, codeHash } = saved;
    let exclusive = false;
    if (codeHash !== null) {
      // As claimCode does: an update that adds zero takes the row lock and changes nothing.
      const locked = await tx.promotionsBatchCode.updateMany({
        where: { marketId, codeHash },
        data: { uses: { increment: 0 } },
      });
      if (locked.count !== 1) return 'taken';
      const generated = await tx.promotionsBatchCode.findFirstOrThrow({
        where: { marketId, codeHash },
      });
      if (generated.uses >= generated.maxUses) return 'taken';
      exclusive = generated.maxUses === 1;
    }
    // ON CONFLICT DO NOTHING: the row is there already, or the code is another account's.
    const created = await tx.promotionsSavedCode.createMany({
      data: [
        {
          id,
          marketId,
          tenantId,
          customerAccountId,
          promotionId,
          code,
          codeHash,
          exclusive,
          savedAt: new Date(saved.savedAt.epochMilliseconds),
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 1) return 'saved';
    const own = await tx.promotionsSavedCode.count({
      where: { marketId, customerAccountId, code, codeHash },
    });
    return own === 1 ? 'saved' : 'taken';
  }

  async findOwn(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    { code, codeHash }: Pick<SavedCode, 'code' | 'codeHash'>,
  ): Promise<SavedCodeRecord | null> {
    const row = await this.prisma.tx(market).promotionsSavedCode.findFirst({
      where: { marketId: market.marketId, customerAccountId, code, codeHash },
      include: WITH_CODE,
    });
    return row === null ? null : (await this.#records(market, customerAccountId, [row]))[0]!;
  }

  async hashOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    id: Id<'SavedCode'>,
  ): Promise<string | null> {
    const row = await this.prisma.tx(market).promotionsSavedCode.findFirst({
      where: { marketId: market.marketId, customerAccountId, id },
    });
    return row?.codeHash ?? null;
  }

  async holdOf(
    market: MarketContext,
    codeHash: string,
    customerAccountId: Id<'Account'> | null,
  ): Promise<SavedCodeHold> {
    const rows = await this.prisma.tx(market).promotionsSavedCode.findMany({
      where: {
        marketId: market.marketId,
        codeHash,
        OR: [{ exclusive: true }, ...(customerAccountId === null ? [] : [{ customerAccountId }])],
      },
      take: 2,
    });
    if (rows.length === 0) return 'none';
    return rows.some((row) => row.customerAccountId === customerAccountId) ? 'own' : 'other';
  }

  async listOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly SavedCodeRecord[]> {
    // Through promotion_saved_codes_market_id_customer_account_id_id_idx.
    const rows = await this.prisma.tx(market).promotionsSavedCode.findMany({
      where: { marketId: market.marketId, customerAccountId },
      orderBy: { id: 'desc' },
      take: limit,
      include: WITH_CODE,
    });
    return this.#records(market, customerAccountId, rows);
  }

  async ownersOf(
    ...[market, promotionIds, after, limit]: Parameters<SavedCodeRepository['ownersOf']>
  ): Promise<readonly Id<'Account'>[]> {
    if (promotionIds.length === 0) return [];
    const rows = await this.prisma.tx(market).promotionsSavedCode.groupBy({
      by: ['customerAccountId'],
      where: {
        marketId: market.marketId,
        promotionId: { in: [...promotionIds] },
        ...(after === null ? {} : { customerAccountId: { gt: after } }),
      },
      orderBy: { customerAccountId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.customerAccountId as Id<'Account'>);
  }

  async forget(market: MarketContext, customerAccountId: Id<'Account'>): Promise<number> {
    const done = await this.prisma.tx(market).promotionsSavedCode.deleteMany({
      where: { marketId: market.marketId, customerAccountId, exclusive: false },
    });
    return done.count;
  }

  /** The rows with the customer's own uses: of a generated code by its hash, of a public one by its promotion. */
  async #records(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    rows: readonly Row[],
  ): Promise<SavedCodeRecord[]> {
    const tx = this.prisma.tx(market);
    const mine = {
      marketId: market.marketId,
      customerAccountId,
      status: { not: 'RELEASED' },
    } as const;
    const hashes = rows.flatMap((row) =>
      row.codeHash !== null && row.generated!.uses > 0 ? [row.codeHash] : [],
    );
    const byHash =
      hashes.length === 0
        ? []
        : await tx.promotionsCodeUse.groupBy({
            by: ['codeHash', 'status'],
            where: { ...mine, codeHash: { in: hashes } },
            _count: { _all: true },
          });
    const promotionIds = rows.flatMap((row) => (row.code === null ? [] : [row.promotionId]));
    const byPromotion =
      promotionIds.length === 0
        ? []
        : await tx.promotionsRedemption.groupBy({
            by: ['promotionId', 'status'],
            where: { ...mine, promotionId: { in: promotionIds } },
            _count: { _all: true },
          });
    const generated = usesBy(
      byHash.map((g) => ({ key: g.codeHash, status: g.status, n: g._count._all })),
    );
    const shared = usesBy(
      byPromotion.map((g) => ({ key: g.promotionId, status: g.status, n: g._count._all })),
    );
    return rows.map((row) => {
      const own = row.codeHash === null ? shared.get(row.promotionId) : generated.get(row.codeHash);
      return {
        id: row.id as Id<'SavedCode'>,
        customerAccountId: row.customerAccountId as Id<'Account'>,
        promotionId: row.promotionId as Id<'Promotion'>,
        code: row.code,
        codeHash: row.codeHash,
        savedAt: Temporal.Instant.fromEpochMilliseconds(row.savedAt.getTime()),
        limits:
          row.generated === null
            ? null
            : {
                maxUses: row.generated.maxUses,
                maxUsesPerAccount: row.generated.maxUsesPerAccount,
                uses: row.generated.uses,
              },
        ownUses: own?.live ?? 0,
        ownConfirmedUses: own?.confirmed ?? 0,
      };
    });
  }
}
