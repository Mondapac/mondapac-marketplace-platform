// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { ActivityForm, activityName } from './activity-form.tsx';
import { SetupHub } from './setup-hub.tsx';
import type { ActivityChoice, MyFile } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const file = {
  version: 1,
  status: 'details-incomplete',
  submission: null,
  latestWithdrawal: null,
  draftComplete: false,
  missing: ['storeName', 'activity'],
  general: { storeName: null, businessName: null, phone: null, contactEmail: null },
  address: null,
  registeredAddress: null,
  serviceArea: null,
  outsideServiceArea: null,
  timezone: null,
  slug: null,
  identifier: null,
  taxRegistration: null,
  registerResult: null,
  zoneOptions: [],
} as unknown as MyFile;

const choices: ActivityChoice[] = [
  { id: 'a1', code: 'butcher', names: { 'en-AU': 'Butcher', fa: 'قصاب' } },
  { id: 'a2', code: 'grocery', names: { 'en-AU': 'Grocery' } },
  { id: 'a3', code: 'bakery', names: { fa: 'نانوایی' } },
];

const form = (initialMain: string | null = null, initialExtras: string[] = []) =>
  wrap(
    <ActivityForm
      csrfToken="csrf"
      choices={choices}
      locale="en-AU"
      defaultLocale="en-AU"
      initialMain={initialMain}
      initialExtras={initialExtras}
    />,
  );

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('activityName', () => {
  it('uses the seller language, then the default, then any name, then the code', () => {
    expect(activityName(choices[0]!, 'fa', 'en-AU')).toBe('قصاب');
    expect(activityName(choices[1]!, 'fa', 'en-AU')).toBe('Grocery');
    const zh = { id: 'z', code: 'z', names: { 'en-AU': 'Butcher', 'zh-Hans': '肉店' } };
    expect(activityName(zh, 'zh-Hans-AU', 'en-AU')).toBe('肉店');
    expect(activityName(choices[2]!, 'en-AU', 'en-AU')).toBe('نانوایی');
    expect(activityName({ id: 'x', code: 'code-only', names: {} }, 'en-AU', 'en-AU')).toBe(
      'code-only',
    );
  });
});

describe('ActivityForm', () => {
  it('saves the saved choice as a request and goes to the next step', async () => {
    call.mockResolvedValue({ ok: true, body: { changed: true } } as never);
    render(form('a1', ['a2']));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/address'));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'sellers/my-file/activities',
      { mainActivityId: 'a1', extraActivityIds: ['a2'] },
      expect.anything(),
    );
  });

  it('never sends the main activity among the extras', async () => {
    call.mockResolvedValue({ ok: true, body: { changed: true } } as never);
    render(form('a1', ['a1', 'a2']));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]?.[2]).toEqual({ mainActivityId: 'a1', extraActivityIds: ['a2'] });
  });

  it('asks for the main activity when nothing was chosen, on its field, and stays', async () => {
    render(form());
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(screen.getByText('Choose your main business activity.')).toBeTruthy();
    const main = screen.getByRole('combobox', { name: /Main business activity/ });
    await waitFor(() => expect(document.activeElement).toBe(main));
    expect(call).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('tells a no longer available choice on the main field and keeps the page', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'mainActivityId', code: 'not-active' }] },
      },
    } as never);
    render(form('a1'));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(
      await screen.findByText('This choice is no longer available. Choose another.'),
    ).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('says so when the Market has no activity yet, and lets the seller go on with the other steps', () => {
    render(
      wrap(
        <ActivityForm
          csrfToken="csrf"
          choices={[]}
          locale="en-AU"
          defaultLocale="en-AU"
          initialMain={null}
          initialExtras={[]}
        />,
      ),
    );
    expect(screen.getByText(/you need one to submit your application/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(call).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/account-setup/address');
  });

  it('shows an empty state, not a failed search, when the only activity is the main one (BUG-037)', () => {
    render(
      wrap(
        <ActivityForm
          csrfToken="csrf"
          choices={[choices[1]!]}
          locale="en-AU"
          defaultLocale="en-AU"
          initialMain="a2"
          initialExtras={[]}
        />,
      ),
    );
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    fireEvent.click(screen.getByRole('combobox', { name: /Other activities/ }));
    expect(screen.getByText('No other activities to choose from.')).toBeTruthy();
    expect(screen.queryByText('No activity matches that search.')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Search activities' }), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText('No activity matches that search.')).toBeTruthy();
  });
});

describe('SetupHub activity row', () => {
  it('shows the step as to do, then done once a choice exists', () => {
    const { rerender } = render(wrap(<SetupHub file={file} csrfToken="csrf" />));
    expect(screen.getByText('What you sell')).toBeTruthy();
    expect(screen.getByText('Tell us what your business sells.')).toBeTruthy();
    rerender(wrap(<SetupHub file={{ ...file, missing: ['storeName'] }} csrfToken="csrf" />));
    expect(screen.queryByText('Tell us what your business sells.')).toBeNull();
  });
});
