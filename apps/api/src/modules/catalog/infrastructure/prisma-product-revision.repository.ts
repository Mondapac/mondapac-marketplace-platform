import {
  isDangerousGoodsClass,
  isNetQuantityUnit,
  isStorageTemperature,
  Temporal,
} from '@mondapac/shared-kernel';
import type { ContentHash, Id, MarketContext, NetQuantity } from '@mondapac/shared-kernel';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ChangeRequestView,
  ProductRevisionRepository,
  ReviewDecision,
  RevisionClaimShape,
  RevisionHistoryEntry,
} from '../application/ports/product-revision.repository';
import type { SensitiveReason } from '../domain/product-revision-policy';
import type { RevisionContent } from '../domain/revision-content';
import { parseFieldProvenance } from '../domain/field-provenance';
import type { RevisionKind, StoredRevision } from '../domain/stored-revision';

const REVISION_NO_KEY = 'product_revisions_market_id_product_id_revision_no_key';
const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link ProductRevisionRepository} on `catalog.product_revisions` and its three child tables
 * (data design 3.7 to 3.10). Every statement goes through `PrismaService.tx(market)` with
 * `marketId` at the top level of `where`. The rows are insert-only (a trigger refuses any update
 * or delete), so nothing here updates.
 */
export class PrismaProductRevisionRepository implements ProductRevisionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async nextRevisionNo(market: MarketContext, productId: Id<'Product'>): Promise<number> {
    const top = await this.prisma.tx(market).catalogProductRevision.aggregate({
      where: { marketId: market.marketId, productId },
      _max: { revisionNo: true },
    });
    return (top._max.revisionNo ?? 0) + 1;
  }

  async add(market: MarketContext, revision: StoredRevision): Promise<void> {
    const tx = this.prisma.tx(market);
    const base = { marketId: market.marketId, tenantId: market.tenantId };
    try {
      await this.#insertRevision(tx, revision, base);
    } catch (error) {
      // Two submits read the same next number: the second loses and its caller retries (stale).
      if (this.prisma.violatedConstraint(error) === REVISION_NO_KEY) {
        throw new StaleAggregateError('product', revision.productId);
      }
      throw error;
    }
  }

  async #insertRevision(
    tx: ReturnType<PrismaService['tx']>,
    revision: StoredRevision,
    base: { readonly marketId: string; readonly tenantId: string },
  ): Promise<void> {
    const { content } = revision;
    await tx.catalogProductRevision.create({
      data: {
        id: revision.id,
        ...base,
        productId: revision.productId,
        revisionNo: revision.revisionNo,
        typeCode: revision.typeCode,
        revisionKind: revision.kind,
        baseRevisionId: revision.baseRevisionId,
        revertedFromRevisionId: revision.revertedFromRevisionId,
        familyRevisionId: content.schemaRef.familyRevisionId,
        definitionRevisionIds: [...content.schemaRef.definitionRevisionIds],
        taxCategoryCode: content.taxCategoryCode,
        taxReason: content.taxReason ?? null,
        ...taxDefaultRow(revision.taxDefault),
        storageTemperature: content.storageTemperature ?? null,
        dangerousGoods: content.dangerousGoods ?? null,
        attributeValues: content.attributeValues as object,
        // Built by the submit (catalog design 13.1 R6); absent or null leaves the column NULL.
        ...(revision.fieldProvenance ? { fieldProvenance: { ...revision.fieldProvenance } } : {}),
        sensitive: revision.sensitive,
        sensitiveReasons: [...revision.sensitiveReasons],
        contentSchemaVersion: content.contentSchemaVersion,
        contentHash: revision.contentHash,
        authorKind: revision.authorKind,
        authorAccountId: revision.authorAccountId,
        actingAdminAccountId: revision.actingAdminAccountId,
        submittedAt: toDate(revision.submittedAt),
      },
      select: { id: true },
    });
    await tx.catalogProductRevisionText.createMany({
      data: Object.entries(content.texts).map(([locale, text]) => ({
        ...base,
        revisionId: revision.id,
        locale,
        name: text.name,
        shortDescription: text.shortDescription,
        description: text.description,
      })),
    });
    await tx.catalogProductRevisionCategory.createMany({
      data: content.categoryIds.map((categoryId, index) => ({
        ...base,
        revisionId: revision.id,
        categoryId,
        position: index + 1,
        // The first category is the primary one until the editor of C5 chooses.
        isPrimary: index === 0,
      })),
    });
    if (content.topicIds.length > 0) {
      await tx.catalogProductRevisionTopic.createMany({
        data: content.topicIds.map((topicId, index) => ({
          ...base,
          revisionId: revision.id,
          topicId,
          position: index,
        })),
      });
    }
    // The images first: a variant's picks are checked against them by the database.
    if (content.imageIds.length > 0) {
      await tx.catalogProductRevisionImage.createMany({
        data: content.imageIds.map((imageId, index) => ({
          ...base,
          revisionId: revision.id,
          productId: revision.productId,
          imageId,
          position: index + 1,
        })),
      });
    }
    await tx.catalogProductRevisionVariant.createMany({
      data: content.variants.map((variant) => ({
        ...base,
        revisionId: revision.id,
        productId: revision.productId,
        variantId: variant.variantId,
        position: variant.position,
        optionKey: variant.optionKey,
        optionValues: variant.optionValues,
        labels: variant.labels,
        gtin: variant.gtin,
        shippingWeightGrams: variant.shippingWeightGrams,
        shippingLengthMm: variant.shippingLengthMm,
        shippingWidthMm: variant.shippingWidthMm,
        shippingHeightMm: variant.shippingHeightMm,
        // Written as decimal text, so the column stores exactly the amount typed.
        netQuantityAmount: variant.netQuantity == null ? null : String(variant.netQuantity.amount),
        netQuantityUnit: variant.netQuantity?.unit ?? null,
        imageIds: [...variant.imageIds],
      })),
    });
  }

  async claimShapes(
    market: MarketContext,
    refs: readonly {
      readonly productId: Id<'Product'>;
      readonly revisionId: Id<'ProductRevision'>;
    }[],
  ): Promise<readonly RevisionClaimShape[]> {
    if (refs.length === 0) return [];
    const wanted = new Map(refs.map((ref) => [ref.revisionId as string, ref.productId as string]));
    const rows = await this.prisma.tx(market).catalogProductRevision.findMany({
      where: { marketId: market.marketId, id: { in: [...wanted.keys()] } },
      select: {
        id: true,
        productId: true,
        categories: { select: { categoryId: true }, orderBy: { position: 'asc' } },
        variants: { select: { variantId: true }, orderBy: { position: 'asc' } },
      },
    });
    return rows
      .filter((row) => wanted.get(row.id) === row.productId)
      .map((row) => ({
        productId: row.productId as Id<'Product'>,
        revisionId: row.id as Id<'ProductRevision'>,
        categoryIds: row.categories.map((category) => category.categoryId),
        variantIds: row.variants.map((variant) => variant.variantId),
      }));
  }

  async find(
    market: MarketContext,
    productId: Id<'Product'>,
    revisionId: Id<'ProductRevision'>,
  ): Promise<StoredRevision | null> {
    const row = await this.prisma.tx(market).catalogProductRevision.findFirst({
      where: { marketId: market.marketId, productId, id: revisionId },
      include: {
        texts: { orderBy: { locale: 'asc' } },
        categories: { orderBy: { position: 'asc' } },
        topics: { orderBy: { position: 'asc' } },
        variants: { orderBy: { position: 'asc' } },
        images: { orderBy: { position: 'asc' } },
      },
    });
    if (row === null) return null;
    const content: RevisionContent = {
      texts: Object.fromEntries(
        row.texts.map((text) => [
          text.locale,
          {
            name: text.name,
            shortDescription: text.shortDescription,
            description: text.description,
          },
        ]),
      ),
      categoryIds: row.categories.map((category) => category.categoryId),
      topicIds: row.topics.map((topic) => topic.topicId),
      taxCategoryCode: row.taxCategoryCode,
      ...(row.taxReason === null ? {} : { taxReason: row.taxReason }),
      // CHECK-constrained to the kernel's lists; NULL on a revision stored before the fields.
      storageTemperature: isStorageTemperature(row.storageTemperature)
        ? row.storageTemperature
        : null,
      dangerousGoods: isDangerousGoodsClass(row.dangerousGoods) ? row.dangerousGoods : null,
      attributeValues: row.attributeValues as Record<string, unknown>,
      variants: row.variants.map((variant) => ({
        variantId: variant.variantId,
        position: variant.position,
        optionKey: variant.optionKey,
        optionValues: variant.optionValues as Record<string, string>,
        labels: variant.labels as Record<string, string>,
        gtin: variant.gtin,
        shippingWeightGrams: variant.shippingWeightGrams,
        shippingLengthMm: variant.shippingLengthMm,
        shippingWidthMm: variant.shippingWidthMm,
        shippingHeightMm: variant.shippingHeightMm,
        ...netQuantityOfRow(variant),
        imageIds: [...variant.imageIds],
      })),
      imageIds: row.images.map((image) => image.imageId),
      schemaRef: {
        familyRevisionId: row.familyRevisionId,
        definitionRevisionIds: row.definitionRevisionIds,
      },
      contentSchemaVersion: row.contentSchemaVersion,
    };
    const provenance = parseFieldProvenance(row.fieldProvenance);
    return {
      id: row.id as Id<'ProductRevision'>,
      productId: row.productId as Id<'Product'>,
      revisionNo: row.revisionNo,
      typeCode: row.typeCode,
      kind: row.revisionKind as RevisionKind,
      baseRevisionId: row.baseRevisionId as Id<'ProductRevision'> | null,
      revertedFromRevisionId: row.revertedFromRevisionId as Id<'ProductRevision'> | null,
      sensitive: row.sensitive,
      sensitiveReasons: row.sensitiveReasons as SensitiveReason[],
      contentHash: row.contentHash as ContentHash,
      authorKind: row.authorKind as 'seller' | 'admin',
      authorAccountId: row.authorAccountId as Id<'Account'>,
      actingAdminAccountId: row.actingAdminAccountId as Id<'Account'> | null,
      submittedAt: toInstant(row.submittedAt),
      // Absent when NULL, so a revision stored without provenance reads back as it was written.
      ...(provenance === null ? {} : { fieldProvenance: provenance }),
      ...(row.taxDefaultChoice === null
        ? {}
        : { taxDefault: { taxCategoryCode: row.taxDefaultCode } }),
      content,
    };
  }

  async recordDecision(market: MarketContext, decision: ReviewDecision): Promise<void> {
    const published = decision.outcome === 'published';
    await this.prisma.tx(market).catalogProductRevisionDecision.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        revisionId: decision.revisionId,
        outcome: decision.outcome,
        publishKind: published ? (decision.publishKind ?? 'reviewed') : null,
        reasonCode: decision.reasonCode,
        taxReason: decision.taxReason ?? null,
        requiredChecks: [...decision.requiredChecks],
        confirmedChecks: [...decision.confirmedChecks],
        decidedByKind: 'admin',
        decidedByAccountId: decision.decidedByAccountId,
        productVersion: decision.productVersion,
        decidedAt: toDate(decision.decidedAt),
      },
      select: { revisionId: true },
    });
  }

  async latestChangeRequest(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<ChangeRequestView | null> {
    const row = await this.prisma.tx(market).catalogProductRevision.findFirst({
      where: { marketId: market.marketId, productId },
      orderBy: { revisionNo: 'desc' },
      select: {
        id: true,
        revisionNo: true,
        decision: { select: { outcome: true, reasonCode: true, decidedAt: true } },
      },
    });
    if (row?.decision?.outcome !== 'changes-requested' || row.decision.reasonCode === null) {
      return null;
    }
    return {
      revisionId: row.id as Id<'ProductRevision'>,
      revisionNo: row.revisionNo,
      reasonCode: row.decision.reasonCode,
      decidedAt: toInstant(row.decision.decidedAt),
    };
  }

  async history(
    market: MarketContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly RevisionHistoryEntry[]> {
    // Served by the unique (market_id, product_id, revision_no).
    const rows = await this.prisma.tx(market).catalogProductRevision.findMany({
      where: { marketId: market.marketId, productId },
      orderBy: { revisionNo: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
      select: {
        id: true,
        revisionNo: true,
        revisionKind: true,
        authorKind: true,
        submittedAt: true,
        decision: {
          select: {
            outcome: true,
            publishKind: true,
            supersededCause: true,
            reasonCode: true,
            taxReason: true,
            decidedByKind: true,
            decidedAt: true,
          },
        },
      },
    });
    return rows.map((row) => ({
      revisionId: row.id as Id<'ProductRevision'>,
      revisionNo: row.revisionNo,
      kind: row.revisionKind as RevisionKind,
      authorKind: row.authorKind as 'seller' | 'admin',
      submittedAt: toInstant(row.submittedAt),
      decision:
        row.decision === null
          ? null
          : {
              outcome: row.decision.outcome as 'published' | 'changes-requested' | 'superseded',
              publishKind: row.decision.publishKind,
              supersededCause: row.decision.supersededCause,
              reasonCode: row.decision.reasonCode,
              taxReason: row.decision.taxReason,
              decidedByKind: row.decision.decidedByKind as 'admin' | 'seller' | 'system',
              decidedAt: toInstant(row.decision.decidedAt),
            },
    }));
  }
}

/** The recorded starting value of a revision; both columns NULL when it was not recorded. */
function taxDefaultRow(seen: StoredRevision['taxDefault']) {
  if (seen === undefined || seen === null) return {};
  const code = seen.taxCategoryCode;
  return {
    taxDefaultChoice: code === null ? 'seller-chooses' : 'tax-category',
    taxDefaultCode: code,
  };
}

/**
 * The net quantity of a stored variant row (core group phase 2), or nothing when the row has none:
 * a variant without one keeps the shape it had before the field. The CHECK keeps both columns set
 * or both NULL, the unit in the kernel's list and the amount in range.
 */
function netQuantityOfRow(row: {
  readonly netQuantityAmount: { toString(): string } | null;
  readonly netQuantityUnit: string | null;
}): { netQuantity?: NetQuantity } {
  if (row.netQuantityAmount === null || !isNetQuantityUnit(row.netQuantityUnit)) return {};
  return {
    netQuantity: { amount: Number(row.netQuantityAmount.toString()), unit: row.netQuantityUnit },
  };
}
