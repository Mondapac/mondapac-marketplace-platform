// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { productFoodOf, type ProductFoodRead } from '../src/product/food-facts.ts';
import { FOOD_REPORT_REASONS } from '../src/product/food-report-api.ts';
import type { FoodNames } from '../src/product/food-section.tsx';
import { ProductPage } from '../src/product/product-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadProduct } from '../src/storefront/source.ts';

// "Report a mistake" under the Food and nutrition details (DA4; API catalog.report-diet-mistake):
// guests get a sign-in link, a signed-in buyer one reason and a POST through the relay with the
// session's CSRF token; each refusal has its own words; no fact, no button.

const NAMES: FoodNames = { allergens: { milk: 'Milk' }, diets: {} };
const FACTS = {
  recorded: true,
  reviewed: true,
  contains: ['milk'],
  mayContain: [],
  statementComplete: false,
  freeFrom: [],
  diets: [],
};
const OFFERS = ['whole-chicken', 'whole-chicken:mt-gravatt', 'whole-chicken:logan-road'];

const shown = (facts: unknown, panel: unknown = null): ProductFoodRead =>
  productFoodOf(
    {
      shown: true,
      offers: OFFERS.map((offerId) => ({ offerId, productId: 'whole-chicken', facts })),
      products: panel === null ? [] : [{ productId: 'whole-chicken', panel }],
    },
    'whole-chicken',
    OFFERS,
  );

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };
let answers: Record<string, Answer>;
const fetchDefault = (url: string, init?: RequestInit) => {
  const path = String(url).replace(/^\/api\//, '');
  const answer = answers[`${init?.method ?? 'GET'} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(answer.body ?? {}), {
      status: answer.status,
      headers: { 'content-type': 'application/json', ...answer.headers },
    }),
  );
};
const fetchMock = vi.fn(fetchDefault);

const SESSION = {
  status: 200,
  body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
};

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 1000px'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  answers = {
    'GET identity/customer/session': SESSION,
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
  };
  forgetCsrfToken();
  fetchMock.mockImplementation(fetchDefault);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

async function renderPage(food: ProductFoodRead) {
  const product = (await loadProduct('whole-chicken'))!;
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <ProductPage product={product} category={undefined} food={food} foodNames={NAMES} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const section = () => document.getElementById('food') as HTMLElement;
const reports = () =>
  fetchMock.mock.calls.filter(([url]) => String(url) === '/api/catalog/food-facts/reports');

async function openForm() {
  fireEvent.click(await within(section()).findByRole('button', { name: 'Report a mistake' }));
  return within(section()).getByRole('group', { name: 'What is wrong?' });
}

async function sendReason(label: string) {
  const form = await openForm();
  fireEvent.click(within(form).getByLabelText(label));
  fireEvent.click(within(form).getByRole('button', { name: 'Send report' }));
}

describe('Report a mistake', () => {
  it('lets the relay pass the POST of that exact path only', () => {
    const ID = '0b6c3f0e-3c1f-4a4e-9a51-6e0f3a1d2b7c';
    expect(isSessionPathAllowed('POST', ['catalog', 'food-facts', 'reports'])).toBe(true);
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
      expect(isSessionPathAllowed(method, ['catalog', 'food-facts', 'reports'])).toBe(false);
    }
    expect(isSessionPathAllowed('POST', ['catalog', 'food-facts', 'reports', ID])).toBe(false);
    expect(isSessionPathAllowed('POST', ['catalog', 'food-facts'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['catalog', 'food-facts', 'reports', ''])).toBe(false);
  });

  it('offers exactly the reasons of the API, in its order, each with words', () => {
    const api = readFileSync(
      path.join(__dirname, '../../api/src/modules/catalog/domain/diet-report.ts'),
      'utf8',
    );
    const list = /DIET_REPORT_REASONS = \[([^\]]*)\]/.exec(api)?.[1] ?? '';
    const codes = [...list.matchAll(/'([a-z-]+)'/g)].map((match) => match[1]);
    expect(codes.length).toBeGreaterThan(0);
    expect([...FOOD_REPORT_REASONS]).toEqual(codes);
    const words = messages.product.food['report-reason'] as Record<string, string>;
    expect(Object.keys(words).sort()).toEqual([...codes].sort());
  });

  it('offers a guest a sign-in link, never the form', async () => {
    answers['GET identity/customer/session'] = { status: 401, body: { code: 'session.invalid' } };
    await renderPage(shown(FACTS));
    const link = await within(section()).findByRole('link', { name: 'Sign in to report it' });
    expect(link.getAttribute('href')).toBe('/account');
    expect(within(section()).queryByRole('button', { name: 'Report a mistake' })).toBeNull();
  });

  it('sends the product and the one reason with the CSRF token, then says thanks', async () => {
    answers['POST catalog/food-facts/reports'] = { status: 200, body: { reported: true } };
    await renderPage(shown(FACTS));
    const form = await openForm();
    // Every reason the API takes, with words, in its order.
    const labels = within(form)
      .getAllByRole('radio')
      .map((radio) => (radio as HTMLInputElement).value);
    expect(labels).toEqual([...FOOD_REPORT_REASONS]);
    fireEvent.click(within(form).getByLabelText('An allergen is missing'));
    fireEvent.click(within(form).getByRole('button', { name: 'Send report' }));
    await within(section()).findByText('Thanks. Our team will check these details.');
    expect(reports()).toHaveLength(1);
    const [, init] = reports()[0]!;
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      productId: 'whole-chicken',
      reason: 'allergen-not-listed',
    });
    expect((init?.headers as Record<string, string>)['x-csrf-token']).toBe('csrf-1');
    expect(within(section()).queryByRole('group', { name: 'What is wrong?' })).toBeNull();
  });

  it('asks for a reason before sending anything', async () => {
    await renderPage(shown(FACTS));
    const form = await openForm();
    fireEvent.click(within(form).getByRole('button', { name: 'Send report' }));
    expect(within(section()).getByRole('alert').textContent).toBe('Choose what is wrong first.');
    expect(reports()).toHaveLength(0);
  });

  it.each([
    [
      { status: 429, body: { code: 'catalog.diet-report-limit' } },
      'You have sent many reports today. Try again later.',
    ],
    [
      { status: 404, body: { code: 'catalog.food-data-off' } },
      "These details can't be reported right now.",
    ],
    [
      { status: 404, body: { code: 'catalog.product-not-found' } },
      "These details can't be reported right now.",
    ],
    [
      { status: 409, body: { code: 'conflict.retry' } },
      'We could not send that. Try again in a moment.',
    ],
    [{ status: 500, body: {} }, 'We could not send that. Try again in a moment.'],
    [{ status: 200, body: { reported: 'yes' } }, 'We could not send that. Try again in a moment.'],
  ])('words the answer %j', async (answer, words) => {
    answers['POST catalog/food-facts/reports'] = answer;
    await renderPage(shown(FACTS));
    await sendReason('The nutrition values are wrong');
    const alert = await within(section()).findByRole('alert');
    expect(alert.textContent).toBe(words);
    // The form stays, so the buyer can try again.
    expect(within(section()).getByRole('group', { name: 'What is wrong?' })).toBeTruthy();
  });

  it('sends a buyer whose session ended to sign in', async () => {
    answers['POST catalog/food-facts/reports'] = {
      status: 401,
      body: { code: 'session.invalid' },
    };
    await renderPage(shown(FACTS));
    await sendReason('Something else');
    const alert = await within(section()).findByRole('alert');
    expect(alert.textContent).toContain('Your session has ended.');
    expect(within(alert).getByRole('link', { name: 'Sign in to report it' })).toBeTruthy();
  });

  it('closes the form on Cancel without sending, focus back on the opener', async () => {
    await renderPage(shown(FACTS));
    const form = await openForm();
    // Opening moves focus into the form (the opener has gone).
    await waitFor(() => expect(document.activeElement?.textContent).toBe('What is wrong?'));
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    const opener = within(section()).getByRole('button', { name: 'Report a mistake' });
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(reports()).toHaveLength(0);
  });

  it('sends once, however often Send is pressed, and focuses the thanks', async () => {
    let finish: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => Promise.resolve(new Response('{}')));
    await renderPage(shown(FACTS));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (String(url) === '/api/catalog/food-facts/reports') {
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      }
      const path = String(url).replace(/^\/api\//, '');
      const answer = answers[`${init?.method ?? 'GET'} ${path}`] ?? { status: 404, body: {} };
      return Promise.resolve(new Response(JSON.stringify(answer.body ?? {}), answer));
    });
    const form = await openForm();
    fireEvent.click(within(form).getByLabelText('Something else'));
    const send = within(form).getByRole('button', { name: 'Send report' });
    fireEvent.click(send);
    await within(form).findByRole('button', { name: 'Sending…' });
    fireEvent.click(within(form).getByRole('button', { name: 'Sending…' }));
    fireEvent.submit(form.closest('form')!);
    expect(reports()).toHaveLength(1);
    await act(async () => {
      finish(Response.json({ reported: true }));
      await Promise.resolve();
    });
    const thanks = await within(section()).findByText('Thanks. Our team will check these details.');
    await waitFor(() => expect(document.activeElement).toBe(thanks));
    expect(reports()).toHaveLength(1);
  });

  it('words a refused body as a failure', async () => {
    answers['POST catalog/food-facts/reports'] = {
      status: 400,
      body: { code: 'validation.failed', details: { fields: [{ path: 'reason', code: 'value' }] } },
    };
    await renderPage(shown(FACTS));
    await sendReason('Something else');
    expect((await within(section()).findByRole('alert')).textContent).toBe(
      'We could not send that. Try again in a moment.',
    );
  });

  it('reads a new CSRF token once when the old one was refused, then sends again', async () => {
    let first = true;
    answers['POST catalog/food-facts/reports'] = { status: 200, body: { reported: true } };
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (String(url) === '/api/catalog/food-facts/reports' && first) {
        first = false;
        return Promise.resolve(Response.json({ code: 'request.csrf' }, { status: 403 }));
      }
      return fetchDefault(url, init);
    });
    await renderPage(shown(FACTS));
    await sendReason('Something else');
    await within(section()).findByText('Thanks. Our team will check these details.');
    expect(reports()).toHaveLength(2);
  });

  it('words a CSRF refusal that repeats as a failure', async () => {
    answers['POST catalog/food-facts/reports'] = { status: 403, body: { code: 'request.csrf' } };
    await renderPage(shown(FACTS));
    await sendReason('Something else');
    expect((await within(section()).findByRole('alert')).textContent).toBe(
      'We could not send that. Try again in a moment.',
    );
  });

  it('shows no report while nothing is recorded and there is no panel', async () => {
    await renderPage(shown({ recorded: false }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes('identity/customer/session')),
      ).toBe(true),
    );
    expect(within(section()).queryByText('Something wrong in these details?')).toBeNull();
  });

  it('offers it when only the panel is recorded', async () => {
    await renderPage(
      shown(
        { recorded: false },
        { basis: 'per-100g', servingSize: null, nutrition: { energy: 790 }, ingredients: null },
      ),
    );
    expect(await within(section()).findByRole('button', { name: 'Report a mistake' })).toBeTruthy();
  });

  it('shows no report while the facts cannot be read', async () => {
    await renderPage({ kind: 'unavailable' });
    expect(within(section()).queryByText('Something wrong in these details?')).toBeNull();
  });
});
