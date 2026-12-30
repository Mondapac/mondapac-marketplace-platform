import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { FOOD_CONSENT_VERSION } from '../domain/food-preferences';
import { CustomersReadFacadeImplementation } from '../presentation/customers-read.facade';
import {
  ownFoodPreferences,
  removeFoodPreferences,
  saveFoodPreferences,
  viewFoodPreferences,
  type FoodPreferencesDependencies,
} from './food-preferences-flow';
import { RecordingAudit } from './testing/in-memory-account-deletion';
import {
  InMemoryFoodPreferences,
  ReversibleFoodPreferencesCipher,
} from './testing/in-memory-food-preferences';
import { ReadOwnFoodPreferences } from './use-cases/read-own-food-preferences.use-case';
import { RemoveFoodPreferences } from './use-cases/remove-food-preferences.use-case';
import { SaveFoodPreferences } from './use-cases/save-food-preferences.use-case';
import { ViewFoodPreferences } from './use-cases/view-food-preferences.use-case';

// The buyer's food preferences (DA5) in memory on both Market fixtures: kept only with the
// explicit consent of the current text, codes only and in the shared lists' order, each buyer
// reaches only their own, a removal withdraws the consent, the audit row names the consent and
// never a code, and any other actor is refused. Another module reads the buyer's own profile and
// fails closed.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-19T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ALICE = id<'Account'>(0xa1);
const BOB = id<'Account'>(0xb2);

const consented = (extra: Record<string, unknown> = {}) => ({
  consent: true,
  consentVersion: FOOD_CONSENT_VERSION,
  allergens: [
    { code: 'sesame', level: 'preference' },
    { code: 'peanut', level: 'allergy' },
  ],
  diets: ['gluten-free', 'vegetarian'],
  ...extra,
});

describe.each([['AU'], ['ZZ']] as const)('buyer food preferences in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const as = (population: 'customer' | 'seller' | 'admin', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `food-${population}-abcd`,
    );
  const alice = as('customer', ALICE);
  const bob = as('customer', BOB);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let store: InMemoryFoodPreferences;
  let cipher: ReversibleFoodPreferencesCipher;
  let audit: RecordingAudit;
  let deps: FoodPreferencesDependencies;
  let uc: {
    view: ViewFoodPreferences;
    save: SaveFoodPreferences;
    remove: RemoveFoodPreferences;
    own: ReadOwnFoodPreferences;
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    store = new InMemoryFoodPreferences();
    cipher = new ReversibleFoodPreferencesCipher();
    audit = new RecordingAudit();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      foodPreferences: store,
      foodCipher: cipher,
      clock,
      audit,
    };
    uc = {
      view: new ViewFoodPreferences(gate, deps),
      save: new SaveFoodPreferences(gate, deps),
      remove: new RemoveFoodPreferences(gate, deps),
      own: new ReadOwnFoodPreferences(gate, deps),
    };
  });

  it('keeps nothing until the buyer saves; the read names the consent text to agree to', async () => {
    await expect(uc.view.execute(alice, {})).resolves.toEqual({
      ok: true,
      value: { saved: false, consentVersion: FOOD_CONSENT_VERSION },
    });
  });

  it('saves with consent, in the shared lists order, and reads it back', async () => {
    const saved = await uc.save.execute(alice, consented());
    expect(saved).toEqual({
      ok: true,
      value: {
        saved: true,
        allergens: [
          { code: 'peanut', level: 'allergy' },
          { code: 'sesame', level: 'preference' },
        ],
        diets: ['vegetarian', 'gluten-free'],
        consentVersion: FOOD_CONSENT_VERSION,
        consentSource: 'account',
        consentedAt: T0,
        updatedAt: T0,
      },
    });
    expect(store.locked).toEqual([ALICE]);
    const read = await uc.view.execute(alice, {});
    expect(read.ok && read.value).toEqual(saved.ok && saved.value);
  });

  it('stores only a sealed text: no code is readable in the row', async () => {
    await uc.save.execute(alice, consented());
    const row = [...store.rows.values()][0]!;
    expect(row.sealed).toMatch(/^v1\./);
    expect(row.sealed).not.toContain('peanut');
  });

  it.each([
    ['no consent', { consent: undefined }],
    ['consent false', { consent: false }],
    ['consent "true" as text', { consent: 'true' }],
    ['an old consent text', { consentVersion: 'food-preferences-0' }],
    ['no consent version', { consentVersion: undefined }],
    ['an unknown source', { consentSource: 'admin' }],
  ])('refuses a save with %s and keeps nothing', async (_name, change) => {
    await expect(uc.save.execute(alice, consented(change))).resolves.toEqual({
      ok: false,
      error: { code: 'customers.food-consent-required', consentVersion: FOOD_CONSENT_VERSION },
    });
    expect(store.rows.size).toBe(0);
    expect(audit.entries).toEqual([]);
  });

  it('records the assistant as the source when the buyer said yes there', async () => {
    const saved = await uc.save.execute(alice, consented({ consentSource: 'assistant' }));
    expect(saved.ok && saved.value.saved && saved.value.consentSource).toBe('assistant');
  });

  it.each([
    [
      'an unknown allergen',
      { allergens: [{ code: 'chocolate', level: 'allergy' }] },
      'allergens.0.code',
      'unknown',
    ],
    [
      'an unknown level',
      { allergens: [{ code: 'milk', level: 'severe' }] },
      'allergens.0.level',
      'unknown',
    ],
    [
      'a repeated allergen',
      {
        allergens: [
          { code: 'milk', level: 'allergy' },
          { code: 'milk', level: 'preference' },
        ],
      },
      'allergens.1.code',
      'duplicate',
    ],
    [
      'an extra key',
      { allergens: [{ code: 'milk', level: 'allergy', note: 'bad' }] },
      'allergens.0',
      'unknown-field',
    ],
    ['allergens not a list', { allergens: 'milk' }, 'allergens', 'type'],
    ['an unknown diet', { diets: ['keto'] }, 'diets.0', 'unknown'],
    ['a repeated diet', { diets: ['vegetarian', 'vegetarian'] }, 'diets.1', 'duplicate'],
    ['diets missing', { diets: undefined }, 'diets', 'type'],
    ['an empty profile', { allergens: [], diets: [] }, 'allergens', 'empty'],
  ])('refuses %s without echoing a value', async (_name, change, path, problem) => {
    const result = await uc.save.execute(alice, consented(change));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('validation.failed');
    expect('fields' in result.error && result.error.fields).toContainEqual({ path, code: problem });
    expect(store.rows.size).toBe(0);
  });

  it('accepts the tree nuts group and the computed diets', async () => {
    const saved = await uc.save.execute(
      alice,
      consented({ allergens: [{ code: 'tree-nuts', level: 'allergy' }], diets: ['low-carb'] }),
    );
    expect(saved.ok && saved.value.saved && saved.value.allergens).toEqual([
      { code: 'tree-nuts', level: 'allergy' },
    ]);
  });

  it('replaces the whole profile and gives the consent again on each save', async () => {
    await uc.save.execute(alice, consented());
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    const later = await uc.save.execute(alice, consented({ allergens: [], diets: ['vegetarian'] }));
    expect(later.ok && later.value.saved && later.value).toMatchObject({
      allergens: [],
      diets: ['vegetarian'],
      consentedAt: T0.add({ hours: 1 }),
    });
    const row = [...store.rows.values()][0]!;
    expect(row.createdAt).toEqual(T0);
    expect(audit.entries.map((e) => e.after)).toEqual([
      { consentVersion: FOOD_CONSENT_VERSION, consentSource: 'account', firstSave: true },
      { consentVersion: FOOD_CONSENT_VERSION, consentSource: 'account', firstSave: false },
    ]);
  });

  it('writes the consent evidence and never a code of the profile in the audit', async () => {
    await uc.save.execute(alice, consented());
    expect(audit.entries).toEqual([
      expect.objectContaining({
        action: 'customers.food-preferences.saved',
        targetType: 'customers.food-preferences',
        targetId: ALICE,
      }),
    ]);
    expect(JSON.stringify(audit.entries)).not.toMatch(/peanut|sesame|gluten|vegetarian|allergy/);
  });

  it('removes the profile in one call, which withdraws the consent; a repeat is quiet', async () => {
    await uc.save.execute(alice, consented());
    await expect(uc.remove.execute(alice, {})).resolves.toEqual({
      ok: true,
      value: { saved: false, consentVersion: FOOD_CONSENT_VERSION },
    });
    expect(store.rows.size).toBe(0);
    await uc.remove.execute(alice, {});
    expect(audit.entries.map((e) => e.action)).toEqual([
      'customers.food-preferences.saved',
      'customers.food-preferences.removed',
    ]);
    expect(store.locked).toEqual([ALICE, ALICE, ALICE]);
  });

  it("keeps each buyer's profile apart", async () => {
    await uc.save.execute(alice, consented());
    await expect(uc.view.execute(bob, {})).resolves.toEqual({
      ok: true,
      value: { saved: false, consentVersion: FOOD_CONSENT_VERSION },
    });
    await uc.remove.execute(bob, {});
    expect(store.rows.size).toBe(1);
  });

  it('answers nothing kept once the account key is destroyed (erasure)', async () => {
    await uc.save.execute(alice, consented());
    cipher.destroyed.add(ALICE);
    await expect(uc.view.execute(alice, {})).resolves.toEqual({
      ok: true,
      value: { saved: false, consentVersion: FOOD_CONSENT_VERSION },
    });
    await expect(uc.save.execute(alice, consented())).resolves.toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });

  it.each([['seller'], ['admin']] as const)('refuses a %s session', async (population) => {
    const other = as(population, ALICE);
    for (const result of [
      await uc.view.execute(other, {}),
      await uc.save.execute(other, consented()),
      await uc.remove.execute(other, {}),
      await uc.own.execute(other, { purpose: 'assistant-basket' }),
    ]) {
      expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
    }
    expect(store.rows.size).toBe(0);
  });

  it('refuses an acting-as session (staff acting as the buyer) in the flow itself', async () => {
    // The flow is called directly: the gate may already refuse such a context, and this proves
    // the flow does too (the reserved actingAs marker).
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(alice) as object) as object,
      alice,
      { actor: { ...alice.actor, actingAs: { adminAccountId: id<'Account'>(0xad) } } },
    ) as typeof alice;
    for (const result of [
      await viewFoodPreferences(deps, actingAs),
      await saveFoodPreferences(deps, actingAs, consented()),
      await removeFoodPreferences(deps, actingAs),
      await ownFoodPreferences(deps, actingAs, 'assistant-basket'),
    ]) {
      expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
    }
    expect(store.locked).toEqual([]);
  });

  it('seals under the lock: a save after the erasure destroyed the key keeps nothing', async () => {
    cipher.destroyed.add(ALICE);
    await expect(uc.save.execute(alice, consented())).resolves.toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(store.locked).toEqual([ALICE]);
    expect(store.rows.size).toBe(0);
    expect(audit.entries).toEqual([]);
  });

  it('refuses a guest', async () => {
    const guest = testCallContext(market, 'anonymous');
    await expect(uc.view.execute(guest, {})).resolves.toMatchObject({ ok: false });
    await expect(uc.save.execute(guest, consented())).resolves.toMatchObject({ ok: false });
  });

  describe('the read another module asks (facade)', () => {
    const facade = () =>
      new CustomersReadFacadeImplementation(
        null as never,
        null as never,
        null as never,
        null as never,
        null as never,
        undefined,
        uc.own,
      );

    it('answers none, then the saved codes', async () => {
      await expect(facade().ownFoodPreferences(alice, 'assistant-basket')).resolves.toEqual({
        ok: true,
        value: { status: 'none' },
      });
      await uc.save.execute(alice, consented());
      await expect(facade().ownFoodPreferences(alice, 'assistant-basket')).resolves.toEqual({
        ok: true,
        value: {
          status: 'saved',
          allergens: [
            { code: 'peanut', level: 'allergy' },
            { code: 'sesame', level: 'preference' },
          ],
          diets: ['vegetarian', 'gluten-free'],
        },
      });
    });

    it.each(['food-preferences-1', 'food-preferences-99'])(
      'gives no code and opens nothing under a consent to %s, until the buyer agrees again',
      async (consentVersion) => {
        await uc.save.execute(alice, consented());
        const [key, row] = [...store.rows.entries()][0]!;
        store.rows.set(key, { ...row, consentVersion });
        const open = jest.spyOn(cipher, 'open');
        await expect(facade().ownFoodPreferences(alice, 'assistant-basket')).resolves.toEqual({
          ok: true,
          value: { status: 'consent-outdated' },
        });
        expect(open).not.toHaveBeenCalled();
        // The buyer's own page and warnings go on with what is kept.
        await expect(uc.view.execute(alice, {})).resolves.toMatchObject({
          ok: true,
          value: {
            saved: true,
            consentVersion,
            allergens: [{ code: 'peanut' }, { code: 'sesame' }],
          },
        });
        await uc.save.execute(alice, consented());
        await expect(facade().ownFoodPreferences(alice, 'assistant-basket')).resolves.toMatchObject(
          {
            value: { status: 'saved' },
          },
        );
      },
    );

    it('refuses a save under the older text', async () => {
      await expect(
        uc.save.execute(alice, consented({ consentVersion: 'food-preferences-1' })),
      ).resolves.toEqual({
        ok: false,
        error: {
          code: 'customers.food-consent-required',
          consentVersion: 'food-preferences-2',
        },
      });
      expect(store.rows.size).toBe(0);
    });

    it('fails closed when the store fails or the read is not bound', async () => {
      store.find = () => Promise.reject(new Error('down'));
      await expect(facade().ownFoodPreferences(alice, 'assistant-basket')).resolves.toEqual({
        ok: false,
        error: { code: 'customers.unavailable' },
      });
      const unbound = new CustomersReadFacadeImplementation(
        null as never,
        null as never,
        null as never,
        null as never,
        null as never,
      );
      await expect(unbound.ownFoodPreferences(alice, 'assistant-basket')).resolves.toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
    });

    it('fails closed when the key is destroyed or a stored code is no longer known', async () => {
      await uc.save.execute(alice, consented());
      cipher.destroyed.add(ALICE);
      await expect(facade().ownFoodPreferences(alice, 'assistant-basket')).resolves.toEqual({
        ok: false,
        error: { code: 'customers.unavailable' },
      });
      cipher.destroyed.delete(ALICE);
      const row = [...store.rows.values()][0]!;
      const plain = Buffer.from(row.sealed.slice(3), 'base64url').toString();
      const prefix = plain.slice(0, plain.indexOf(':') + 1);
      const retired = JSON.stringify({
        allergens: [{ code: 'retired-code', level: 'allergy' }],
        diets: [],
      });
      store.rows.set([...store.rows.keys()][0]!, {
        ...row,
        sealed: `v1.${Buffer.from(prefix + retired).toString('base64url')}`,
      });
      await expect(facade().ownFoodPreferences(alice, 'assistant-basket')).resolves.toEqual({
        ok: false,
        error: { code: 'customers.unavailable' },
      });
      // The owner still reads what is left and can save again.
      await expect(uc.view.execute(alice, {})).resolves.toMatchObject({
        ok: true,
        value: { saved: true, allergens: [] },
      });
    });
  });
});
