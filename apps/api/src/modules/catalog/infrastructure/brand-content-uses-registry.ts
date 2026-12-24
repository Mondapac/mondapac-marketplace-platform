import type { CallContext } from '@mondapac/shared-kernel';
import { Logger } from '@nestjs/common';
import type {
  BrandContentUse,
  BrandContentUses,
  BrandContentUsesRegistry,
} from '../contracts/brand-content-uses';

/** {@link BrandContentUsesRegistry}: with no source, or one that throws, the answer is null. */
export class ContentUsesRegistry implements BrandContentUsesRegistry {
  readonly #logger = new Logger('BrandContentUses');
  #source: BrandContentUses | null = null;

  register(source: BrandContentUses): void {
    this.#source = source;
  }

  async usesOf(
    context: CallContext,
    input: { readonly targetId: string; readonly brandIds: readonly string[] },
  ): Promise<ReadonlyMap<string, BrandContentUse> | null> {
    if (this.#source === null) return null;
    try {
      return await this.#source.usesOf(context, input);
    } catch (error) {
      this.#logger.warn({
        msg: 'catalog.brand-content-uses.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    }
  }
}
