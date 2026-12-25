// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { PreparingAccount } from './preparing-account.tsx';

const call = vi.mocked(callApi);
const missing = { ok: false, failure: { status: 404, code: 'file.not-found' } } as const;
const SLOW = 'This is taking longer than usual';
const text = messages.sellers.preparing;

const show = (supportEmail = 'support@example.com') =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PreparingAccount supportEmail={supportEmail} />
    </NextIntlClientProvider>,
  );
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const visibility = (value: DocumentVisibilityState) =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, value });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  visibility('visible');
  call.mockResolvedValue(missing);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('PreparingAccount', () => {
  it('waits, then opens the page by itself once the file exists', async () => {
    show();
    expect(screen.getByRole('heading', { name: text.title })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(text.body);

    await pass(2_000);
    expect(call.mock.calls[0]?.slice(0, 2)).toEqual(['GET', 'sellers/my-file']);
    expect(router.refresh).not.toHaveBeenCalled();

    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    await pass(2_000);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting through a failed read', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'sellers.unavailable' } });
    show();
    await pass(3_000);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(call.mock.calls.length).toBeGreaterThan(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets the server send a signed-out visitor to sign-in', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    show();
    await pass(1_000);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('says so when it is slow, offers a check and a contact, and still goes on', async () => {
    show();
    await pass(29_000);
    expect(screen.queryByText(SLOW)).toBeNull();
    await pass(1_000);
    expect(screen.getByText(SLOW)).toBeTruthy();
    expect(screen.getByRole('link', { name: text.contact }).getAttribute('href')).toBe(
      `mailto:support@example.com?subject=${encodeURIComponent(text['contact-subject'])}`,
    );

    // One live region, so the change is said once.
    expect(screen.getAllByRole('status')).toHaveLength(1);

    call.mockClear();
    fireEvent.click(screen.getByRole('button', { name: text['check-now'] }));
    await pass(0);
    expect(call).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toContain(text['not-yet']);

    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    await pass(10_000);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('has no contact link without a support address', async () => {
    show('');
    await pass(30_000);
    expect(screen.getByText(SLOW)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('status').textContent).not.toContain('contact us');
  });

  it('does not ask from a hidden tab, and asks at once when it is seen again', async () => {
    visibility('hidden');
    show();
    await pass(5_000);
    expect(call).not.toHaveBeenCalled();

    visibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('asks first after one second, and never twice at a time', async () => {
    call.mockReturnValue(new Promise(() => undefined));
    show();
    await pass(999);
    expect(call).not.toHaveBeenCalled();
    await pass(1);
    expect(call).toHaveBeenCalledTimes(1);
    await pass(6_000);
    expect(call).toHaveBeenCalledTimes(1);
  });

  /** A request without an answer: it ends only when it is given up, as `callApi` then reports. */
  const hangs = () =>
    call.mockImplementation(
      (_method, _path, _body, _csrf, signal) =>
        new Promise((resolve) => {
          signal?.addEventListener('abort', () =>
            resolve({ ok: false, failure: { status: 0, code: 'network' } }),
          );
        }),
    );

  it('gives up a request without an answer and asks again', async () => {
    hangs();
    show();
    await pass(12_000);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('asks at once on Try again, also while a request hangs', async () => {
    hangs();
    show();
    // 30 s: slow. 40 s: the next check of its own has begun.
    await pass(41_000);
    call.mockClear();
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    fireEvent.click(screen.getByRole('button', { name: text['check-now'] }));
    await pass(0);
    expect(call).toHaveBeenCalledTimes(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('says that it is slow only after it has asked', async () => {
    visibility('hidden');
    show();
    await pass(31_000);
    expect(screen.queryByText(SLOW)).toBeNull();
  });

  it('does nothing with an answer that comes after the page has gone', async () => {
    let answer: (value: Awaited<ReturnType<typeof callApi>>) => void = () => undefined;
    call.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = show();
    await pass(1_000);
    unmount();
    answer({ ok: true, status: 200, body: {} });
    await pass(0);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('stops asking when the page has taken its place', async () => {
    const { unmount } = show();
    unmount();
    await pass(5_000);
    expect(call).not.toHaveBeenCalled();
  });
});
