import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** What the store knows about one generated code (found by the hash of the code). */
export interface BatchCodeRecord {
  readonly promotionId: Id<'Promotion'>;
  /** How many orders may use the code, and how many of them one account may place. */
  readonly maxUses: number;
  readonly maxUsesPerAccount: number;
  /** The uses that hold now (reserved or confirmed; a cancelled order gives its use back). */
  readonly uses: number;
}

/** How often each code of one generating call may be used. */
export interface BatchCodeLimits {
  readonly maxUses: number;
  readonly maxUsesPerAccount: number;
}

export interface BatchCodeCount {
  readonly total: number;
  /** Codes that at least one order holds. */
  readonly used: number;
  /** The uses that hold, over all the codes, and the most there may be. */
  readonly uses: number;
  readonly maxUses: number;
}

/**
 * The generated codes of BATCH_CODE promotions (`promotions.promotion_batch_codes`).
 * Only the hash of a code is stored; the plain code exists once, in the answer of the call that
 * generated it. Every method takes the hash, never the code.
 */
export interface BatchCodeRepository {
  /** The stored record of the code with this hash, or null when no such code exists in the Market. */
  find(market: MarketContext, codeHash: string): Promise<BatchCodeRecord | null>;
  /** Which of these hashes the Market already holds (to draw again on a collision, never to overwrite). */
  existing(market: MarketContext, hashes: readonly string[]): Promise<ReadonlySet<string>>;
  /** Stores new codes of one generating call. The hashes are new (see {@link existing}). */
  insertMany(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    batchId: Id<'PromotionBatch'>,
    hashes: readonly string[],
    at: Temporal.Instant,
    limits: BatchCodeLimits,
  ): Promise<void>;
  /** The uses of one code that this account holds. */
  accountUses(
    market: MarketContext,
    codeHash: string,
    customerAccountId: Id<'Account'>,
  ): Promise<number>;
  /** Of the promotion's codes; its personal coupons are not counted. */
  count(market: MarketContext, promotionId: Id<'Promotion'>): Promise<BatchCodeCount>;
}

export const BATCH_CODE_REPOSITORY = Symbol('PROMOTIONS_BATCH_CODE_REPOSITORY');
