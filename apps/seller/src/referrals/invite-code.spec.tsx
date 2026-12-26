// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

// Seller sign-up journey PR 4.3: the code of an invite link goes from the sign-up page to step 1 of
// the setup, where the new shop joins under the terms it was shown.

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SignUpForm } from '../auth/sign-up-form.tsx';
import { BusinessForm } from '../setup/business-form.tsx';
import type { FormDescriptors, MyFile } from '../setup/types.ts';
import type { InviteProgram } from './invite-code-card.tsx';
import {
  inviteCodeOf,
  keepInvite,
  OPEN_CODE_PATH,
  recallInvite,
  recallInviteFor,
} from './invite-code.ts';
import { OWN_REFERRAL_PATH, referralUrl, type ReferralTerms } from './types.ts';

const CODE = 'K7QM4XPD2RWA';
const OTHER = 'AAAABBBBCCCC';
const terms: ReferralTerms = {
  version: 3,
  currency: 'AUD',
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: null, amount: { amountMinor: '7500', months: 6 } },
  shop: { rate: { rateBps: 1000, months: 3, capMinor: '5000' }, amount: null },
  shopRateStart: 'GOAL',
};
const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true, status: 200, body }) as never;
const refused = (status: number, code: string) =>
  ({ ok: false, failure: { status, code } }) as never;
const offer = (version = 3) =>
  ok({ store: { slug: 'noor', name: 'Noor Grocers' }, terms: { ...terms, version } });
/** The answers of the two routes; a list is answered one after the other, the last one for good. */
function answers(routes: Readonly<Record<string, readonly never[]>>) {
  const left = Object.fromEntries(Object.entries(routes).map(([path, all]) => [path, [...all]]));
  call.mockImplementation((_method, path) => {
    const queue = left[path];
    if (queue === undefined) throw new Error(`unexpected call: ${path}`);
    return Promise.resolve(queue.length > 1 ? queue.shift()! : queue[0]!);
  });
}
const joins = () => call.mock.calls.filter(([, path]) => path === OWN_REFERRAL_PATH);

const wrap = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/sign-up');
});
afterEach(cleanup);

describe('an invite code as typed or pasted', () => {
  it.each([
    [CODE, CODE],
    ['k7qm-4xpd 2rwa', CODE],
    ['O123-4567-89IL', '012345678911'],
    [referralUrl('https://seller.example', CODE), CODE],
    ['invite=', null],
    ['K7QM', null],
    ['K7QM4XPD2RWU', null],
    ['https://seller.example/sign-up', null],
    ['', null],
  ])('%s', (text, code) => expect(inviteCodeOf(text)).toBe(code));
});

describe('the invite link on the sign-up page', () => {
  const show = () => wrap(<SignUpForm open />);
  const at = (fragment: string) => window.history.replaceState(null, '', `/sign-up#${fragment}`);

  it('takes the code out of the address, says who invites and keeps it for the setup', async () => {
    answers({ [OPEN_CODE_PATH]: [offer()] });
    at(`invite=${CODE}`);
    show();
    expect(await screen.findByText('Noor Grocers invited you to sell on Mondapac.')).toBeTruthy();
    expect(screen.getByText(/10% commission for 3 months, saving up to \$50/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith('POST', OPEN_CODE_PATH, { code: CODE });
    expect(window.location.hash).toBe('');
    expect(recallInvite()).toBe(CODE);
  });

  it('says that a code does not work, drops it and leaves the form', async () => {
    answers({ [OPEN_CODE_PATH]: [refused(404, 'marketing.referral-code-not-found')] });
    at(`invite=${CODE}`);
    show();
    expect(await screen.findByText("This invite code doesn't work")).toBeTruthy();
    expect(recallInvite()).toBeNull();
    expect(screen.getByRole('button', { name: 'Create my seller account' })).toBeTruthy();
  });

  it('says so without asking for a link that was cut off, also in place of an older code', async () => {
    keepInvite(OTHER);
    at('invite=K7Q%');
    show();
    expect(await screen.findByText("This invite code doesn't work")).toBeTruthy();
    expect(recallInvite()).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the code and says so while it cannot be read', async () => {
    answers({ [OPEN_CODE_PATH]: [refused(503, 'marketing.unavailable')] });
    at(`invite=${CODE}`);
    show();
    expect(await screen.findByText(/We can't show your invite right now/)).toBeTruthy();
    expect(recallInvite()).toBe(CODE);
  });

  it('gives the code to the address that signs up, and to no other', () => {
    keepInvite(CODE, 'amina@example.com');
    expect(recallInviteFor('karim@example.com')).toBeNull();
    expect(recallInviteFor(' Amina@Example.com')).toBe(CODE);
    // One nobody signed up with yet becomes the first one's.
    keepInvite(CODE);
    expect(recallInviteFor('karim@example.com')).toBe(CODE);
    expect(recallInviteFor('amina@example.com')).toBeNull();
  });

  it('asks nothing without a link', async () => {
    show();
    await screen.findByLabelText('Email');
    expect(call).not.toHaveBeenCalled();
  });
});

describe('Who told you about us, in step 1', () => {
  // Every detail is saved already, so a press sends nothing but the code.
  const file = {
    version: 6,
    status: 'details-incomplete',
    submission: null,
    general: {
      storeName: null,
      businessName: 'Noor Pty Ltd',
      phone: '0400 000 000',
      contactEmail: null,
    },
    identifier: null,
    taxRegistration: { registered: false, effectiveFrom: null },
    registerResult: null,
  } as unknown as MyFile;
  const descriptors = {
    identifier: {
      scheme: 'abn',
      labelKey: 'sellers.business-identifier.abn',
      required: false,
      maxLength: 20,
    },
    phone: { maxLength: 20 },
  } as unknown as FormDescriptors;
  const show = (invite: InviteProgram | null = { joined: null }, of: MyFile = file) =>
    wrap(
      <BusinessForm
        file={of}
        descriptors={descriptors}
        csrfToken="t"
        signInEmail="a@b.co"
        invite={invite}
      />,
    );
  const field = () => screen.getByLabelText<HTMLInputElement>(/^Invite code/);
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  const press = () => fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  const invited = () => screen.findByText(/Noor Grocers invited you/);
  const wentOn = () =>
    waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/store'));

  it('is not there while the program is not open, and the step goes on', async () => {
    keepInvite(CODE);
    show(null);
    expect(screen.queryByLabelText(/^Invite code/)).toBeNull();
    press();
    await wentOn();
    expect(call).not.toHaveBeenCalled();
  });

  it('brings the code of the link and joins under the terms on show', async () => {
    keepInvite(CODE);
    answers({ [OPEN_CODE_PATH]: [offer()], [OWN_REFERRAL_PATH]: [ok({ terms })] });
    show();
    await invited();
    expect(field().value).toBe(CODE);
    press();
    await wentOn();
    expect(joins()).toEqual([['POST', OWN_REFERRAL_PATH, { code: CODE, termsVersion: 3 }, 't']]);
    expect(recallInvite()).toBeNull();
    expect(screen.queryByLabelText(/^Invite code/)).toBeNull();
    expect(screen.getByText(/Your invite code is added/)).toBeTruthy();
  });

  it('takes a pasted link', async () => {
    answers({ [OPEN_CODE_PATH]: [offer()] });
    show();
    type(referralUrl('https://seller.example', CODE));
    await invited();
    expect(field().value).toBe(CODE);
  });

  it('goes on without a code, and forgets the one that was emptied', async () => {
    keepInvite(CODE);
    answers({ [OPEN_CODE_PATH]: [offer()] });
    show();
    await invited();
    type('');
    expect(screen.queryByText(/Noor Grocers invited you/)).toBeNull();
    press();
    await wentOn();
    expect(joins()).toEqual([]);
    expect(recallInvite()).toBeNull();
  });

  it('shows new terms first and joins under them at the next press', async () => {
    answers({
      [OPEN_CODE_PATH]: [offer(3), offer(4)],
      [OWN_REFERRAL_PATH]: [refused(409, 'marketing.changed'), ok({ terms })],
    });
    show();
    type(CODE);
    await invited();
    press();
    expect(await screen.findByText(/Read what you get below, then save again/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    press();
    await wentOn();
    expect(joins().map(([, , body]) => body)).toEqual([
      { code: CODE, termsVersion: 3 },
      { code: CODE, termsVersion: 4 },
    ]);
  });

  it('never joins before the terms were on the page', async () => {
    let answer: (value: never) => void = () => undefined;
    call.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    call.mockResolvedValue(offer());
    show();
    type(CODE);
    press();
    expect(await screen.findByText(/Read what you get below, then save again/)).toBeTruthy();
    answer(offer());
    expect(joins()).toEqual([]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps the answer of the code typed last', async () => {
    let first: (value: never) => void = () => undefined;
    call.mockImplementationOnce(() => new Promise((resolve) => (first = resolve)));
    call.mockResolvedValueOnce(refused(404, 'marketing.referral-code-not-found'));
    show();
    type(CODE);
    type(OTHER);
    expect(await screen.findByText(/This invite code doesn't work/)).toBeTruthy();
    first(offer());
    await Promise.resolve();
    expect(screen.queryByText(/Noor Grocers invited you/)).toBeNull();
  });

  it('says that a code is too short, on the field', async () => {
    show();
    type('K7QM');
    press();
    expect(await screen.findByText(/An invite code has 12 letters and numbers/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(call).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each([
    [404, 'marketing.referral-code-not-found', /This invite code doesn't work/],
    [409, 'marketing.referral-not-eligible', /Your store can't use this invite code/],
  ])('stays when the join is refused with %s %s', async (status, code, text) => {
    answers({ [OPEN_CODE_PATH]: [offer()], [OWN_REFERRAL_PATH]: [refused(status, code)] });
    show();
    type(CODE);
    await invited();
    press();
    expect(await screen.findByText(text)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(router.push).not.toHaveBeenCalled();
    type('');
    press();
    await wentOn();
  });

  it('goes on at the next press while codes cannot be checked, and keeps the code of the link', async () => {
    keepInvite(CODE);
    answers({
      [OPEN_CODE_PATH]: [offer()],
      [OWN_REFERRAL_PATH]: [refused(503, 'marketing.unavailable')],
    });
    show();
    await invited();
    press();
    expect(await screen.findByText(/We can't check invite codes right now/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    press();
    await wentOn();
    expect(recallInvite()).toBe(CODE);
  });

  it('goes on when only the answer to the join was lost', async () => {
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path === OPEN_CODE_PATH
          ? offer()
          : method === 'GET'
            ? ok({ referral: { terms } })
            : refused(503, 'access.unavailable'),
      ),
    );
    show();
    type(CODE);
    await invited();
    press();
    await wentOn();
    expect(screen.getByText(/Your invite code is added/)).toBeTruthy();
  });

  it('holds the code still while the details are saved', async () => {
    let saved: (value: never) => void = () => undefined;
    call.mockImplementation((_method, path) =>
      path === OPEN_CODE_PATH
        ? Promise.resolve(offer())
        : path === OWN_REFERRAL_PATH
          ? Promise.resolve(ok({ terms }))
          : new Promise((resolve) => (saved = resolve)),
    );
    show();
    type(CODE);
    await invited();
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0411 111 111' } });
    press();
    await waitFor(() => expect(field().readOnly).toBe(true));
    expect(joins()).toEqual([]);
    saved(ok({ version: 7 }));
    await wentOn();
  });

  it('moves the focus to a problem of the whole page, not to a bad code', async () => {
    answers({
      [OPEN_CODE_PATH]: [refused(404, 'marketing.referral-code-not-found')],
      'sellers/my-file/general': [refused(409, 'conflict.stale')],
    });
    show();
    type(CODE);
    await screen.findByText(/This invite code doesn't work/);
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0411 111 111' } });
    press();
    const message = await screen.findByText(/changed somewhere else/);
    await waitFor(() => expect(document.activeElement?.contains(message)).toBe(true));
  });

  it('does not join while a detail is missing', async () => {
    answers({ [OPEN_CODE_PATH]: [offer()] });
    show({ joined: null }, { ...file, taxRegistration: null });
    type(CODE);
    await invited();
    press();
    expect(await screen.findByText('Choose Yes or No.')).toBeTruthy();
    expect(joins()).toEqual([]);
  });

  it('joins without withdrawing an application that waits for review', async () => {
    answers({ [OPEN_CODE_PATH]: [offer()], [OWN_REFERRAL_PATH]: [ok({ terms })] });
    show({ joined: null }, { ...file, status: 'awaiting-review' });
    type(CODE);
    await invited();
    press();
    await wentOn();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(joins()).toHaveLength(1);
  });

  it('shows what the shop joined under, with no field', () => {
    show({ joined: terms });
    expect(screen.queryByLabelText(/^Invite code/)).toBeNull();
    expect(screen.getByText(/Your invite code is added/)).toBeTruthy();
    expect(screen.getByText(/Deliver \$1,000/)).toBeTruthy();
  });
});
