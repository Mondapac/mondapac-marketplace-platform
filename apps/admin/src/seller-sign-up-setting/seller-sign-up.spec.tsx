// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const guarded = vi.hoisted(() => vi.fn());
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', () => ({
  useGuardedCall: () => guarded,
  isStepUpCancelled: (answer: { cancelled?: boolean }) => answer.cancelled === true,
}));

import { callApi } from '../api/client.ts';
import { SellerSignUpPanel } from './seller-sign-up-panel.tsx';
import { sellerSignUpAnswerOf } from './types.ts';

const call = vi.mocked(callApi);
const PATH = 'settings/admin/seller-sign-up';
const body = (value: string, version: number, reviewed = false) => ({
  settings: [
    { code: 'seller-sign-up', value, version, updatedAt: null, review: { reviewed, risk: 'high' } },
  ],
});
const daysRow = (value: string, version: number) => ({
  code: 'seller-application-answer-days',
  value,
  version,
  updatedAt: null,
  review: { reviewed: false, risk: 'standard' },
});
const withDays = (value: string, version: number, days: string, daysVersion: number) => ({
  settings: [...body(value, version).settings, daysRow(days, daysVersion)],
});
const mountDays = (canManage = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerSignUpPanel
        initial={sellerSignUpAnswerOf(withDays('on', 3, '2', 1))!}
        canManage={canManage}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const days = () =>
  screen.getByRole<HTMLInputElement>('textbox', {
    name: 'Business days to answer an application',
  });
const mount = (value = 'off', version = 0, canManage = true, reviewed = false) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerSignUpPanel
        initial={sellerSignUpAnswerOf(body(value, version, reviewed))!}
        canManage={canManage}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const toggle = () => screen.getByRole('switch', { name: 'Accept new sellers' });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'x' } } as never);
});
afterEach(cleanup);

describe('sellerSignUpAnswerOf', () => {
  it('reads the switch, and nothing from an answer that does not name it', () => {
    expect(sellerSignUpAnswerOf(body('on', 2))).toEqual({
      open: true,
      version: 2,
      answerDays: null,
      register: null,
      reminders: null,
      reviewed: false,
    });
    for (const bad of [null, {}, { settings: [] }, body('yes', 1)]) {
      expect(sellerSignUpAnswerOf(bad)).toBeNull();
    }
  });

  it('keeps what an answer over a saved one does not name', () => {
    const before = sellerSignUpAnswerOf(withDays('on', 2, '2', 0))!;
    expect(sellerSignUpAnswerOf({ settings: [daysRow('5', 1)] }, before)).toEqual({
      open: true,
      version: 2,
      answerDays: { value: '5', version: 1 },
      register: null,
      reminders: null,
      reviewed: false,
    });
    expect(sellerSignUpAnswerOf(body('off', 3), before)).toMatchObject({
      open: false,
      answerDays: { value: '2', version: 0 },
    });
  });
});

describe('SellerSignUpPanel', () => {
  it('shows the state in force and is read-only without the manage key', () => {
    mount('off', 0, false);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(toggle().hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('You can view this setting but not change it.')).toBeTruthy();
  });

  it('opens sign-up through the two-step call, with the version it saw', async () => {
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: body('on', 1) });
    mount();
    fireEvent.click(toggle());
    expect(guarded).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(screen.getByText('Changed by an admin.')).toBeTruthy());
    expect(guarded).toHaveBeenCalledWith(
      'PUT',
      PATH,
      { changes: [{ code: 'seller-sign-up', value: 'on', expectedVersion: 0 }] },
      'csrf',
    );
    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the draft when the code is cancelled or the save is refused', async () => {
    guarded.mockResolvedValueOnce({
      ok: false,
      cancelled: true,
      failure: { status: 403, code: 'x' },
    });
    mount();
    fireEvent.click(toggle());
    save();
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(1));
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    guarded.mockResolvedValueOnce({ ok: false, failure: { status: 403, code: 'access.denied' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy());
    save();
    expect(
      await screen.findByText("You don't have permission to change this setting."),
    ).toBeTruthy();
  });

  it('asks for a note where a change is reviewed', async () => {
    mount('off', 0, true, true);
    fireEvent.click(toggle());
    save();
    expect(await screen.findByText(/Write a note for the reviewers/)).toBeTruthy();
    expect(guarded).not.toHaveBeenCalled();
  });

  it('on a stale version reads what is saved now', async () => {
    guarded.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'settings.conflict' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: body('on', 2) });
    mount();
    fireEvent.click(toggle());
    save();
    await waitFor(() => expect(call).toHaveBeenCalledWith('GET', PATH));
  });
});

describe('Business days to answer an application', () => {
  it('is left out when the API does not name it, and read-only without the manage key', () => {
    mount();
    expect(screen.queryByText('Business days to answer an application')).toBeNull();
    cleanup();
    mountDays(false);
    expect(days().value).toBe('2');
    expect(days().disabled).toBe(true);
  });

  it('saves a new number alone, from its own version', async () => {
    guarded.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [daysRow('5', 2)] },
    });
    // Someone closed sign-up meanwhile: the page shows it after this save.
    call.mockResolvedValueOnce({ ok: true, status: 200, body: withDays('off', 4, '5', 2) });
    mountDays();
    fireEvent.change(days(), { target: { value: ' 05 ' } });
    save();
    await waitFor(() => expect(days().value).toBe('5'));
    expect(guarded).toHaveBeenCalledWith(
      'PUT',
      PATH,
      { changes: [{ code: 'seller-application-answer-days', value: '5', expectedVersion: 1 }] },
      'csrf',
    );
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('saves both settings in one call, each from its own version', async () => {
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: withDays('off', 4, '3', 2) });
    mountDays();
    fireEvent.click(toggle());
    fireEvent.change(days(), { target: { value: '3' } });
    save();
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(1));
    expect(guarded.mock.calls[0]![2]).toEqual({
      changes: [
        { code: 'seller-sign-up', value: 'off', expectedVersion: 3 },
        { code: 'seller-application-answer-days', value: '3', expectedVersion: 1 },
      ],
    });
  });

  it('after a stale version sends only what this admin changed', async () => {
    guarded.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'settings.conflict' },
    });
    // Meanwhile someone closed sign-up and set 3 days.
    call.mockResolvedValueOnce({ ok: true, status: 200, body: withDays('off', 4, '3', 2) });
    mountDays();
    fireEvent.change(days(), { target: { value: '5' } });
    save();
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
    expect(days().value).toBe('5');

    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: { settings: [daysRow('5', 3)] } });
    save();
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(2));
    expect(guarded.mock.calls[1]![2]).toEqual({
      changes: [{ code: 'seller-application-answer-days', value: '5', expectedVersion: 2 }],
    });
  });

  it('refuses a number outside 1 to 10 before it is sent', () => {
    mountDays();
    for (const wrong of ['0', '11', '', '2.', 'x']) {
      fireEvent.change(days(), { target: { value: wrong } });
      save();
      expect(days().getAttribute('aria-invalid')).toBe('true');
    }
    expect(screen.getAllByText(/Enter a whole number from 1 to 10\./).length).toBeGreaterThan(0);
    expect(guarded).not.toHaveBeenCalled();
  });

  it('switches the reminders on by itself, with the version seen; an older API shows no switch', async () => {
    const row = (value: string, version: number) => ({
      code: 'seller-application-reminders',
      value,
      version,
      updatedAt: null,
      review: { reviewed: false, risk: 'standard' },
    });
    const all = (value: string, version: number) => ({
      settings: [...withDays('on', 3, '2', 1).settings, row(value, version)],
    });
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: { settings: [row('on', 1)] } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: all('on', 1) } as never);
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SellerSignUpPanel
          initial={sellerSignUpAnswerOf(all('off', 0))!}
          canManage
          csrfToken="csrf"
        />
      </NextIntlClientProvider>,
    );
    const reminders = () => screen.getByRole('switch', { name: 'Remind sellers automatically' });
    expect(reminders().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(reminders());
    save();
    await waitFor(() => expect(guarded).toHaveBeenCalled());
    expect(guarded.mock.calls[0]![2]).toEqual({
      changes: [{ code: 'seller-application-reminders', value: 'on', expectedVersion: 0 }],
    });
    await waitFor(() => expect(reminders().getAttribute('aria-checked')).toBe('true'));
    cleanup();
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SellerSignUpPanel
          initial={sellerSignUpAnswerOf(all('on', 1))!}
          canManage={false}
          csrfToken="csrf"
        />
      </NextIntlClientProvider>,
    );
    expect((reminders() as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    mountDays();
    expect(screen.queryByRole('switch', { name: 'Remind sellers automatically' })).toBeNull();
  });

  describe('checking ABNs automatically', () => {
    const registerRow = (value: string, version: number) => ({
      code: 'seller-register-lookup',
      value,
      version,
      updatedAt: null,
      review: { reviewed: false, risk: 'standard' },
    });
    const withRegister = (value: string, version: number) => ({
      settings: [...withDays('on', 3, '2', 1).settings, registerRow(value, version)],
    });
    const mountRegister = (registerKeySet: boolean | null) =>
      render(
        <NextIntlClientProvider locale="en-AU" messages={messages}>
          <SellerSignUpPanel
            initial={sellerSignUpAnswerOf(withRegister('off', 0))!}
            registerKeySet={registerKeySet}
            canManage
            csrfToken="csrf"
          />
        </NextIntlClientProvider>,
      );
    const register = () => screen.getByRole('switch', { name: 'Check ABNs automatically' });

    it('is switched on by itself, with the version seen', async () => {
      guarded.mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { settings: [registerRow('on', 1)] },
      });
      call.mockResolvedValueOnce({ ok: true, status: 200, body: withRegister('on', 1) } as never);
      mountRegister(true);
      expect(register().getAttribute('aria-checked')).toBe('false');
      expect(screen.queryByText(/key is not set/)).toBeNull();
      fireEvent.click(register());
      save();
      await waitFor(() => expect(guarded).toHaveBeenCalled());
      expect(guarded.mock.calls[0]![2]).toEqual({
        changes: [{ code: 'seller-register-lookup', value: 'on', expectedVersion: 0 }],
      });
      await waitFor(() => expect(register().getAttribute('aria-checked')).toBe('true'));
    });

    it('says when the key is missing, and nothing when this admin may not see that', () => {
      mountRegister(false);
      expect(
        screen.getByRole('link', { name: 'Open ABN Lookup connection' }).getAttribute('href'),
      ).toBe('/settings/connections/abn-lookup');
      cleanup();
      mountRegister(null);
      expect(screen.queryByText(/key is not set/)).toBeNull();
    });

    it('is not on the page of a Market without a register', () => {
      mountDays();
      expect(screen.queryByRole('switch', { name: 'Check ABNs automatically' })).toBeNull();
    });
  });
});
