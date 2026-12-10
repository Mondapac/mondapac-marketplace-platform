// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: toasts,
}));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { ReprocessPanel } from './reprocess-panel.tsx';
import {
  durationOf,
  studioReprocessOf,
  studioReprocessStartedOf,
  type StudioReprocess,
} from './studio-reprocess.ts';

// The Re-process all section of Settings › Photo studio (photo studio phase 3b).

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {node}
  </NextIntlClientProvider>
);
const WAITING: StudioReprocess = {
  studioEnabled: true,
  version: 4,
  waiting: 120,
  legacy: 20,
  cutoutMode: 'off',
  pressMax: 5000,
  estimateSeconds: 360,
};
const ok = (body: unknown) => ({ ok: true as const, status: 200, body }) as never;
const fail = (status: number, code: string) => ({ ok: false, failure: { status, code } }) as never;
const mount = (initial = WAITING) =>
  render(wrap(<ReprocessPanel initial={initial} csrfToken="csrf" />));

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal dialog.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('re-process answers', () => {
  it('reads the API answers and refuses anything else', () => {
    expect(studioReprocessOf(WAITING)).toEqual(WAITING);
    expect(studioReprocessOf({ ...WAITING, cutoutMode: 'gpu' })).toBeNull();
    expect(studioReprocessOf({ ...WAITING, waiting: -1 })).toBeNull();
    expect(studioReprocessOf(null)).toBeNull();
    expect(studioReprocessStartedOf({ version: 4, queued: 3, legacy: 0, remaining: 0 })).toEqual({
      queued: 3,
      remaining: 0,
    });
    expect(studioReprocessStartedOf({ queued: 'x' })).toBeNull();
  });

  it('rounds the time as an estimate: five minutes below two hours, whole hours above', () => {
    expect(durationOf(0)).toEqual({ hours: 0, minutes: 0 });
    expect(durationOf(20)).toEqual({ hours: 0, minutes: 5 });
    expect(durationOf(1_000)).toEqual({ hours: 0, minutes: 15 });
    expect(durationOf(5_700)).toEqual({ hours: 1, minutes: 35 });
    expect(durationOf(7_200)).toEqual({ hours: 2, minutes: 0 });
    expect(durationOf(125_000)).toEqual({ hours: 35, minutes: 0 });
  });
});

describe('ReprocessPanel', () => {
  it('shows how many photos wait, and the off and up-to-date states', () => {
    const { unmount } = mount();
    expect(
      screen.getByText(
        '120 photos do not use the current settings yet (20 were uploaded before the studio).',
      ),
    ).toBeTruthy();
    unmount();
    mount({ ...WAITING, waiting: 0, legacy: 0 });
    expect(screen.getByText('All photos already use the current settings.')).toBeTruthy();
    cleanup();
    mount({ ...WAITING, studioEnabled: false, waiting: 0, legacy: 0 });
    expect(
      screen.getByText('The photo studio is off. Turn it on above to re-process photos.'),
    ).toBeTruthy();
  });

  it('reads the numbers afresh, confirms the count and time, and queues with the version', async () => {
    call
      .mockResolvedValueOnce(ok(WAITING))
      .mockResolvedValueOnce(ok({ version: 4, queued: 120, legacy: 20, remaining: 0 }))
      .mockResolvedValueOnce(ok({ ...WAITING, waiting: 0, legacy: 0, estimateSeconds: 0 }));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Re-process all photos' }));
    await screen.findByText(
      'This queues 120 photos for a new studio version, including 20 uploaded before the studio.',
    );
    expect(screen.getByText('This takes up to about 5 minutes of photo processing.')).toBeTruthy();
    expect(screen.getByText('You will be asked for a two-step code.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Re-process 120 photos' }));
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(call).toHaveBeenNthCalledWith(
      2,
      'POST',
      'catalog/admin/photo-studio/reprocess',
      { expectedVersion: 4 },
      'csrf',
    );
    expect(toasts.success).toHaveBeenCalledWith(
      '120 photos are queued. The shop shows each new version when it is ready.',
    );
    await screen.findByText('All photos already use the current settings.');
  });

  it('says when one press leaves photos for another, and when background removal is on', async () => {
    const many = {
      ...WAITING,
      waiting: 7000,
      legacy: 100,
      cutoutMode: 'local-cpu' as const,
      estimateSeconds: 125_000,
    };
    call.mockResolvedValueOnce(ok(many));
    mount(many);
    fireEvent.click(screen.getByRole('button', { name: 'Re-process all photos' }));
    await screen.findByText(
      'One press queues up to 5,000 photos. Press again afterwards for the other 2,000.',
    );
    expect(screen.getByText('This takes up to about 35 hours of photo processing.')).toBeTruthy();
    expect(
      screen.getByText(
        "Background removal is on, so each photo takes longer and the daily cutout cap still applies. Only photos whose background was removed before get it removed again; sellers' monthly allowances are not used.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Re-process 5,000 photos' })).toBeTruthy();
  });

  it('says how many photos are left after a press, in the plural it needs', async () => {
    const many = { ...WAITING, waiting: 5001, legacy: 0 };
    call
      .mockResolvedValueOnce(ok(many))
      .mockResolvedValueOnce(ok({ version: 4, queued: 5000, legacy: 0, remaining: 1 }))
      .mockResolvedValueOnce(ok({ ...many, waiting: 1 }));
    mount(many);
    fireEvent.click(screen.getByRole('button', { name: 'Re-process all photos' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Re-process 5,000 photos' }));
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        '5,000 photos are queued. 1 is left: press Re-process all photos again for it.',
      ),
    );
  });

  it('shows a failed read in its own section, with no button', () => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
        <ReprocessPanel initial={null} csrfToken="csrf" />
      </NextIntlClientProvider>,
    );
    expect(
      screen.getByText(
        'The number of photos waiting could not be read, so Re-process all is not available. Reload the page to try again.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens nothing when the fresh read says nothing waits (settings saved meanwhile count)', async () => {
    call.mockResolvedValueOnce(ok({ ...WAITING, waiting: 0, legacy: 0, estimateSeconds: 0 }));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Re-process all photos' }));
    await waitFor(() =>
      expect(toasts.info).toHaveBeenCalledWith('All photos already use the current settings.'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows a stale version in the dialog with fresh numbers, and a refusal in words', async () => {
    call
      .mockResolvedValueOnce(ok(WAITING))
      .mockResolvedValueOnce(fail(409, 'conflict.stale'))
      .mockResolvedValueOnce(ok({ ...WAITING, version: 5, waiting: 130 }))
      .mockResolvedValueOnce(fail(403, 'access.denied'));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Re-process all photos' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Re-process 120 photos' }));
    await screen.findByText(
      'The studio settings changed a moment ago. The numbers are updated; check them and try again.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Re-process 130 photos' }));
    await screen.findByText('You are not allowed to re-process photos.');
    expect(call).toHaveBeenLastCalledWith(
      'POST',
      'catalog/admin/photo-studio/reprocess',
      { expectedVersion: 5 },
      'csrf',
    );
  });
});
