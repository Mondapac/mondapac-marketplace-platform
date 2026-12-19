import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  foodPreferencesToJson,
  readStoredFoodPreferences,
  type FoodPreferencesContent,
} from '../../domain/food-preferences';
import type {
  FoodPreferencesCipher,
  FoodPreferencesRecord,
  FoodPreferencesRepository,
} from '../ports/food-preferences.repository';

// Test doubles of the food preferences ports (DA5): one row per Market and account in memory, and
// a reversible cipher bound to the Market and account.

const key = (market: MarketContext, accountId: string) => `${market.marketId}|${accountId}`;
const DESTROYED = { code: 'subject-key.destroyed' } as const;

export class InMemoryFoodPreferences implements FoodPreferencesRepository {
  readonly rows = new Map<string, FoodPreferencesRecord>();
  /** Accounts whose lock was taken, in order (tests check who locked before writing). */
  readonly locked: string[] = [];

  lockAccount(_market: MarketContext, accountId: Id<'Account'>) {
    this.locked.push(accountId);
    return Promise.resolve();
  }
  find(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.rows.get(key(market, accountId)) ?? null);
  }
  save(market: MarketContext, record: FoodPreferencesRecord) {
    this.rows.set(key(market, record.accountId), record);
    return Promise.resolve();
  }
  remove(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.rows.delete(key(market, accountId)));
  }
}

/**
 * Seals in the platform's shape, `v1.<base64url of market|account:json>` (not secret: a test
 * double); a destroyed account's key answers destroyed.
 */
export class ReversibleFoodPreferencesCipher implements FoodPreferencesCipher {
  readonly destroyed = new Set<string>();

  seal(market: MarketContext, accountId: Id<'Account'>, content: FoodPreferencesContent) {
    if (this.destroyed.has(accountId)) return Promise.resolve(err(DESTROYED));
    const plain = `${key(market, accountId)}:${foodPreferencesToJson(content)}`;
    return Promise.resolve(ok(`v1.${Buffer.from(plain).toString('base64url')}`));
  }
  open(market: MarketContext, accountId: Id<'Account'>, sealed: string) {
    if (this.destroyed.has(accountId)) return Promise.resolve(err(DESTROYED));
    const prefix = `${key(market, accountId)}:`;
    const plain = Buffer.from(sealed.slice('v1.'.length), 'base64url').toString();
    if (!plain.startsWith(prefix)) throw new Error('sealed for another subject');
    return Promise.resolve(ok(readStoredFoodPreferences(plain.slice(prefix.length))));
  }
}
