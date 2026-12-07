import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One saved reply text (`reviews.reply_templates`, reviews v2 phase 7). */
export interface ReplyTemplateRecord {
  readonly id: Id<'ReplyTemplate'>;
  readonly sellerId: Id<'Seller'>;
  readonly name: string;
  readonly body: string;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** The shop's saved reply texts. Every method runs in the open unit of the use case. */
export interface ReplyTemplateRepository {
  /** The shop's texts, oldest first. */
  list(market: MarketContext, sellerId: Id<'Seller'>): Promise<readonly ReplyTemplateRecord[]>;
  count(market: MarketContext, sellerId: Id<'Seller'>): Promise<number>;
  insert(market: MarketContext, record: ReplyTemplateRecord): Promise<void>;
  /** Changes the name and text of the shop's own text; false when it is not the shop's. */
  update(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'ReplyTemplate'>,
    change: { readonly name: string; readonly body: string; readonly updatedAt: Temporal.Instant },
  ): Promise<ReplyTemplateRecord | null>;
  /** Deletes the shop's own text; false when it is not the shop's. */
  remove(market: MarketContext, sellerId: Id<'Seller'>, id: Id<'ReplyTemplate'>): Promise<boolean>;
}

export const REPLY_TEMPLATE_REPOSITORY = Symbol('REPLY_TEMPLATE_REPOSITORY');
