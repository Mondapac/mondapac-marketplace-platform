// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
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
import { StudioPanel } from './studio-panel.tsx';
import { hexOf, studioSettingsOf, wholeOf, type StudioSettings } from './studio-settings.ts';

// The Studio section of Settings › Photo studio (photo studio phase 3a).

const call = vi.mocked(callApi);
/** A colour setting value (data, not panel styling). */
const hex = (digits: string) => `#${digits}`;
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {node}
  </NextIntlClientProvider>
);
const DEFAULTS: StudioSettings = {
  enabled: false,
  backgroundHex: hex('FFFFFF'),
  fillPercent: 85,
  shadowStrength: 40,
  retouchStrength: 50,
  invisibleMark: true,
  cutoutMode: 'off',
  version: 0,
  changedAt: null,
};
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string) => ({ ok: false, failure: { status, code } }) as never;
const mount = (initial = DEFAULTS) =>
  render(wrap(<StudioPanel initial={initial} csrfToken="csrf" zone="Australia/Brisbane" />));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('studio settings answers', () => {
  it('reads the API answer and refuses anything else', () => {
    expect(studioSettingsOf(DEFAULTS)).toEqual(DEFAULTS);
    expect(studioSettingsOf({ ...DEFAULTS, backgroundHex: hex('fafafa') })).toEqual({
      ...DEFAULTS,
      backgroundHex: hex('FAFAFA'),
    });
    expect(studioSettingsOf({ ...DEFAULTS, backgroundHex: 'white' })).toBeNull();
    expect(studioSettingsOf({ ...DEFAULTS, cutoutMode: 'gpu' })).toBeNull();
    expect(studioSettingsOf({ ...DEFAULTS, enabled: 'yes' })).toBeNull();
    expect(studioSettingsOf(null)).toBeNull();
  });

  it('takes a six-character colour with or without # and whole numbers in range', () => {
    expect(hexOf(' f7f7f7 ')).toBe(hex('F7F7F7'));
    expect(hexOf(hex('FFFFFF'))).toBe(hex('FFFFFF'));
    expect(hexOf(hex('FFF'))).toBeNull();
    expect(hexOf('white')).toBeNull();
    expect(wholeOf('85', 50, 100)).toBe(85);
    expect(wholeOf('85 %', 50, 100)).toBe(85);
    expect(wholeOf('49', 50, 100)).toBeNull();
    expect(wholeOf('101', 50, 100)).toBeNull();
    expect(wholeOf('12.5', 0, 100)).toBeNull();
    expect(wholeOf('', 0, 100)).toBeNull();
  });
});

describe('StudioPanel', () => {
  it('shows the off state, a disabled Save and a preview of three samples', () => {
    mount();
    expect(screen.getByText('The photo studio is off')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
    for (const name of ['Sample jar', 'Sample bottle', 'Sample box']) {
      expect(screen.getByRole('img', { name })).toBeTruthy();
    }
  });

  it('the preview follows the typed colour and fill before saving', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Background colour'), {
      target: { value: hex('F7F7F7') },
    });
    fireEvent.change(screen.getByLabelText('Product fills (%)'), { target: { value: '60' } });
    const jar = screen.getByRole('img', { name: 'Sample jar' });
    expect(jar.querySelector('rect[width="100"]')?.getAttribute('fill')).toBe(hex('F7F7F7'));
    // The jar is taller than wide: its height is 60% of the square.
    expect(jar.querySelector('g')?.getAttribute('transform')).toContain(`scale(${60 / 70})`);
    fireEvent.change(screen.getByLabelText('Shadow strength'), { target: { value: '0' } });
    expect(jar.querySelector('ellipse')).toBeNull();
  });

  it('turns the studio on with every value and the version it saw', async () => {
    call.mockResolvedValueOnce(
      ok({
        ...DEFAULTS,
        enabled: true,
        backgroundHex: hex('FAF7F2'),
        version: 1,
        changedAt: '2026-12-10T03:00:00Z',
      }),
    );
    mount();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Photo studio' })).getByLabelText(/^On/),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Warm white' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('The photo studio is on')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/admin/photo-studio/settings',
      {
        enabled: true,
        backgroundHex: hex('FAF7F2'),
        fillPercent: 85,
        shadowStrength: 40,
        retouchStrength: 50,
        invisibleMark: true,
        expectedVersion: 0,
      },
      'csrf',
    );
    expect(toasts.success).toHaveBeenCalledWith('Saved.');
    expect(screen.getByText(/Last changed/)).toBeTruthy();
  });

  it('switches the invisible mark off on its own and sends it (3g)', async () => {
    call.mockResolvedValueOnce(
      ok({ ...DEFAULTS, invisibleMark: false, version: 1, changedAt: '2026-12-11T03:00:00Z' }),
    );
    mount();
    const save = screen.getByRole('button', { name: 'Save' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Invisible mark' })).getByLabelText(/^Off/),
    );
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('The photo studio is off.'));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/admin/photo-studio/settings',
      expect.objectContaining({ enabled: false, invisibleMark: false, expectedVersion: 0 }),
      'csrf',
    );
  });

  it('refuses a bad colour or number and sends nothing', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Background colour'), { target: { value: 'blue' } });
    fireEvent.change(screen.getByLabelText('Retouch strength'), { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/Enter a colour code with six characters/)).toBeTruthy();
    expect(screen.getByText('Enter a whole number in the allowed range.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('reloads and says so when someone changed it first', async () => {
    call.mockResolvedValueOnce(fail(409, 'conflict.stale'));
    call.mockResolvedValueOnce(ok({ ...DEFAULTS, fillPercent: 90, version: 3 }));
    mount();
    fireEvent.change(screen.getByLabelText('Product fills (%)'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText(/Someone changed these settings/)).toBeTruthy());
    expect(call).toHaveBeenLastCalledWith('GET', 'catalog/admin/photo-studio/settings');
    expect(screen.getByLabelText<HTMLInputElement>('Product fills (%)').value).toBe('90');
  });

  it('stays quiet when the two-step code is cancelled', async () => {
    call.mockResolvedValueOnce(fail(403, 'step-up.cancelled'));
    mount();
    fireEvent.change(screen.getByLabelText('Shadow strength'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/could not be saved/)).toBeNull();
  });
});
