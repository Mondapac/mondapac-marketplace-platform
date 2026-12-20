import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { FoodPreferencesContent } from '../domain/food-preferences';
import { SubjectKeyFoodPreferencesCipher } from './subject-key-food-preferences-cipher';

// The food preferences (DA5) are sealed as their canonical JSON under the account (the subject)
// and the `customers.food-preferences.content` label; a destroyed key is passed on; a stored text
// with an unknown code or a malformed one opens as not intact (another module's read fails closed).

const ACCOUNT = '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>;
const CONTENT: FoodPreferencesContent = {
  allergens: [{ code: 'peanut', level: 'allergy' }],
  diets: ['vegetarian'],
};

describe('SubjectKeyFoodPreferencesCipher', () => {
  const market = testMarketContext('AU', 'default');
  const calls: { op: string; subject: string; label: string }[] = [];
  let destroyed = false;
  const keys = {
    encrypt: (_m: MarketContext, subject: string, label: string, plain: string) => {
      calls.push({ op: 'encrypt', subject, label });
      return Promise.resolve(
        destroyed
          ? err({ code: 'subject-key.destroyed' })
          : ok(`v1.${Buffer.from(plain).toString('base64url')}`),
      );
    },
    decrypt: (_m: MarketContext, subject: string, label: string, cipher: string) => {
      calls.push({ op: 'decrypt', subject, label });
      return Promise.resolve(
        destroyed
          ? err({ code: 'subject-key.destroyed' })
          : ok(Buffer.from(cipher.slice(3), 'base64url').toString()),
      );
    },
  } as unknown as SubjectKeyService;
  const cipher = new SubjectKeyFoodPreferencesCipher(keys);
  const sealedText = (plain: string) => `v1.${Buffer.from(plain).toString('base64url')}`;

  beforeEach(() => {
    calls.length = 0;
    destroyed = false;
  });

  it('seals and opens under the account and the food preferences label', async () => {
    const sealed = await cipher.seal(market, ACCOUNT, CONTENT);
    if (!sealed.ok) throw new Error('seal');
    expect(await cipher.open(market, ACCOUNT, sealed.value)).toEqual(
      ok({ content: CONTENT, intact: true }),
    );
    expect(calls).toEqual([
      { op: 'encrypt', subject: ACCOUNT, label: 'customers.food-preferences.content' },
      { op: 'decrypt', subject: ACCOUNT, label: 'customers.food-preferences.content' },
    ]);
  });

  it('opens a stored code the lists no longer know, or a malformed text, as not intact', async () => {
    const unknown = JSON.stringify({
      allergens: [
        { code: 'peanut', level: 'allergy' },
        { code: 'retired-code', level: 'allergy' },
      ],
      diets: [],
    });
    expect(await cipher.open(market, ACCOUNT, sealedText(unknown))).toEqual(
      ok({
        content: { allergens: [{ code: 'peanut', level: 'allergy' }], diets: [] },
        intact: false,
      }),
    );
    expect(await cipher.open(market, ACCOUNT, sealedText('not json'))).toEqual(
      ok({ content: { allergens: [], diets: [] }, intact: false }),
    );
  });

  it('passes on a destroyed key', async () => {
    destroyed = true;
    expect(await cipher.seal(market, ACCOUNT, CONTENT)).toEqual(
      err({ code: 'subject-key.destroyed' }),
    );
    expect(await cipher.open(market, ACCOUNT, 'v1.x')).toEqual(
      err({ code: 'subject-key.destroyed' }),
    );
  });
});
