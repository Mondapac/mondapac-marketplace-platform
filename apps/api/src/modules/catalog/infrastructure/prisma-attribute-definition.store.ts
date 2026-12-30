import { boundsJson } from './attribute-bounds-json';
import { Temporal } from '@mondapac/shared-kernel';
import type { AttributeDataType, Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import {
  AttributeCodeTakenError,
  type AttributeDefinitionStore,
} from '../application/ports/attribute-definition.store';
import {
  AttributeDefinition,
  type AttributeBounds,
  type AttributeMergeOption,
  type AttributeDefinitionState,
  type AttributeDefinitionStatus,
  type LocalizedText,
} from '../domain/attribute-definition';
import type { CategoryAuthorKind } from '../domain/platform-category';

const toDate = (instant: { readonly epochMilliseconds: number }): Date =>
  new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const STATUSES: readonly string[] = ['draft', 'active', 'archived'];

/**
 * {@link AttributeDefinitionStore} on `catalog.attribute_definitions`, their insert-only revisions
 * and revision options (catalog data design 3.5; attributes A2). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`. The definition row is
 * written only in its granted columns (status, pointer, version), each time behind its version.
 */
export class PrismaAttributeDefinitionStore implements AttributeDefinitionStore {
  constructor(private readonly prisma: PrismaService) {}

  async findById(
    market: MarketContext,
    id: Id<'AttributeDefinition'>,
  ): Promise<AttributeDefinition | null> {
    const row = await this.prisma.tx(market).catalogAttributeDefinition.findFirst({
      where: { marketId: market.marketId, id },
      include: { publishedRevision: { include: { options: true } } },
    });
    const revision = row?.publishedRevision;
    if (row === null || revision === null || revision === undefined) return null;
    if (!STATUSES.includes(row.status)) return null;
    const state: AttributeDefinitionState = {
      id: row.id as Id<'AttributeDefinition'>,
      marketId: row.marketId as MarketId,
      code: row.code,
      dataType: row.dataType as AttributeDataType,
      localizable: row.localizable,
      status: row.status as AttributeDefinitionStatus,
      createdByKind: row.createdByKind as CategoryAuthorKind,
      revisionId: revision.id as Id<'AttributeDefinitionRevision'>,
      revisionNo: revision.revisionNo,
      material: revision.material,
      isVariantOption: revision.isVariantOption,
      bounds: revision.bounds as AttributeBounds,
      names: revision.names as LocalizedText,
      options: [...revision.options]
        .sort((a, b) => a.position - b.position || a.optionCode.localeCompare(b.optionCode))
        .map((option) => ({
          code: option.optionCode,
          labels: option.labels as LocalizedText,
          active: option.active,
          position: option.position,
          mergedInto: option.mergedInto,
        })),
      display: {
        helpText: revision.helpText as LocalizedText,
        showOnProductPage: revision.showOnProductPage,
        searchable: revision.searchable,
        canBeFilter: revision.canBeFilter,
        internalNote: revision.internalNote,
        position: revision.position,
      },
      version: row.version,
      createdAt: toInstant(row.createdAt),
      revisedAt: toInstant(revision.createdAt),
    };
    return AttributeDefinition.rehydrate(state);
  }

  async codeTaken(market: MarketContext, code: string): Promise<boolean> {
    const row = await this.prisma.tx(market).catalogAttributeDefinition.findFirst({
      where: { marketId: market.marketId, code },
      select: { id: true },
    });
    return row !== null;
  }

  async addDraft(
    market: MarketContext,
    definition: AttributeDefinition,
    authorAccountId: Id<'Account'>,
  ): Promise<void> {
    const state = definition.state;
    this.#sameMarket(market, state);
    if (state.status !== 'draft' || state.version !== 1 || state.revisionNo !== 1) {
      throw new Error('addDraft: only a new draft is added');
    }
    const tx = this.prisma.tx(market);
    try {
      await tx.catalogAttributeDefinition.create({
        data: {
          id: state.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          code: state.code,
          dataType: state.dataType,
          localizable: state.localizable,
          status: state.status,
          publishedRevisionId: null,
          createdByKind: 'admin',
          version: state.version,
          createdAt: toDate(state.createdAt),
        },
        select: { id: true },
      });
    } catch (error) {
      if (isCodeViolation(error)) throw new AttributeCodeTakenError();
      throw error;
    }
    await this.#insertRevision(market, state, authorAccountId, null);
    const { count } = await tx.catalogAttributeDefinition.updateMany({
      where: { marketId: market.marketId, id: state.id, version: state.version },
      data: { publishedRevisionId: state.revisionId },
    });
    if (count !== 1) throw new StaleAggregateError('attribute-definition', state.id);
  }

  async saveRevision(
    market: MarketContext,
    definition: AttributeDefinition,
    authorAccountId: Id<'Account'>,
    relaxationRequestId?: Id<'AttributeRelaxationRequest'>,
  ): Promise<void> {
    await this.#revise(market, definition, authorAccountId, relaxationRequestId ?? null);
  }

  async saveSystemRevision(market: MarketContext, definition: AttributeDefinition): Promise<void> {
    await this.#revise(market, definition, null, null);
  }

  async #revise(
    market: MarketContext,
    definition: AttributeDefinition,
    authorAccountId: Id<'Account'> | null,
    relaxationRequestId: Id<'AttributeRelaxationRequest'> | null,
  ): Promise<void> {
    const state = definition.state;
    this.#sameMarket(market, state);
    await this.#insertRevision(market, state, authorAccountId, relaxationRequestId);
    const { count } = await this.prisma.tx(market).catalogAttributeDefinition.updateMany({
      where: { marketId: market.marketId, id: state.id, version: state.version - 1 },
      data: { publishedRevisionId: state.revisionId, version: state.version },
    });
    if (count !== 1) throw new StaleAggregateError('attribute-definition', state.id);
  }

  async saveConversion(
    market: MarketContext,
    definition: AttributeDefinition,
    authorAccountId: Id<'Account'>,
  ): Promise<void> {
    await this.#convert(market, definition, authorAccountId);
  }

  async saveSystemConversion(
    market: MarketContext,
    definition: AttributeDefinition,
  ): Promise<void> {
    await this.#convert(market, definition, null);
  }

  async #convert(
    market: MarketContext,
    definition: AttributeDefinition,
    authorAccountId: Id<'Account'> | null,
  ): Promise<void> {
    const state = definition.state;
    this.#sameMarket(market, state);
    await this.#insertRevision(market, state, authorAccountId, null);
    const { count } = await this.prisma.tx(market).catalogAttributeDefinition.updateMany({
      where: { marketId: market.marketId, id: state.id, version: state.version - 1 },
      data: {
        publishedRevisionId: state.revisionId,
        version: state.version,
        dataType: state.dataType,
      },
    });
    if (count !== 1) throw new StaleAggregateError('attribute-definition', state.id);
  }

  async lockAtVersion(
    market: MarketContext,
    id: Id<'AttributeDefinition'>,
    version: number,
  ): Promise<boolean> {
    // An update that writes the version it read: the row lock lasts to the end of the unit, and
    // the count says whether the version was still the one named.
    const { count } = await this.prisma.tx(market).catalogAttributeDefinition.updateMany({
      where: { marketId: market.marketId, id, version },
      data: { version },
    });
    return count === 1;
  }

  async saveStatus(market: MarketContext, definition: AttributeDefinition): Promise<void> {
    const state = definition.state;
    this.#sameMarket(market, state);
    const { count } = await this.prisma.tx(market).catalogAttributeDefinition.updateMany({
      where: { marketId: market.marketId, id: state.id, version: state.version - 1 },
      data: { status: state.status, version: state.version },
    });
    if (count !== 1) throw new StaleAggregateError('attribute-definition', state.id);
  }

  async hasMergedSources(market: MarketContext, id: Id<'AttributeDefinition'>): Promise<boolean> {
    const count = await this.prisma.tx(market).catalogAttributeDefinition.count({
      where: { marketId: market.marketId, mergedIntoId: id },
    });
    return count > 0;
  }

  async saveMerge(
    market: MarketContext,
    source: AttributeDefinition,
    target: Id<'AttributeDefinition'>,
    options: readonly AttributeMergeOption[],
  ): Promise<void> {
    const state = source.state;
    this.#sameMarket(market, state);
    const tx = this.prisma.tx(market);
    const { count } = await tx.catalogAttributeDefinition.updateMany({
      where: { marketId: market.marketId, id: state.id, version: state.version - 1 },
      data: { status: state.status, version: state.version, mergedIntoId: target },
    });
    if (count !== 1) throw new StaleAggregateError('attribute-definition', state.id);
    if (options.length > 0) {
      await tx.catalogAttributeMergeOption.createMany({
        data: options.map((option) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          sourceId: state.id,
          sourceCode: option.sourceCode,
          targetCode: option.targetCode,
        })),
      });
    }
  }

  async #insertRevision(
    market: MarketContext,
    state: AttributeDefinitionState,
    /** Null for a revision the system writes (author kind `seed`). */
    authorAccountId: Id<'Account'> | null,
    relaxationRequestId: Id<'AttributeRelaxationRequest'> | null,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    // A racing save of the same revision number fails on the unique (definition, revision_no)
    // key before the version check: both read as a stale write.
    try {
      await tx.catalogAttributeDefinitionRevision.create({
        data: {
          id: state.revisionId,
          marketId: market.marketId,
          tenantId: market.tenantId,
          definitionId: state.id,
          revisionNo: state.revisionNo,
          material: state.material,
          isVariantOption: state.isVariantOption,
          bounds: boundsJson(state.bounds),
          names: { ...state.names },
          helpText: { ...state.display.helpText },
          showOnProductPage: state.display.showOnProductPage,
          searchable: state.display.searchable,
          canBeFilter: state.display.canBeFilter,
          internalNote: state.display.internalNote,
          position: state.display.position,
          authorKind: authorAccountId === null ? 'seed' : 'admin',
          authorAccountId,
          relaxationRequestId,
          createdAt: toDate(state.revisedAt),
        },
        select: { id: true },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new StaleAggregateError('attribute-definition', state.id);
      throw error;
    }
    if (state.options.length > 0) {
      await tx.catalogAttributeDefinitionRevisionOption.createMany({
        data: state.options.map((option) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          revisionId: state.revisionId,
          optionCode: option.code,
          labels: { ...option.labels },
          active: option.active,
          position: option.position,
          mergedInto: option.mergedInto ?? null,
        })),
      });
    }
  }

  #sameMarket(market: MarketContext, state: AttributeDefinitionState): void {
    if (state.marketId !== market.marketId) {
      throw new Error('PrismaAttributeDefinitionStore: the definition is of another Market');
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}

const CODE_KEY = 'attribute_definitions_market_id_code_key';

/**
 * A unique violation on the Market's code (the only key a new definition can meet: its ids are
 * new). The constraint is read from the driver adapter's cause, as the platform's error reducer
 * does: the index name, or the last quoted name of the PostgreSQL message. Any other unique
 * violation stays an error.
 */
function isCodeViolation(error: unknown): boolean {
  if (!isUniqueViolation(error)) return false;
  const cause = (
    error as {
      meta?: {
        driverAdapterError?: {
          cause?: { constraint?: { index?: unknown }; originalMessage?: unknown };
        };
      };
    }
  ).meta?.driverAdapterError?.cause;
  if (cause?.constraint?.index === CODE_KEY) return true;
  return (
    typeof cause?.originalMessage === 'string' &&
    cause.originalMessage.endsWith(`constraint "${CODE_KEY}"`)
  );
}
