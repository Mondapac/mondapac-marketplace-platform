import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { FoodPreferencesCipher } from '../application/ports/food-preferences.repository';
import {
  foodPreferencesToJson,
  readStoredFoodPreferences,
  type FoodPreferencesContent,
} from '../domain/food-preferences';
import { FOOD_PREFERENCES_CONTENT_LABEL } from './address-labels';

/**
 * {@link FoodPreferencesCipher} on the platform `SubjectKeyService` (PF 4), as the address book:
 * the subject is the buyer account, whose key `identity` created with the account. Destroying the
 * key (erasure) makes the profile unreadable even before its row is removed.
 */
export class SubjectKeyFoodPreferencesCipher implements FoodPreferencesCipher {
  constructor(private readonly keys: SubjectKeyService) {}

  seal(market: MarketContext, accountId: Id<'Account'>, content: FoodPreferencesContent) {
    return this.keys.encrypt(
      market,
      accountId,
      FOOD_PREFERENCES_CONTENT_LABEL,
      foodPreferencesToJson(content),
    );
  }

  async open(market: MarketContext, accountId: Id<'Account'>, sealed: string) {
    const opened = await this.keys.decrypt(
      market,
      accountId,
      FOOD_PREFERENCES_CONTENT_LABEL,
      sealed,
    );
    return opened.ok ? ok(readStoredFoodPreferences(opened.value)) : err(opened.error);
  }
}
