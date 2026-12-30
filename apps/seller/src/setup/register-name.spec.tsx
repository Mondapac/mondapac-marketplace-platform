// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/' }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { BusinessForm } from './business-form.tsx';
import type { FormDescriptors, MyFile } from './types.ts';

// "Is this your business?" (ADR-0071 decision 3; seller sign-up 2.2).

const call = vi.mocked(callApi);
const NAME = 'RAHIMI FOODS PTY LTD';
const file: MyFile = {
  version: 1,
  status: 'details-incomplete',
  submission: null,
  latestWithdrawal: null,
  draftComplete: false,
  missing: ['businessName', 'phone', 'identifier'],
  general: { storeName: null, businessName: null, phone: null, contactEmail: null },
  address: null,
  registeredAddress: null,
  serviceArea: null,
  outsideServiceArea: null,
  timezone: null,
  slug: null,
  identifier: null,
  taxRegistration: { registered: false, effectiveFrom: null },
  registerResult: null,
  zoneOptions: [],
};
const filled: MyFile = {
  ...file,
  version: 5,
  general: {
    ...file.general,
    businessName: NAME,
    businessNameFromRegister: true,
    phone: '0400 000 000',
  },
  identifier: { value: '51824753556', display: '51 824 753 556' },
  registerResult: 'matched',
};

const show = (of: MyFile = file, showsRegisteredName: boolean | null = true) => {
  const descriptors = {
    identifier: {
      scheme: 'abn',
      labelKey: 'sellers.business-identifier.abn',
      required: true,
      maxLength: 20,
      ...(showsRegisteredName === null ? {} : { showsRegisteredName }),
    },
    phone: { maxLength: 20 },
  } as unknown as FormDescriptors;
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BusinessForm file={of} descriptors={descriptors} csrfToken="t" signInEmail="a@b.co" />
    </NextIntlClientProvider>,
  );
};
const ok = (version: number, more: object = {}) =>
  ({ ok: true, status: 200, body: { version, missing: [], ...more } }) as never;
const no = (status: number, code: string) => ({ ok: false, failure: { status, code } }) as never;
const matched = (version: number, name: string | null = NAME, entityKind = 'organisation') =>
  ok(version, {
    registerResult: 'matched',
    registerName: name === null ? null : { name, entityKind },
  });
const answered = (version: number, result: string, name: string | null = null) =>
  ok(version, { result, registerName: name === null ? null : { name, entityKind: null } });

const number = () => screen.getByLabelText<HTMLInputElement>('ABN');
const name = () => screen.getByLabelText<HTMLInputElement>('Business name');
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const leaveNumber = (value = '51 824 753 556') => {
  type(number(), value);
  fireEvent.blur(number());
};
const box = () => screen.findByRole('group', { name: /Registered to/ });
const press = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));
const save = () => press('Save and continue');
const sent = () => call.mock.calls.map(([method, path, body]) => [method, path, body]);
const PUT_NUMBER = 'sellers/my-file/identifier';
const CONFIRM = 'sellers/my-file/register-name/confirm';

beforeEach(() => {
  vi.clearAllMocks();
  call.mockReset();
});
afterEach(cleanup);

describe('the registered name', () => {
  it('saves the number when the seller leaves it, and fills in the name after a yes', async () => {
    call.mockResolvedValueOnce(matched(2)).mockResolvedValueOnce(answered(3, 'confirmed', NAME));
    show();
    name().focus();
    leaveNumber();
    expect(within(await box()).getByText(NAME)).toBeTruthy();
    // The focus stays where the seller is.
    expect(document.activeElement).toBe(name());
    expect(name().value).toBe('');
    press('Yes, this is my business');
    await waitFor(() => expect(name().value).toBe(NAME));
    expect(sent()).toEqual([
      ['PUT', PUT_NUMBER, { identifier: '51 824 753 556', expectedVersion: 1 }],
      // The version only: a name is never sent.
      ['POST', CONFIRM, { expectedVersion: 2 }],
    ]);
    expect(screen.queryByRole('group', { name: /Registered to/ })).toBeNull();
    expect(screen.getByText('Filled from the official register')).toBeTruthy();
    // A line, not the field, so that a phone does not open its keyboard.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(`Business name filled in: ${NAME}`),
    );

    call.mockResolvedValue(ok(4));
    type(screen.getByLabelText('Phone'), '0400 000 000');
    save();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    // The number is not sent again.
    expect(sent().at(-1)).toEqual([
      'PUT',
      'sellers/my-file/general',
      expect.objectContaining({ businessName: NAME, expectedVersion: 3 }),
    ]);
    expect(call).toHaveBeenCalledTimes(3);
  });

  it.each([false, null])('is as before in a Market that shows none (%s)', async (shows) => {
    show(file, shows);
    leaveNumber();
    await Promise.resolve();
    expect(call).not.toHaveBeenCalled();
  });

  it('asks nothing for an empty or unchanged number, or while an application waits', async () => {
    show(filled);
    fireEvent.blur(number());
    leaveNumber(' ');
    cleanup();
    show({ ...filled, status: 'awaiting-review' });
    leaveNumber('11 111 111 111');
    await Promise.resolve();
    expect(call).not.toHaveBeenCalled();
  });

  it('says when the number belongs to a sole trader', async () => {
    call.mockResolvedValueOnce(matched(2, 'RAHIMI, SARA', 'individual'));
    show();
    leaveNumber();
    expect(within(await box()).getByText(/sole trader/)).toBeTruthy();
  });

  it('asks what is different after a no: the name, or the number', async () => {
    call.mockResolvedValueOnce(matched(2));
    show();
    leaveNumber();
    await box();
    press('No');
    const change = screen.getByRole('button', { name: 'Change ABN' });
    expect(document.activeElement).toBe(change);
    press('The ABN is right, the name is different');
    expect(document.activeElement).toBe(name());
    expect(screen.getByText(/A reviewer will compare it with the register/)).toBeTruthy();
    expect(name().value).toBe('');
    cleanup();

    call.mockResolvedValueOnce(matched(2));
    show();
    leaveNumber();
    await box();
    press('No');
    press('Back to the question');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Yes, this is my business' }),
    );
    press('No');
    press('Change ABN');
    expect(document.activeElement).toBe(number());
    // The question stays for whoever leaves the number as it is.
    expect(screen.getByRole('button', { name: 'Yes, this is my business' })).toBeTruthy();
  });

  it('shows another name the register has by now, and asks again', async () => {
    call
      .mockResolvedValueOnce(matched(2))
      .mockResolvedValueOnce(answered(2, 'shown', 'NEW NAME PTY LTD'));
    show();
    leaveNumber();
    await box();
    press('Yes, this is my business');
    expect(await screen.findByText('NEW NAME PTY LTD')).toBeTruthy();
    expect(screen.getByText(/shows another name now/)).toBeTruthy();
    expect(document.activeElement).toBe(await box());
    expect(name().value).toBe('');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('has the focus on the new question as soon as it is on the page', async () => {
    call
      .mockResolvedValueOnce(matched(2))
      .mockResolvedValueOnce(answered(2, 'shown', 'NEW NAME PTY LTD'));
    show();
    leaveNumber();
    await box();
    // The question goes away with the pressed button. Read right after the change of the page, before
    // anything React left for later: a wait would hide a moment without focus.
    const focused = new Promise<Element | null>((resolve) => {
      const seen = new MutationObserver(() => {
        if (screen.queryByText('NEW NAME PTY LTD') === null) return;
        seen.disconnect();
        resolve(document.activeElement);
      });
      seen.observe(document.body, { childList: true, characterData: true, subtree: true });
    });
    screen.getByRole('button', { name: 'Yes, this is my business' }).focus();
    press('Yes, this is my business');
    const at = await focused;
    expect(at === document.body).toBe(false);
    expect(at).toBe(await box());
  });

  it('answers for the seller when the server asks once more about the very same name', async () => {
    call
      .mockResolvedValueOnce(matched(2))
      .mockResolvedValueOnce(answered(2, 'shown', NAME))
      .mockResolvedValueOnce(answered(3, 'confirmed', NAME));
    show();
    leaveNumber();
    await box();
    press('Yes, this is my business');
    await waitFor(() => expect(name().value).toBe(NAME));
    expect(call).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['no-name', answered(2, 'no-name')],
    ['could-not-be-checked', answered(2, 'could-not-be-checked')],
    ['not shown any more', no(409, 'register-name.not-shown')],
  ])('lets the seller type the name: %s', async (_, answer) => {
    call.mockResolvedValueOnce(matched(2)).mockResolvedValueOnce(answer);
    show();
    leaveNumber();
    await box();
    press('Yes, this is my business');
    expect(await screen.findByText(/We couldn't fill in the name/)).toBeTruthy();
    expect(document.activeElement).toBe(name());
    expect(screen.queryByRole('button', { name: 'Yes, this is my business' })).toBeNull();
  });

  it('keeps the question when the yes did not arrive', async () => {
    call.mockResolvedValueOnce(matched(2)).mockResolvedValueOnce(no(503, 'x'));
    show();
    leaveNumber();
    await box();
    press('Yes, this is my business');
    const reason = await screen.findByText(/We couldn't save this right now/);
    // The message itself: the body holds the reason too, so it would pass without any focus.
    await waitFor(() => expect(document.activeElement).toBe(reason.closest('[data-form-problem]')));
    expect(screen.getByRole('button', { name: 'Yes, this is my business' })).toBeTruthy();
  });

  it('moves the focus to the field when the yes is refused for a value', async () => {
    call.mockResolvedValueOnce(matched(2)).mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 422,
        code: 'validation.failed',
        details: { fields: [{ path: 'businessName', code: 'length' }] },
      },
    } as never);
    show();
    leaveNumber();
    await box();
    screen.getByRole('button', { name: 'Yes, this is my business' }).focus();
    press('Yes, this is my business');
    await waitFor(() => expect(name().getAttribute('aria-invalid')).toBe('true'));
    await waitFor(() => expect(document.activeElement).toBe(name()));
  });

  it('moves the focus to the number when Save stays because the register does not know it', async () => {
    call
      .mockResolvedValueOnce(ok(2))
      .mockResolvedValueOnce(ok(3, { registerResult: 'not-matched', registerName: null }));
    show({ ...file, general: { ...file.general, phone: '0400 000 000' } });
    type(name(), 'Rahimi Foods');
    // Typed, and saved by the button: the field was not left before.
    type(number(), '51 824 753 556');
    save();
    await waitFor(() => expect(document.activeElement).toBe(number()));
    expect(router.push).not.toHaveBeenCalled();
    const said = number().getAttribute('aria-describedby')!.split(' ');
    expect(said.map((id) => document.getElementById(id)?.textContent).join(' ')).toMatch(
      /couldn't match/i,
    );
  });

  it.each([
    ['the new question', NAME],
    ['the name when there is none', null],
  ])('moves the focus to %s when the name went with its number', async (_what, found) => {
    call.mockResolvedValueOnce(matched(6, found));
    show(filled);
    type(number(), '53 004 085 616');
    save();
    const target = found === null ? name() : await box();
    await waitFor(() => expect(document.activeElement).toBe(target));
    expect(router.push).not.toHaveBeenCalled();
  });

  it('says a wrong number on its field without taking the focus', async () => {
    call.mockResolvedValueOnce(no(400, 'identifier.checksum'));
    show();
    name().focus();
    leaveNumber('51 824 753 557');
    expect(await screen.findByText(/doesn't look like a valid ABN/)).toBeTruthy();
    expect(document.activeElement).toBe(name());
  });

  it('waits for the number when Save is pressed meanwhile, and stays for a question nobody read', async () => {
    let arrive: (value: never) => void = () => undefined;
    call.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    show({ ...file, general: { ...file.general, phone: '0400 000 000' } });
    type(name(), 'My own name');
    leaveNumber();
    save();
    call.mockResolvedValueOnce(ok(3));
    arrive(matched(2));
    await box();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(sent()[1]![1]).toBe('sellers/my-file/general');
    expect(router.push).not.toHaveBeenCalled();
    const question = await box();
    await waitFor(() => expect(document.activeElement).toBe(question));
    // Read by now: a typed name goes on, and the reviewer sees the difference.
    await waitFor(() => save());
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('needs an answer or a name', async () => {
    call.mockResolvedValueOnce(matched(2));
    show({ ...file, general: { ...file.general, phone: '0400 000 000' } });
    leaveNumber();
    await box();
    save();
    expect(await screen.findByText(/Answer the question about your business/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('takes the name away with the number it belonged to, and leaves a typed one', async () => {
    call.mockResolvedValueOnce(matched(6, null));
    show(filled);
    expect(screen.getByText('Filled from the official register')).toBeTruthy();
    leaveNumber('11 111 111 111');
    await waitFor(() => expect(name().value).toBe(''));
    expect(screen.getByText(/The name went with the number/)).toBeTruthy();
    cleanup();

    call.mockResolvedValueOnce(matched(6, null));
    show(filled);
    type(name(), 'My own name');
    expect(screen.queryByText('Filled from the official register')).toBeNull();
    leaveNumber('11 111 111 111');
    await screen.findByText('Found in the official register');
    expect(name().value).toBe('My own name');
  });
});
