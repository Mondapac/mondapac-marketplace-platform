// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StopRemindersForm } from './stop-reminders-form.tsx';

const call = vi.mocked(callApi);
const mount = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StopRemindersForm />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/stop-reminders#r1.tok');
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('StopRemindersForm', () => {
  it('stops nothing until the button is pressed, then sends the fragment token once', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { stopped: true } });
    mount();
    const stop = await screen.findByRole('button', { name: 'Stop reminders' });
    expect(call).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
    fireEvent.click(stop);
    expect(await screen.findByText('Reminders stopped')).toBeTruthy();
    expect(call.mock.calls).toEqual([
      ['POST', 'sellers/application-reminders/stop', { token: 'r1.tok' }],
    ]);
    expect(screen.getByRole('link', { name: 'Go to sign in' }).getAttribute('href')).toBe(
      '/sign-in',
    );
  });

  it('keeps the button when it could not be stopped', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'sellers.unavailable' } });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Stop reminders' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Stop reminders' })).toBeTruthy();
  });

  it('says so when the link has no token', async () => {
    window.history.replaceState(null, '', '/stop-reminders');
    mount();
    expect(await screen.findByText("This link can't be used")).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
