import type { Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  FoodConsentSource,
  FoodPreferencesContent,
  StoredFoodPreferences,
} from '../../domain/food-preferences';
import type { AccountKeyDestroyed } from './address-cipher';

/** One buyer's stored food preferences: the sealed content and the consent beside it. */
export interface FoodPreferencesRecord {
  readonly accountId: Id<'Account'>;
  /** The codes as ciphertext under the account's subject key (never read here). */
  readonly sealed: string;
  readonly consentVersion: string;
  readonly consentSource: FoodConsentSource;
  /** When the buyer last gave the consent (every save gives it again). */
  readonly consentedAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/**
 * The buyer's food preferences (`customers.food_preferences`, at most one row per account and
 * Market). Every method runs inside the caller's unit of work, is scoped by the Market and names
 * the owning account in its `where`, so one buyer never reads or changes another's.
 */
export interface FoodPreferencesRepository {
  /**
   * Takes the account's customer-data lock until the unit ends: the same advisory lock as the
   * address book (`customers.lock-address-book`), which the erasure unit takes before it removes
   * the account's rows, so a save never outlives an erasure. Call it first in every write unit.
   */
  lockAccount(market: MarketContext, accountId: Id<'Account'>): Promise<void>;
  find(market: MarketContext, accountId: Id<'Account'>): Promise<FoodPreferencesRecord | null>;
  /**
   * Inserts the row, or replaces the content and consent of the existing one. The caller holds
   * the account lock ({@link lockAccount}).
   */
  save(market: MarketContext, record: FoodPreferencesRecord): Promise<void>;
  /** Deletes the account's row; true when there was one. Safe to repeat (account deletion too). */
  remove(market: MarketContext, accountId: Id<'Account'>): Promise<boolean>;
}

export const FOOD_PREFERENCES_REPOSITORY = Symbol('FOOD_PREFERENCES_REPOSITORY');

/**
 * Seals and opens a profile under the buyer account's subject key. Plaintext never leaves the
 * module, a log, an event, an audit row or an error.
 */
export interface FoodPreferencesCipher {
  seal(
    market: MarketContext,
    accountId: Id<'Account'>,
    content: FoodPreferencesContent,
  ): Promise<Result<string, AccountKeyDestroyed>>;
  open(
    market: MarketContext,
    accountId: Id<'Account'>,
    sealed: string,
  ): Promise<Result<StoredFoodPreferences, AccountKeyDestroyed>>;
}

export const FOOD_PREFERENCES_CIPHER = Symbol('FOOD_PREFERENCES_CIPHER');
