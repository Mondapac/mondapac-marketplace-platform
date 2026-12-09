// @vitest-environment jsdom
import { HelpButton, HelpProvider } from '@mondapac/ui';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { ApiResult } from '../api/client.ts';

let path = '/offers';
vi.mock('next/navigation', () => ({ usePathname: () => path }));
const callApi = vi.fn<(...args: unknown[]) => Promise<ApiResult<unknown>>>();
vi.mock('../api/client.ts', () => ({ callApi: (...args: unknown[]) => callApi(...args) }));

import {
  assistantOnPage,
  messagesLeft,
  newConversationId,
  noticeKey,
  offersAssistant,
  showsAssistantButton,
  sendable,
  stateAfterFailure,
  showsToday,
  todayRows,
} from './assistant-logic.ts';
import {
  SellerAssistantButton,
  SellerAssistantPanel,
  SellerAssistantProvider,
  isToggleKey,
} from './seller-assistant.tsx';

const USAGE = { messagesUsed: 180, messagesPerMonth: 300, resetsOn: '2027-01-01' };
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const fail = (status: number, code: string): ApiResult<never> => ({
  ok: false,
  failure: { status, code },
});
const status = (state: string, usage: typeof USAGE | null = USAGE) =>
  ok({ state, usage, features: ['price-list'], retentionDays: 30 });

function mount(enabled = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <HelpProvider>
        <SellerAssistantProvider enabled={enabled}>
          <HelpButton label="Help" />
          <SellerAssistantButton />
          <SellerAssistantPanel csrfToken="csrf-1" supportEmail="support@example.com" />
        </SellerAssistantProvider>
      </HelpProvider>
    </NextIntlClientProvider>,
  );
}
const openPanel = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Assistant' }));
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  return screen.getByRole('dialog', { name: 'Assistant' });
};

beforeEach(() => {
  path = '/offers';
  callApi.mockReset();
});
afterEach(() => cleanup());

describe('the seller assistant logic', () => {
  it('is on the Products, Offers, Add offer and Offer pages only', () => {
    expect(assistantOnPage('/products')).toBe(true);
    expect(assistantOnPage('/offers/')).toBe(true);
    expect(assistantOnPage('/offers/new')).toBe(true);
    expect(assistantOnPage('/offers/0190a000-0000-7000-8000-000000000001/prices')).toBe(true);
    expect(assistantOnPage('/products/new')).toBe(false);
    expect(assistantOnPage('/orders')).toBe(false);
    expect(assistantOnPage('/')).toBe(false);
  });

  it('is offered to an approved seller member holding the permission only', () => {
    expect(offersAssistant('approved', ['assistant.seller-assistant.use'])).toBe(true);
    expect(offersAssistant('approved', ['catalog.own-product.view'])).toBe(false);
    expect(offersAssistant('submitted', ['assistant.seller-assistant.use'])).toBe(false);
  });

  it('shows no button while the assistant is off or its state cannot be read (Hadi)', () => {
    expect(showsAssistantButton(null)).toBe(false);
    expect(showsAssistantButton({ state: 'off' })).toBe(false);
    for (const state of ['available', 'not-in-plan', 'paused', 'limit-reached']) {
      expect(showsAssistantButton({ state })).toBe(true);
    }
  });

  it('counts what is left, takes a sendable message and maps refusals to states', () => {
    expect(messagesLeft(USAGE)).toBe(120);
    expect(messagesLeft({ ...USAGE, messagesUsed: 400 })).toBe(0);
    expect(sendable('  hi ')).toBe('hi');
    expect(sendable('   ')).toBeNull();
    expect(sendable('x'.repeat(1001))).toBeNull();
    expect(stateAfterFailure('assistant.limit-reached')).toBe('limit-reached');
    expect(stateAfterFailure('assistant.not-in-plan')).toBe('not-in-plan');
    expect(stateAfterFailure('access.acting-as-refused')).toBe('off');
    expect(stateAfterFailure('request.throttled')).toBeNull();
    expect(noticeKey('unavailable')).toBe('unavailable');
    expect(noticeKey('cart-sign-in')).toBe('other');
    expect(newConversationId(0)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(
      isToggleKey({ key: 'j', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }),
    ).toBe(true);
    expect(
      isToggleKey({ key: 'j', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }),
    ).toBe(false);
  });
});

describe('the seller assistant panel', () => {
  it('shows no button off its pages or without the permission', () => {
    path = '/orders';
    mount();
    expect(screen.queryByRole('button', { name: 'Assistant' })).toBeNull();
    cleanup();
    path = '/offers';
    mount(false);
    expect(screen.queryByRole('button', { name: 'Assistant' })).toBeNull();
  });

  it('opens with the month usage and suggested questions, and closes with Escape', async () => {
    callApi.mockResolvedValueOnce(status('available'));
    mount();
    const panel = await openPanel();
    expect(callApi).toHaveBeenCalledWith('GET', 'assistant/own/seller-assistant');
    expect(panel.textContent).toContain('120 of 300 messages left this month');
    expect(panel.textContent).toContain('Nothing saves until you press Save.');
    expect(screen.getByRole('button', { name: "Why isn't my offer live yet?" })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sends a message with the CSRF token and shows the checked answer and notices', async () => {
    callApi.mockResolvedValueOnce(status('available'));
    mount();
    await openPanel();
    callApi.mockResolvedValueOnce(
      ok({
        conversationId: 'c',
        sentences: ['Open the Offer to see why.', 'It waits for review.'],
        notices: ['see-cards'],
        usage: { ...USAGE, messagesUsed: 181 },
      }),
    );
    fireEvent.change(screen.getByLabelText('Message to the assistant'), {
      target: { value: '  where is my offer? ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Open the Offer to see why. It waits for review.');
    const [method, url, body, csrf] = callApi.mock.calls[1]!;
    expect([method, url, csrf]).toEqual([
      'POST',
      'assistant/own/seller-assistant/messages',
      'csrf-1',
    ]);
    expect((body as { text: string }).text).toBe('where is my offer?');
    expect(screen.getByText('Check the details on the page itself.')).toBeTruthy();
    expect(screen.getByText('119 of 300 messages left this month')).toBeTruthy();
  });

  it("asks the seller's own Continue for a large bulk edit, then links its review page", async () => {
    callApi.mockResolvedValueOnce(status('available'));
    mount();
    await openPanel();
    const change = { field: 'price', op: 'multiply', factor: '1.1' };
    callApi.mockResolvedValueOnce(
      ok({
        conversationId: 'c',
        sentences: ['This changes 350 offers.'],
        notices: [],
        usage: { ...USAGE, messagesUsed: 181 },
        changeSet: null,
        confirmBulkEdit: { search: { text: 'rice', status: null }, offers: 350, change },
      }),
    );
    fireEvent.change(screen.getByLabelText('Message to the assistant'), {
      target: { value: 'rice 10% up' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('This changes 350 offers. Continue?');
    callApi.mockResolvedValueOnce(fail(409, 'assistant.bulk-edit-offers-changed'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('More offers match now than before. Ask again to see the new count.');
    callApi.mockResolvedValueOnce(
      ok({
        changeSetId: 'set-1',
        field: 'price',
        search: { text: 'rice', status: null },
        offers: 350,
        rows: 360,
        unchanged: 0,
        withheld: 0,
        outOfRange: 2,
        skipped: 1,
        allLocations: false,
        expiresAt: '2099-01-01T00:00:00Z',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const link = await screen.findByRole('link', { name: 'Review suggestions' });
    expect(link.getAttribute('href')).toBe('/offers/bulk-edit?changeSet=set-1');
    expect(screen.getByText('360 new prices are ready for 350 offers.')).toBeTruthy();
    expect(screen.getByText('3 sizes were left out. The review page says why.')).toBeTruthy();
    const [method, url, body] = callApi.mock.calls.at(-1)!;
    expect([method, url]).toEqual([
      'POST',
      'assistant/own/seller-assistant/change-sets/bulk-edits',
    ]);
    const sent = body as Record<string, unknown>;
    expect(typeof sent['conversationId']).toBe('string');
    expect({ ...sent, conversationId: null }).toEqual({
      conversationId: null,
      text: 'rice',
      status: null,
      change,
      offers: 350,
    });
  });

  it('keeps the conversation but takes no message once the month is used up', async () => {
    callApi.mockResolvedValueOnce(status('available'));
    mount();
    await openPanel();
    callApi.mockResolvedValueOnce(fail(429, 'assistant.limit-reached'));
    fireEvent.click(screen.getByRole('button', { name: "Why isn't my offer live yet?" }));
    await screen.findByText("This month's messages are used");
    expect(screen.getByText("Why isn't my offer live yet?")).toBeTruthy();
    expect(screen.queryByLabelText('Message to the assistant')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Contact us about your plan' }).getAttribute('href'),
    ).toBe('mailto:support@example.com');
  });

  it('says a plan without the assistant, and an off assistant, without a message box', async () => {
    callApi.mockResolvedValueOnce(status('not-in-plan', null));
    mount();
    const panel = await openPanel();
    expect(panel.textContent).toContain('Available on higher plans');
    expect(screen.queryByLabelText('Message to the assistant')).toBeNull();
    cleanup();
    callApi.mockResolvedValueOnce(fail(403, 'access.denied'));
    mount();
    expect((await openPanel()).textContent).toContain('Assistant is off');
  });

  it('never stays open with Help, and toggles with Ctrl+J', async () => {
    callApi.mockResolvedValue(status('available'));
    mount();
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(screen.queryByRole('dialog', { name: 'Assistant' })).toBeNull();
    act(() => {
      fireEvent.keyDown(document, { key: 'j', ctrlKey: true });
    });
    expect(screen.getByRole('dialog', { name: 'Assistant' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Help' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
    act(() => {
      fireEvent.keyDown(document, { key: 'j', ctrlKey: true });
    });
    expect(screen.queryByRole('dialog', { name: 'Assistant' })).toBeNull();
  });
});

describe('the Today card', () => {
  const TODAY = {
    offers: { drafts: 5, inReview: 0, changesNeeded: 1, badgePaused: 2, capped: false },
    stock: { low: 4, out: 12, capped: true },
    asOf: '2026-12-09T09:00:00Z',
  };
  const withToday = (answer: ApiResult<unknown>) =>
    callApi.mockImplementation((_method, apiPath) =>
      Promise.resolve(
        apiPath === 'assistant/own/seller-assistant/today'
          ? answer
          : ok({
              state: 'available',
              usage: USAGE,
              features: ['price-list', 'today'],
              retentionDays: 30,
            }),
      ),
    );

  it('lists only the rows with something to do, in the design order', () => {
    expect(todayRows(TODAY).map((row) => [row.key, row.count, row.capped])).toEqual([
      ['badge-paused', 2, false],
      ['out-of-stock', 12, true],
      ['changes-needed', 1, false],
      ['low-stock', 4, true],
      ['drafts', 5, false],
    ]);
    expect(todayRows({ offers: null, stock: null, asOf: '' })).toEqual([]);
  });

  it('is asked for only when the plan has the feature and the panel works', () => {
    const base = { usage: null, retentionDays: 30 };
    expect(showsToday({ ...base, state: 'available', features: ['today'] })).toBe(true);
    expect(showsToday({ ...base, state: 'available', features: ['price-list'] })).toBe(false);
    expect(showsToday({ ...base, state: 'off', features: ['today'] })).toBe(false);
    expect(showsToday({ ...base, state: 'not-in-plan', features: ['today'] })).toBe(false);
    expect(showsToday(null)).toBe(false);
  });

  it('shows the counts at the top of the opened panel, with links where a page exists', async () => {
    withToday(ok(TODAY));
    mount();
    const panel = await openPanel();
    await waitFor(() => expect(screen.queryByText('Checking your offers…')).toBeNull());
    expect(panel.textContent).toContain('Today');
    // Most urgent first, three rows; the rest come with the button, so a short phone panel never
    // cuts a row.
    expect(screen.getByRole('link', { name: /2 offers are off sale/ })).toHaveProperty(
      'href',
      expect.stringContaining('/settings/certificates'),
    );
    expect(screen.getByText('12 or more sizes are out of stock')).toBeTruthy();
    expect(screen.queryByText('4 or more sizes are running low')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(screen.getByText('4 or more sizes are running low')).toBeTruthy();
    expect(screen.getByRole('link', { name: '5 drafts are not submitted yet' })).toHaveProperty(
      'href',
      expect.stringContaining('/offers'),
    );
    expect(callApi).toHaveBeenCalledWith('GET', 'assistant/own/seller-assistant/today');
  });

  it('is not read again for a card that is hidden once a conversation has started', async () => {
    withToday(ok(TODAY));
    mount();
    await openPanel();
    await screen.findByText('12 or more sizes are out of stock');
    const answer = ok({ conversationId: 'c', sentences: ['Hi.'], notices: [], usage: USAGE });
    const before = callApi.getMockImplementation()!;
    callApi.mockImplementation((method, apiPath, ...rest) =>
      apiPath === 'assistant/own/seller-assistant/messages'
        ? Promise.resolve(answer)
        : before(method, apiPath, ...rest),
    );
    const reads = () =>
      callApi.mock.calls.filter((call) => call[1] === 'assistant/own/seller-assistant/today')
        .length;
    expect(reads()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: "Why isn't my offer live yet?" }));
    await waitFor(() => expect(screen.queryByText('Today')).toBeNull());
    expect(reads()).toBe(1);
  });

  it('says nothing needs the seller when every count is zero', async () => {
    withToday(
      ok({
        offers: { drafts: 0, inReview: 0, changesNeeded: 0, badgePaused: 0, capped: false },
        stock: { low: 0, out: 0, capped: false },
        asOf: '',
      }),
    );
    mount();
    await openPanel();
    expect(await screen.findByText('Nothing needs you right now.')).toBeTruthy();
  });

  it('leaves the panel working when the read fails, and can try again', async () => {
    withToday(fail(503, 'assistant.unavailable'));
    mount();
    await openPanel();
    expect(await screen.findByText("Today didn't load.")).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeTruthy();
    withToday(ok(TODAY));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('1 offer needs changes')).toBeTruthy();
  });

  it('is not read when the plan has no today feature', async () => {
    callApi.mockResolvedValue(status('available'));
    mount();
    await openPanel();
    expect(callApi).not.toHaveBeenCalledWith('GET', 'assistant/own/seller-assistant/today');
    expect(screen.queryByText('Today')).toBeNull();
  });
});
