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
    expect(call).toHaveBeenCalledWith('GET', 'sellers/my-file');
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

    call.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: text['check-now'] }));
      await Promise.resolve();
    });
    expect(call).toHaveBeenCalledTimes(1);

    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    await pass(10_000);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('has no contact link without a support address', async () => {
    show('');
    await pass(30_000);
    expect(screen.getByText(SLOW)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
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

  it('stops asking when the page has taken its place', async () => {
    const { unmount } = show();
    unmount();
    await pass(5_000);
    expect(call).not.toHaveBeenCalled();
  });
});
