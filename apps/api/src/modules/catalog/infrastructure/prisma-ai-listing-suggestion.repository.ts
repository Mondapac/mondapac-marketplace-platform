import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AiListingSuggestionRepository,
  IssuedSuggestion,
  SuggestedField,
  SuggestionFingerprint,
} from '../application/ports/ai-listing-suggestion.repository';

/**
 * {@link AiListingSuggestionRepository} on `catalog.ai_listing_suggestions` (data design 3.25).
 * Every statement goes through `PrismaService.tx(market)` with `marketId` at the top level of
 * `where`. Insert and read only (the grant has no UPDATE or DELETE).
 */
export class PrismaAiListingSuggestionRepository implements AiListingSuggestionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, suggestion: IssuedSuggestion): Promise<void> {
    await this.prisma.tx(market).catalogAiListingSuggestion.create({
      data: {
        id: suggestion.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        productId: suggestion.productId,
        fieldId: suggestion.field,
        suggestionSha256: Buffer.from(suggestion.fingerprint.whole),
        sentenceSha256: suggestion.fingerprint.sentences.map((hash) => Buffer.from(hash)),
        promptVersion: suggestion.promptVersion,
        createdAt: new Date(suggestion.createdAt.epochMilliseconds),
      },
      select: { id: true },
    });
  }

  async forProduct(
    market: MarketContext,
    productId: Id<'Product'>,
    field: SuggestedField,
    limit: number,
  ): Promise<readonly SuggestionFingerprint[]> {
    const rows = await this.prisma.tx(market).catalogAiListingSuggestion.findMany({
      where: { marketId: market.marketId, productId, fieldId: field },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: { suggestionSha256: true, sentenceSha256: true },
    });
    return rows.map((row) => ({
      whole: new Uint8Array(row.suggestionSha256),
      sentences: row.sentenceSha256.map((hash) => new Uint8Array(hash)),
    }));
  }
}
