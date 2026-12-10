// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const where = vi.hoisted(() => ({ path: '/orders' }));
vi.mock('next/navigation', () => ({ usePathname: () => where.path }));
const toasts = vi.hoisted(() => ({ success: vi.fn() }));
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
import { CutoutBanner } from './cutout-banner.tsx';
import { CutoutPanel } from './cutout-panel.tsx';
import { capOf, photoCutoutOf, type PhotoCutout } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {node}
  </NextIntlClientProvider>
);
const OFF: PhotoCutout = {
  mode: 'off',
  dailyCap: 100,
  version: 0,
  studioOn: true,
  runsLast24h: 0,
  changedAt: null,
};
const ON: PhotoCutout = {
  mode: 'local-cpu',
  dailyCap: 100,
  version: 1,
  studioOn: true,
  runsLast24h: 7,
  changedAt: '2026-12-10T03:00:00Z',
};
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string) => ({ ok: false, failure: { status, code } }) as never;
const mount = (initial = OFF, canManage = true) =>
  render(
    wrap(
      <CutoutPanel
        initial={initial}
        canManage={canManage}
        csrfToken="csrf"
        zone="Australia/Brisbane"
      />,
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
  where.path = '/orders';
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('photo cutout answers', () => {
  it('reads the API answer and refuses anything else', () => {
    expect(photoCutoutOf(ON)).toEqual(ON);
    expect(photoCutoutOf({ ...ON, changedAt: 5 })).toEqual({ ...ON, changedAt: null });
    expect(photoCutoutOf({ ...ON, mode: 'gpu' })).toBeNull();
    expect(photoCutoutOf({ ...ON, studioOn: 'yes' })).toBeNull();
    expect(photoCutoutOf(null)).toBeNull();
  });

  it('takes a whole cap from 1 to 5000 only', () => {
    expect(capOf(' 250 ')).toBe(250);
    expect(capOf('1')).toBe(1);
    expect(capOf('5000')).toBe(5000);
    expect(capOf('0')).toBeNull();
    expect(capOf('5001')).toBeNull();
    expect(capOf('12.5')).toBeNull();
    expect(capOf('-3')).toBeNull();
    expect(capOf('')).toBeNull();
  });
});

describe('CutoutPanel', () => {
  it('warns before switching on and sends nothing when cancelled', () => {
    mount();
    fireEvent.click(screen.getByLabelText(/On this server/));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on…' }));
    expect(screen.getByText(/up to about 14 GB of memory/, { selector: 'li' })).toBeTruthy();
    expect(screen.getByText(/only until the separate image service/)).toBeTruthy();
    expect(screen.getByText(/turn it off at any time with one press/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', hidden: true }));
    expect(call).not.toHaveBeenCalled();
  });

  it('switches on with the mode, cap and version it saw, then shows the red state', async () => {
    call.mockResolvedValueOnce(ok({ ...ON, runsLast24h: 0, dailyCap: 40 }));
    mount();
    fireEvent.click(screen.getByLabelText(/On this server/));
    fireEvent.change(screen.getByLabelText('Daily cap'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on…' }));
    expect(screen.getByText(/At most 40 cutouts in any 24 hours/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on', hidden: true }));
    await waitFor(() => expect(screen.getByText('The cutout engine is on')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/admin/photo-studio/cutout',
      { mode: 'local-cpu', dailyCap: 40, expectedVersion: 0 },
      'csrf',
    );
    expect(
      screen.getByText('0 of 40 cutouts in the last 24 hours.', { exact: false }),
    ).toBeTruthy();
    expect(toasts.success).toHaveBeenCalledWith('Saved.');
    expect(screen.getByRole('button', { name: 'Turn off now' })).toBeTruthy();
  });

  it('switches off at once, without the warning', async () => {
    call.mockResolvedValueOnce(ok({ ...ON, mode: 'off', version: 2 }));
    mount(ON);
    fireEvent.click(screen.getByLabelText(/^Off/));
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(screen.getByText('The cutout engine is off')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/admin/photo-studio/cutout',
      { mode: 'off', dailyCap: 100, expectedVersion: 1 },
      'csrf',
    );
  });

  it('turns off in one press from the red state, with the saved cap and no warning', async () => {
    call.mockResolvedValueOnce(ok({ ...ON, mode: 'off', version: 2 }));
    mount(ON);
    fireEvent.change(screen.getByLabelText('Daily cap'), { target: { value: '77' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn off now' }));
    await waitFor(() => expect(screen.getByText('The cutout engine is off')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/admin/photo-studio/cutout',
      { mode: 'off', dailyCap: 100, expectedVersion: 1 },
      'csrf',
    );
    expect(toasts.success).toHaveBeenCalledWith('The cutout engine is off.');
    expect(screen.queryByRole('button', { name: 'Turn off now' })).toBeNull();
  });

  it('refuses a cap out of range and sends nothing', () => {
    mount(ON);
    fireEvent.change(screen.getByLabelText('Daily cap'), { target: { value: '9000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter a whole number in the allowed range.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('reloads and says so when someone changed it first', async () => {
    call.mockResolvedValueOnce(fail(409, 'conflict.stale'));
    call.mockResolvedValueOnce(ok({ ...ON, version: 3 }));
    mount(ON);
    fireEvent.change(screen.getByLabelText('Daily cap'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText(/Someone changed these settings/)).toBeTruthy());
    expect(call).toHaveBeenLastCalledWith('GET', 'catalog/admin/photo-studio/cutout');
  });

  it('stays quiet when the two-step code is cancelled', async () => {
    call.mockResolvedValueOnce(fail(403, 'step-up.cancelled'));
    mount(ON);
    fireEvent.change(screen.getByLabelText('Daily cap'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/could not be saved/)).toBeNull();
  });

  it('says when the studio itself is off', () => {
    mount({ ...OFF, studioOn: false });
    expect(screen.getByText(/The photo studio itself is off/)).toBeTruthy();
  });

  it('shows the state only to a viewer', () => {
    mount(ON, false);
    expect(screen.getByText('The cutout engine is on')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Turn off now' })).toBeNull();
    expect(screen.getByText(/Changing them needs the photo cutout permission/)).toBeTruthy();
  });
});

describe('CutoutBanner', () => {
  it('shows the red warning with the count while on', async () => {
    call.mockResolvedValue(ok(ON));
    render(wrap(<CutoutBanner />));
    await waitFor(() => expect(screen.getByText('The photo cutout engine is on')).toBeTruthy());
    expect(screen.getByText(/7 of 100 cutouts/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Photo studio settings' }).getAttribute('href')).toBe(
      '/settings/photo-studio',
    );
  });

  it('shows nothing while off or when the read fails', async () => {
    call.mockResolvedValueOnce(ok(OFF));
    const off = render(wrap(<CutoutBanner />));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(off.container.textContent).toBe('');
    cleanup();
    call.mockResolvedValueOnce(fail(500, 'unknown'));
    const failed = render(wrap(<CutoutBanner />));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(failed.container.textContent).toBe('');
  });

  it('hides on its own page', async () => {
    where.path = '/settings/photo-studio';
    call.mockResolvedValue(ok(ON));
    const { container } = render(wrap(<CutoutBanner />));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
