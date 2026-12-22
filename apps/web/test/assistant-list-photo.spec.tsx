// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import {
  AssistantWidget,
  type PhotoApi,
  type WidgetApi,
} from '../src/assistant/assistant-widget.tsx';
import {
  PREVIEW_HEADER,
  storefrontReadOf,
  type AssistantSetup,
  type SendResult,
  type sendMessage,
} from '../src/assistant/assistant.ts';
import {
  keptLines,
  lineText,
  listMessage,
  listPhotoRefusalOf,
  listPhotoSize,
  readListOf,
  readListPhoto,
  shrinkListPhoto,
  type ListPhotoResult,
  type ReadList,
} from '../src/assistant/list-photo.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => null,
}));

const SETUP: AssistantSetup = {
  chatUrl: 'https://api.example.test/assistant',
  guestsAllowed: true,
  welcomeText: null,
  supportEmail: 'help@example.test',
  retentionDays: 30,
  csrfToken: null,
  quickPrompts: [],
  preview: false,
  listPhoto: true,
};

const LIST: ReadList = {
  lines: [
    { text: 'rice', quantity: 2, unit: 'kg', unsure: false },
    { text: 'milk', quantity: null, unit: null, unsure: false },
    { text: 'dates', quantity: 1, unit: null, unsure: true },
  ],
  truncated: false,
};

describe('the list photo client', () => {
  it('reads the server answer field by field', () => {
    expect(
      readListOf({
        items: [
          { text: 'rice', quantity: 2, unit: 'kg', confidence: 'high' },
          { text: 'milk', quantity: null, unit: 'l', confidence: 'low' },
          { text: '', quantity: 1, unit: null, confidence: 'high' },
          { text: 'tea', quantity: 5000, unit: 'g', confidence: 'odd' },
          'not a line',
        ],
        truncated: true,
      }),
    ).toEqual({
      lines: [
        { text: 'rice', quantity: 2, unit: 'kg', unsure: false },
        { text: 'milk', quantity: null, unit: null, unsure: true },
        { text: 'tea', quantity: null, unit: null, unsure: true },
      ],
      truncated: true,
    });
    expect(readListOf({ items: 'x', truncated: false })).toBeNull();
    expect(readListOf({ items: [] })).toBeNull();
    expect(
      readListOf({
        items: Array.from({ length: 60 }, (_, at) => ({ text: `p${at}`, confidence: 'high' })),
        truncated: false,
      })?.lines,
    ).toHaveLength(40);
  });

  it('words each refusal the API sends', () => {
    expect(listPhotoRefusalOf(403, 'assistant.photo-off', null)).toEqual({ kind: 'photo-off' });
    expect(listPhotoRefusalOf(422, 'assistant.photo-unreadable', null)).toEqual({
      kind: 'unreadable',
    });
    expect(listPhotoRefusalOf(422, 'assistant.photo-empty', null)).toEqual({ kind: 'empty' });
    expect(listPhotoRefusalOf(422, 'file.too-small', null)).toEqual({ kind: 'file' });
    expect(listPhotoRefusalOf(415, undefined, null)).toEqual({ kind: 'file' });
    expect(listPhotoRefusalOf(429, 'request.throttled', '120')).toEqual({
      kind: 'limit',
      retryAfterSeconds: 120,
    });
    expect(listPhotoRefusalOf(429, 'file.busy', null)).toEqual({
      kind: 'limit',
      retryAfterSeconds: 60,
    });
    expect(listPhotoRefusalOf(403, 'assistant.off', null)).toEqual({ kind: 'off' });
    expect(listPhotoRefusalOf(503, 'assistant.paused', null)).toEqual({ kind: 'unavailable' });
  });

  it('builds the message from the kept lines only', () => {
    expect(lineText(LIST.lines[0]!)).toBe('2 kg rice');
    expect(lineText(LIST.lines[2]!)).toBe('1 dates');
    expect(keptLines(['  2 kg  rice ', '', 'milk;\nfresh', 'MILK; FRESH', 'tea'])).toEqual([
      '2 kg rice',
      'milk fresh',
      'tea',
    ]);
    expect(listMessage('Find:', ['rice', 'tea'])).toBe('Find: rice; tea');
  });

  it('refuses a file that is not a photo, or too large, before drawing it', async () => {
    expect(await shrinkListPhoto(new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }))).toEqual(
      {
        kind: 'refused',
        reason: 'type',
      },
    );
    const big = new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'a.jpg', { type: 'image/jpeg' });
    expect(await shrinkListPhoto(big)).toEqual({ kind: 'refused', reason: 'too-large' });
  });

  it('scales the longest side to 1568 px and never up', () => {
    expect(listPhotoSize(4032, 3024)).toEqual({ width: 1568, height: 1176 });
    expect(listPhotoSize(800, 1200)).toEqual({ width: 800, height: 1200 });
  });

  it('posts the photo once, with the CSRF token, visitor and preview header', async () => {
    const fetcher = vi.fn(() =>
      Promise.resolve(
        Response.json({
          items: [{ text: 'rice', quantity: null, unit: null, confidence: 'high' }],
          truncated: false,
        }),
      ),
    );
    const result = await readListPhoto(
      { ...SETUP, csrfToken: 'csrf-1' },
      'QUJD',
      'visitor-0123456789ab',
      new AbortController().signal,
      fetcher,
      'ap1.token',
    );
    expect(result).toEqual({
      ok: true,
      list: {
        lines: [{ text: 'rice', quantity: null, unit: null, unsure: false }],
        truncated: false,
      },
    });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.test/assistant/list-photos');
    expect(init.method).toBe('POST');
    expect(init.cache).toBe('no-store');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-1');
    expect(headers[PREVIEW_HEADER]).toBe('ap1.token');
    expect(JSON.parse(init.body as string)).toEqual({
      data: 'QUJD',
      visitor: 'visitor-0123456789ab',
    });
  });

  it('turns a network failure or a strange answer into an error', async () => {
    const down = vi.fn(() => Promise.reject(new Error('offline')));
    const signal = new AbortController().signal;
    expect(
      await readListPhoto(SETUP, 'QUJD', null, signal, down as unknown as typeof fetch),
    ).toEqual({ ok: false, refusal: { kind: 'error' } });
    const odd = vi.fn(() => Promise.resolve(Response.json({ lines: [] })));
    expect(
      await readListPhoto(SETUP, 'QUJD', null, signal, odd as unknown as typeof fetch),
    ).toEqual({ ok: false, refusal: { kind: 'error' } });
  });

  it('reads the storefront switch, off when the API does not send it', () => {
    const on = {
      enabled: true,
      guestsAllowed: true,
      welcomeText: null,
      retentionDays: null,
      quickPrompts: [],
      preview: false,
    };
    expect(storefrontReadOf(on)?.listPhoto).toBe(false);
    expect(storefrontReadOf({ ...on, listPhoto: true })?.listPhoto).toBe(true);
    expect(storefrontReadOf({ ...on, listPhoto: 'yes' })?.listPhoto).toBe(false);
  });
});

const NO_API: WidgetApi = {
  list: vi.fn(),
  read: vi.fn(),
  remove: vi.fn(),
  feedback: vi.fn(),
};

const replied = (text: string): SendResult => ({
  ok: true,
  reply: {
    conversationId: 'c',
    sentences: [text],
    products: [],
    sellers: [],
    pages: [],
    cartActions: [],
    carts: [],
    baskets: [],
    services: [],
    support: false,
    notices: [],
  },
});

function renderWidget(
  photo: PhotoApi,
  options: { setup?: AssistantSetup; send?: typeof sendMessage } = {},
) {
  const send = options.send ?? vi.fn(() => Promise.resolve(replied('Here is a basket.')));
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider initialCustomer={null}>
        <AssistantWidget setup={options.setup ?? SETUP} send={send} api={NO_API} photo={photo} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ask the assistant' }));
  return send;
}

const photoApi = (answer: ListPhotoResult) => ({
  shrink: vi.fn<PhotoApi['shrink']>(() => Promise.resolve({ kind: 'ok', data: 'QUJD' })),
  read: vi.fn<PhotoApi['read']>(() => Promise.resolve(answer)),
});

async function pick() {
  const input = document.querySelector<HTMLInputElement>('[data-as=photo-input]')!;
  const file = new File(['x'], 'list.jpg', { type: 'image/jpeg' });
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
    await Promise.resolve();
  });
}

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('the list photo in the widget', () => {
  it('shows no camera button while the storefront has the photo off', () => {
    renderWidget(photoApi({ ok: true, list: LIST }), { setup: { ...SETUP, listPhoto: false } });
    expect(screen.queryByRole('button', { name: 'Send a photo of your shopping list' })).toBeNull();
    expect(document.querySelector('[data-as=photo-input]')).toBeNull();
  });

  it('reads the photo, lets the buyer fix the lines and sends them as one message', async () => {
    const photo = photoApi({ ok: true, list: LIST });
    const send = renderWidget(photo);
    expect(screen.getByRole('button', { name: 'Send a photo of your shopping list' })).toBeTruthy();
    await pick();
    const check = await screen.findByRole('group', { name: 'This is how I read your list' });
    expect(photo.shrink).toHaveBeenCalledTimes(1);
    expect(photo.read.mock.calls[0]?.[1]).toBe('QUJD');
    expect(screen.getByText('Photo of my shopping list')).toBeTruthy();
    expect(within(check).getByLabelText<HTMLInputElement>('Line 1').value).toBe('2 kg rice');
    expect(within(check).getByText('Not sure')).toBeTruthy();
    expect(within(check).getByText(/I was not sure of 1 line\./)).toBeTruthy();
    // The buyer corrects line 3, which drops its "not sure", removes milk and adds a line.
    fireEvent.change(within(check).getByLabelText('Line 3'), { target: { value: '1 kg dates' } });
    expect(within(check).queryByText('Not sure')).toBeNull();
    fireEvent.click(within(check).getByRole('button', { name: 'Remove line 2' }));
    fireEvent.click(within(check).getByRole('button', { name: 'Add a line' }));
    fireEvent.change(within(check).getByLabelText('Line 3'), { target: { value: 'tea' } });
    await act(async () => {
      fireEvent.click(within(check).getByRole('button', { name: 'Find these 3 products' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect((send as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]?.[2]).toBe(
      'Please find these products from my shopping list: 2 kg rice; 1 kg dates; tea',
    );
    expect(await screen.findByText('Here is a basket.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'This is how I read your list' })).toBeNull();
    expect(screen.getByText('List closed. Your photo was not kept.')).toBeTruthy();
  });

  it('sends nothing when the buyer closes the list', async () => {
    const send = renderWidget(photoApi({ ok: true, list: LIST }));
    await pick();
    await screen.findByRole('group', { name: 'This is how I read your list' });
    fireEvent.click(screen.getByRole('button', { name: 'Close list' }));
    expect(screen.queryByRole('group', { name: 'This is how I read your list' })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('says why a photo gave no list, and hides the button when the server has it off', async () => {
    const empty = photoApi({ ok: false, refusal: { kind: 'empty' } });
    renderWidget(empty);
    await pick();
    expect(await screen.findByText(/I found no shopping list in that photo/)).toBeTruthy();
    cleanup();
    renderWidget(photoApi({ ok: false, refusal: { kind: 'photo-off' } }));
    await pick();
    expect(await screen.findByText(/Reading photos is not available right now/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send a photo of your shopping list' })).toBeNull();
  });

  it('never sends a photo the browser could not shrink', async () => {
    const photo = {
      shrink: vi.fn(() =>
        Promise.resolve({ kind: 'refused' as const, reason: 'too-large' as const }),
      ),
      read: vi.fn(),
    };
    renderWidget(photo);
    await pick();
    expect(await screen.findByText(/This photo is too large/)).toBeTruthy();
    expect(photo.read).not.toHaveBeenCalled();
  });

  it('shows the limit banner when the hourly photo limit is reached', async () => {
    renderWidget(photoApi({ ok: false, refusal: { kind: 'limit', retryAfterSeconds: 60 } }));
    await pick();
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', {
          name: 'Send a photo of your shopping list',
        }).disabled,
      ).toBe(true),
    );
  });

  it('clears the file input at once, so the page keeps no hold on the photo', async () => {
    // The shrinking never finishes: the input must be cleared before anything is awaited.
    const photo = {
      shrink: vi.fn<PhotoApi['shrink']>(() => new Promise(() => undefined)),
      read: vi.fn<PhotoApi['read']>(),
    };
    renderWidget(photo);
    const input = document.querySelector<HTMLInputElement>('[data-as=photo-input]')!;
    let cleared = false;
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: () => '',
      set: (value: string) => {
        if (value === '') cleared = true;
      },
    });
    await pick();
    expect(cleared).toBe(true);
    expect(photo.read).not.toHaveBeenCalled();
  });

  it('stops Add a line at 40 lines, and holds back a list over 1000 characters', async () => {
    const long: ReadList = {
      lines: Array.from({ length: 40 }, (_, at) => ({
        text: `product number ${at} ${'x'.repeat(10)}`,
        quantity: null,
        unit: null,
        unsure: false,
      })),
      truncated: true,
    };
    renderWidget(photoApi({ ok: true, list: long }));
    await pick();
    const check = await screen.findByRole('group', { name: 'This is how I read your list' });
    expect(within(check).queryByRole('button', { name: 'Add a line' })).toBeNull();
    expect(within(check).getByText('Only the first 40 lines were read.')).toBeTruthy();
    expect(within(check).getByText(/too long for one message/)).toBeTruthy();
    expect(
      within(check).getByRole<HTMLButtonElement>('button', { name: 'Find these 40 products' })
        .disabled,
    ).toBe(true);
    // Removing lines brings it under the limit; focus moves to the next line.
    for (let n = 0; n < 15; n += 1) {
      fireEvent.click(within(check).getByRole('button', { name: 'Remove line 1' }));
    }
    await waitFor(() =>
      expect(document.activeElement).toBe(within(check).getByLabelText('Line 1')),
    );
    expect(within(check).queryByText(/too long for one message/)).toBeNull();
    expect(within(check).getByRole('button', { name: 'Add a line' })).toBeTruthy();
    expect(within(check).getByLabelText('Line 1').getAttribute('dir')).toBe('auto');
    // Removing the last line moves focus to the one before it.
    fireEvent.click(within(check).getByRole('button', { name: 'Remove line 25' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(within(check).getByLabelText('Line 24')),
    );
    expect(
      within(check).getByRole<HTMLButtonElement>('button', { name: 'Find these 24 products' })
        .disabled,
    ).toBe(false);
  });
});
