// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetReviewsOpen } from '../src/account/account-nav.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { FoodPreferencesPage } from '../src/account/food-preferences.tsx';
import { foodDisplayOf } from '../src/account/food-display-source.ts';
import { foodPreferencesOf } from '../src/account/food-preferences-api.ts';
import {
  foodVocabularyOf,
  SAMPLE_FOOD_VOCABULARY,
  type FoodVocabulary,
} from '../src/account/food-vocabulary.ts';
import { forgetUnreadNotices } from '../src/account/notices.tsx';
import { forgetWallet } from '../src/account/wallet-api.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadAccount } from '../src/storefront/source.ts';

// Food preferences (diet and allergen plan, DA5): the relay, the checked answers, and the page:
// nothing is kept before the consent box is ticked, the body carries the consent and its version,
// a changed text asks for the tick again, delete is one click, and the sample store keeps nothing.

vi.mock('next/navigation', () => ({
  usePathname: () => '/account/food-preferences',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const path = url.replace(/^\/api\//, '');
  const { status, body } = answers[`${init?.method ?? 'GET'} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const NOT_SAVED = { status: 200, body: { saved: false, consentVersion: 'food-preferences-2' } };
const SAVED = {
  status: 200,
  body: {
    saved: true,
    consentVersion: 'food-preferences-2',
    consentSource: 'account',
    consentedAt: '2026-12-19T10:00:00Z',
    updatedAt: '2026-12-19T11:00:00Z',
    allergens: [{ code: 'peanut', level: 'allergy' }],
    diets: ['vegetarian'],
  },
};

beforeEach(() => {
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET customers/me/food-preferences': NOT_SAVED,
  };
  forgetCsrfToken();
  forgetReviewsOpen();
  forgetUnreadNotices();
  forgetWallet();
  vi.stubGlobal('fetch', fetchMock);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

async function draw(vocabulary: FoodVocabulary | null = SAMPLE_FOOD_VOCABULARY, live = true) {
  const sample = await loadAccount();
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider
        live={live}
        initialLiveCart={null}
        {...(live ? {} : { initialCustomer: sample.customer })}
      >
        <main>
          <AccountArea source={{ ...sample, live, orders: [] }}>
            <FoodPreferencesPage vocabulary={vocabulary} />
          </AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const writes = () =>
  fetchMock.mock.calls.filter(
    ([url, init]) =>
      String(url) === '/api/customers/me/food-preferences' && (init?.method ?? 'GET') !== 'GET',
  );
const levelGroup = (name: string) => screen.getByRole('group', { name: `${name}: choose a level` });
const consentBox = () => screen.getByRole('checkbox', { name: /I agree that you keep/ });
const saveButton = () => screen.getByRole('button', { name: 'Save food preferences' });

describe('the relay', () => {
  it('lets the buyer read, keep and remove only their own food preferences', () => {
    for (const method of ['GET', 'PUT', 'DELETE'])
      expect(isSessionPathAllowed(method, ['customers', 'me', 'food-preferences'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['customers', 'me', 'food-preferences'])).toBe(false);
    expect(isSessionPathAllowed('PATCH', ['customers', 'me', 'food-preferences'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['customers', 'other', 'food-preferences'])).toBe(false);
  });
});

describe('the answers', () => {
  it('shows food data only for an answer of enabled true (the admin switch, off on any doubt)', () => {
    expect(foodDisplayOf({ enabled: true })).toBe(true);
    expect(foodDisplayOf({ enabled: false })).toBe(false);
    expect(foodDisplayOf({ enabled: 'true' })).toBe(false);
    expect(foodDisplayOf(null)).toBe(false);
    expect(foodDisplayOf([])).toBe(false);
  });

  it('keeps a saved answer and a not-saved one', () => {
    expect(foodPreferencesOf(SAVED.body)).toEqual({
      saved: true,
      consentVersion: 'food-preferences-2',
      consentedAt: '2026-12-19T10:00:00Z',
      updatedAt: '2026-12-19T11:00:00Z',
      allergens: [{ code: 'peanut', level: 'allergy' }],
      diets: ['vegetarian'],
    });
    expect(foodPreferencesOf(NOT_SAVED.body)).toEqual({
      saved: false,
      consentVersion: 'food-preferences-2',
    });
  });

  it.each([
    ['a bad version', { consentVersion: 'v1' }],
    ['a level the page does not know', { allergens: [{ code: 'peanut', level: 'severe' }] }],
    ['a code with markup', { diets: ['<b>'] }],
    ['no date', { consentedAt: 'soon' }],
  ])('refuses %s', (_name, over) => {
    expect(foodPreferencesOf({ ...SAVED.body, ...over })).toBeUndefined();
  });

  it('checks the vocabulary: group members cut to the list, unknown computed diets left out', () => {
    const vocabulary = foodVocabularyOf({
      allergens: [
        { code: 'almond', name: 'Almond' },
        { code: 'milk', name: 'Milk\u0007' },
      ],
      groups: [{ code: 'tree-nuts', members: ['almond', 'walnut'] }],
      diets: [{ code: 'vegetarian', name: 'Vegetarian' }],
      computedDiets: ['low-sugar', 'keto'],
    });

    expect(vocabulary).toEqual({
      allergens: [
        { code: 'almond', name: 'Almond' },
        { code: 'milk', name: 'Milk' },
      ],
      groups: [{ code: 'tree-nuts', members: ['almond'] }],
      diets: [{ code: 'vegetarian', name: 'Vegetarian' }],
      computedDiets: ['low-sugar'],
    });
    expect(foodVocabularyOf({ allergens: [{ code: 'Bad Code', name: 'x' }] })).toBeNull();
    expect(foodVocabularyOf(null)).toBeNull();
  });
});

describe('the page', () => {
  it('saves nothing until the consent box is ticked, then sends the consent and its version', async () => {
    answers['PUT customers/me/food-preferences'] = SAVED;
    await draw();
    await screen.findByText('Allergens');

    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(levelGroup('Peanut')).getByRole('button', { name: 'Allergy' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegetarian' }));
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(consentBox());
    fireEvent.click(saveButton());

    await screen.findByText('Saved.');
    expect(writes()).toHaveLength(1);
    const [, init] = writes()[0]!;
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(init?.body as string)).toEqual({
      consent: true,
      consentVersion: 'food-preferences-2',
      allergens: [{ code: 'peanut', level: 'allergy' }],
      diets: ['vegetarian'],
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: /Delete my food preferences/ })
        .disabled,
    ).toBe(false);
  });

  it('asks for at least one choice before a save', async () => {
    await draw();
    await screen.findByText('Allergens');
    fireEvent.click(consentBox());

    expect(screen.getByText('Choose at least one allergen or diet to save.')).toBeTruthy();
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows what is kept, with the box ticked for the same text', async () => {
    answers['GET customers/me/food-preferences'] = SAVED;
    await draw();

    await waitFor(() =>
      expect(
        within(levelGroup('Peanut'))
          .getByRole('button', { name: 'Allergy' })
          .getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Vegetarian' }).checked).toBe(
      true,
    );
    expect((consentBox() as HTMLInputElement).checked).toBe(true);
  });

  it('covers each tree nut while "All tree nuts" is chosen', async () => {
    await draw();
    await screen.findByText('Allergens');
    fireEvent.click(within(levelGroup('All tree nuts')).getByRole('button', { name: 'Avoid' }));

    expect(screen.queryByRole('group', { name: 'Almond: choose a level' })).toBeNull();
    expect(screen.getByText(/^Covers Almond, Brazil nut, .*, Walnut\.$/)).toBeTruthy();
  });

  it('sends a chosen group without the levels of its members, and a preference as such', async () => {
    answers['PUT customers/me/food-preferences'] = SAVED;
    await draw();
    await screen.findByText('Allergens');
    fireEvent.click(within(levelGroup('Almond')).getByRole('button', { name: 'Allergy' }));
    fireEvent.click(within(levelGroup('Milk')).getByRole('button', { name: 'Avoid' }));
    fireEvent.click(within(levelGroup('All tree nuts')).getByRole('button', { name: 'Avoid' }));
    fireEvent.click(consentBox());
    fireEvent.click(saveButton());

    await screen.findByText('Saved.');
    expect(JSON.parse(writes()[0]![1]?.body as string)).toMatchObject({
      allergens: [
        { code: 'tree-nuts', level: 'preference' },
        { code: 'milk', level: 'preference' },
      ],
    });
  });

  it('shows the members again, unset, when the group goes back to No', async () => {
    await draw();
    await screen.findByText('Allergens');
    fireEvent.click(within(levelGroup('Almond')).getByRole('button', { name: 'Allergy' }));
    fireEvent.click(within(levelGroup('All tree nuts')).getByRole('button', { name: 'Allergy' }));
    fireEvent.click(within(levelGroup('All tree nuts')).getByRole('button', { name: 'No' }));

    expect(
      within(levelGroup('Almond')).getByRole('button', { name: 'No' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('says so when a save fails, and keeps the choices', async () => {
    answers['PUT customers/me/food-preferences'] = { status: 500, body: {} };
    await draw();
    await screen.findByText('Allergens');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegetarian' }));
    fireEvent.click(consentBox());
    fireEvent.click(saveButton());

    await screen.findByText('Something went wrong. Please try again.');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Vegetarian' }).checked).toBe(
      true,
    );
  });

  it('offers a retry when the saved choices cannot be read', async () => {
    answers['GET customers/me/food-preferences'] = { status: 500, body: {} };
    await draw();
    await screen.findByText('We could not load your food preferences.');
    answers['GET customers/me/food-preferences'] = SAVED;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await screen.findByRole('button', { name: /Delete my food preferences/ });
  });

  it('asks for the tick when choices are made but the box is not ticked', async () => {
    await draw();
    await screen.findByText('Allergens');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegetarian' }));

    expect(screen.getByText('Tick the box above to save.')).toBeTruthy();
  });

  it('asks for the tick again when the consent text changed', async () => {
    answers['PUT customers/me/food-preferences'] = {
      status: 422,
      body: {
        statusCode: 422,
        code: 'customers.food-consent-required',
        details: { consentVersion: 'food-preferences-3' },
      },
    };
    await draw();
    await screen.findByText('Allergens');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegetarian' }));
    fireEvent.click(consentBox());
    fireEvent.click(saveButton());

    await screen.findByText(/Our wording has changed/);
    expect((consentBox() as HTMLInputElement).checked).toBe(false);
  });

  it('asks a buyer who agreed to the older text to read and tick again, and keeps their choices', async () => {
    answers['GET customers/me/food-preferences'] = {
      status: 200,
      body: { ...SAVED.body, consentVersion: 'food-preferences-1' },
    };
    answers['PUT customers/me/food-preferences'] = SAVED;
    await draw();

    await screen.findByText(/Our wording has changed/);
    expect((consentBox() as HTMLInputElement).checked).toBe(false);
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Vegetarian' }).checked).toBe(
      true,
    );
    expect(consentBox().getAttribute('aria-describedby')).toBe(
      screen.getByText(/Our wording has changed/).parentElement!.id,
    );
    fireEvent.click(consentBox());
    expect(screen.queryByText(/Our wording has changed/)).toBeNull();
    fireEvent.click(saveButton());
    await screen.findByText('Saved.');
    expect(screen.queryByText(/Our wording has changed/)).toBeNull();
    expect((consentBox() as HTMLInputElement).checked).toBe(true);
  });

  it('names the assistant basket in the consent text', () => {
    expect(messages.account.food['consent-2']).toBe(
      'I agree that you keep my food preferences to point out foods I may want to avoid while I shop here and, when I ask the shopping assistant to plan a basket, to leave those foods out. Sellers never see them, and I can change or delete them at any time.',
    );
  });

  it('deletes in one click', async () => {
    answers['GET customers/me/food-preferences'] = SAVED;
    answers['DELETE customers/me/food-preferences'] = NOT_SAVED;
    await draw();
    fireEvent.click(await screen.findByRole('button', { name: /Delete my food preferences/ }));

    const done = await screen.findByText('Your food preferences are deleted.');
    await waitFor(() => expect(document.activeElement).toBe(done.parentElement));
    expect(writes().map(([, init]) => init?.method)).toEqual(['DELETE']);
    expect(screen.queryByRole('button', { name: /Delete my food preferences/ })).toBeNull();
    expect((consentBox() as HTMLInputElement).checked).toBe(false);
  });

  it('offers only delete when the list of words could not be read', async () => {
    answers['GET customers/me/food-preferences'] = SAVED;
    await draw(null);

    await screen.findByText(/The list of allergens and diets is not available/);
    expect(screen.queryByText('Allergens')).toBeNull();
    expect(screen.getByRole('button', { name: /Delete my food preferences/ })).toBeTruthy();
  });

  it('keeps nothing in the sample store', async () => {
    await draw(SAMPLE_FOOD_VOCABULARY, false);
    await screen.findByText(/This is a preview store/);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegetarian' }));
    fireEvent.click(consentBox());
    fireEvent.click(saveButton());

    expect(await screen.findByText('Preview only: nothing was saved.')).toBeTruthy();
    expect(writes()).toEqual([]);
  });
});
