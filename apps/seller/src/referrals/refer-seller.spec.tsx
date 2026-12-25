// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import '../../test/confirm-question.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { ReferSeller } from './refer-seller.tsx';
import {
  OWN_REFERRAL_PATH,
  REFERRALS_PATH,
  REFERRAL_LINK_PATH,
  referralUrl,
  spacedCode,
  type BroughtShop,
  type EarnedReward,
  type OwnMembership,
  type OwnReferrals,
  type ReferralTerms,
} from './types.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string) => ({ ok: false as const, failure: { status, code } });
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;

const TERMS: ReferralTerms = {
  version: 1,
  currency: 'AUD',
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: null, amount: { amountMinor: '7500', months: 6 } },
  shop: { rate: { rateBps: 1000, months: 3, capMinor: '5000' }, amount: null },
  shopRateStart: 'GOAL',
};
const reward = (patch: Partial<EarnedReward> = {}): EarnedReward => ({
  kind: 'AMOUNT',
  rateBps: null,
  capMinor: '7500',
  usedMinor: '3140',
  currency: 'AUD',
  startsAt: '2026-01-01T00:00:00Z',
  endsAt: '2099-01-01T00:00:00Z',
  ...patch,
});
const shop = (patch: Partial<BroughtShop>): BroughtShop => ({
  number: 1,
  progress: 'waiting',
  joinedAt: null,
  goalEndsAt: null,
  rewarded: false,
  rewards: [],
  ...patch,
});
const own = (patch: Partial<OwnReferrals> = {}): OwnReferrals => ({
  terms: TERMS,
  code: 'ABCDEFGH2345',
  referrals: [],
  total: 0,
  ...patch,
});
const membership = (patch: Partial<OwnMembership> = {}): OwnMembership => ({
  progress: 'on-the-way',
  joinedAt: '2026-11-01T00:00:00Z',
  goalEndsAt: '2027-02-01T00:00:00Z',
  countedMinor: '99999',
  countedAt: '2026-12-20T00:00:00Z',
  rewards: [],
  terms: TERMS,
  ...patch,
});

/**
 * What each call answers now. By call and never "the next one": the page and the card of the store's
 * own referral read side by side, in no fixed order.
 */
let answers: { list: Answer; member: Answer; draw: Answer };

/** Shows the page; the store itself was not invited unless `member` says so. */
function show(list: Answer, member: Answer = ok({ referral: null })) {
  answers = { list, member, draw: ok(own()) };
  call.mockImplementation((method, path) =>
    Promise.resolve(
      method === 'POST' ? answers.draw : path === OWN_REFERRAL_PATH ? answers.member : answers.list,
    ),
  );
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <ReferSeller timeZone="Australia/Brisbane" csrfToken="tok" />
    </NextIntlClientProvider>,
  );
}
const row = async (name: string) =>
  within((await screen.findByRole('rowheader', { name })).closest('tr')!);

beforeEach(() => call.mockReset());
afterEach(cleanup);

describe('the invite', () => {
  it('keeps the code behind the # of the sign-up address, where no server sees it', () => {
    const url = new URL(referralUrl('https://seller.example/', 'ABCDEFGH2345'));
    expect(url.pathname + url.search).toBe('/sign-up');
    expect(url.hash).toBe('#invite=ABCDEFGH2345');
    expect(spacedCode('ABCDEFGH2345')).toBe('ABCD-EFGH-2345');
  });

  it("shows the code, the link, the QR and the admin's terms in words", async () => {
    show(ok(own()));
    expect((await screen.findByLabelText('Invite code')).getAttribute('value')).toBe(
      'ABCD-EFGH-2345',
    );
    expect(screen.getByLabelText('Invite link').getAttribute('value')).toBe(
      referralUrl(window.location.origin, 'ABCDEFGH2345'),
    );
    expect(screen.getByRole('img', { name: 'QR code for your invite link' })).toBeTruthy();
    const text = document.body.textContent;
    expect(text).toMatch(/\$75\.00 off your commission, to use within 6 months/);
    expect(text).toMatch(/10% commission for 3 months, saving up to .*\$50\.00/);
    expect(text).toMatch(/\$1,000\.00 of sales within 90 days/);
    expect(text).toContain('up to 10 shops in a calendar year');
    expect(text).toContain('When the new shop reaches the goal');
    expect(text).toContain('before these rewards');
  });

  it('says so when the new shop has its lower rate from the approval on', async () => {
    show(ok(own({ terms: { ...TERMS, shopRateStart: 'APPROVAL' } })));
    expect(await screen.findByText(/lower commission starts when it is approved/)).toBeTruthy();
  });

  it('draws the first code without a question', async () => {
    show(ok(own({ code: null })));
    const create = await screen.findByRole('button', { name: 'Create code' });
    fireEvent.click(create);
    expect(await screen.findByLabelText('Invite code')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('POST', REFERRAL_LINK_PATH, undefined, 'tok');
  });

  it('asks before a new code, and keeps the question open with the reason when it fails', async () => {
    show(ok(own()));
    fireEvent.click(await screen.findByRole('button', { name: 'New code…' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('stop working at once');
    expect(call.mock.calls.some(([method]) => method === 'POST')).toBe(false);
    answers.draw = no(500, 'internal');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create new code' }));
    expect(await within(dialog).findByText(/could not be created/)).toBeTruthy();
    answers.draw = ok(own({ code: 'ZZZZYYYYXXXX' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create new code' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Invite code').getAttribute('value')).toBe('ZZZZ-YYYY-XXXX'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reads the page again when the program closed meanwhile', async () => {
    show(ok(own({ code: null })));
    const create = await screen.findByRole('button', { name: 'Create code' });
    answers.draw = no(409, 'marketing.referrals-closed');
    answers.list = ok(own({ terms: null, code: null }));
    fireEvent.click(create);
    expect(await screen.findByText(/does not work while the program is closed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create code' })).toBeNull();
  });
});

describe('the shops it brought', () => {
  it('shows a number and the way, and one that waits without a date or a reason', async () => {
    show(
      ok(
        own({
          total: 5,
          referrals: [
            shop({ number: 5 }),
            shop({
              number: 4,
              progress: 'on-the-way',
              joinedAt: '2026-12-01T00:00:00Z',
              goalEndsAt: '2027-03-01T00:00:00Z',
            }),
            shop({
              number: 3,
              progress: 'reached',
              joinedAt: '2026-10-01T00:00:00Z',
              rewarded: true,
              rewards: [reward()],
            }),
            shop({ number: 2, progress: 'reached', joinedAt: '2026-09-01T00:00:00Z' }),
            shop({ number: 1, progress: 'ended', joinedAt: '2026-08-01T00:00:00Z' }),
          ],
        }),
      ),
    );
    const waiting = await row('Shop 5');
    expect(waiting.getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      '–',
      '–',
      'Waiting',
      '–',
    ]);
    expect((await row('Shop 4')).getByText('On the way')).toBeTruthy();
    const reached = await row('Shop 3');
    expect(reached.getByText(/\$75\.00 off your commission/)).toBeTruthy();
    expect(reached.getByText(/\$31\.40 used/)).toBeTruthy();
    expect((await row('Shop 2')).getByText('None: over your yearly limit')).toBeTruthy();
    expect((await row('Shop 1')).getByText('Ended')).toBeTruthy();
    expect(screen.getByText(/never its name or its sales/)).toBeTruthy();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
  });

  it('says when a rate starts later, when a reward is over, and when none can be read', async () => {
    const rate = { kind: 'RATE', rateBps: 850, capMinor: '5000', usedMinor: '0' } as const;
    show(
      ok(
        own({
          total: 140,
          referrals: [
            shop({
              number: 3,
              progress: 'reached',
              rewarded: true,
              rewards: [reward({ ...rate, startsAt: '2098-01-01T00:00:00Z' })],
            }),
            shop({
              number: 2,
              progress: 'reached',
              rewarded: true,
              rewards: [reward({ endsAt: '2020-01-02T00:00:00Z' })],
            }),
            shop({ number: 1, progress: 'reached', rewarded: true, rewards: null }),
          ],
        }),
      ),
    );
    const later = await row('Shop 3');
    expect(later.getByText('8.5% commission')).toBeTruthy();
    expect(later.getByText(/^From .*2098.* until .*2099/)).toBeTruthy();
    expect((await row('Shop 2')).getByText('Ended 2 Jan 2020, 10:00 am AEST')).toBeTruthy();
    expect((await row('Shop 1')).getByText("Couldn't be loaded now")).toBeTruthy();
    expect(screen.getByText('Showing the newest 3 of 140 shops.')).toBeTruthy();
  });

  it('stays while the program is closed to new shops', async () => {
    show(ok(own({ terms: null, total: 1, referrals: [shop({})] })));
    expect(await screen.findByText(/does not work while the program is closed/)).toBeTruthy();
    expect(await row('Shop 1')).toBeTruthy();
    expect(screen.queryByLabelText('Invite code')).toBeNull();
  });
});

describe('a store that was invited itself', () => {
  it('sees its way to the goal, never full before it is there', async () => {
    show(ok(own()), ok({ referral: membership() }));
    const bar = await screen.findByRole('progressbar', { name: 'Way to the goal' });
    expect(bar.getAttribute('aria-valuenow')).toBe('99');
    expect(screen.getByText(/\$999\.99 of .*\$1,000\.00/)).toBeTruthy();
    expect(screen.getByText('None yet')).toBeTruthy();
  });

  it('is told only that it has nothing to do while it waits', async () => {
    show(ok(own()), ok({ referral: membership({ progress: 'waiting', countedMinor: '100000' }) }));
    expect(await screen.findByText(/nothing for you to do\. The status changes/)).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
  });

  it('sees what the terms of its own day give, also a lower rate that does not wait', async () => {
    const terms: ReferralTerms = {
      ...TERMS,
      shop: { rate: { rateBps: 700, months: 4, capMinor: null }, amount: null },
      shopRateStart: 'APPROVAL',
    };
    show(ok(own()), ok({ referral: membership({ terms }) }));
    expect(await screen.findByText('7% commission for 4 months')).toBeTruthy();
    expect(screen.getByText(/does not wait for the goal/)).toBeTruthy();
    expect(screen.queryByText(/Reach the goal to get your reward/)).toBeNull();
  });

  it('is not promised more once it ended', async () => {
    show(ok(own()), ok({ referral: membership({ progress: 'ended' }) }));
    expect(await screen.findByText('None')).toBeTruthy();
    expect(screen.queryByText('None yet')).toBeNull();
  });

  it('fails on its own, with a retry', async () => {
    show(ok(own()), no(500, 'internal'));
    expect(await screen.findByText(/how your store is doing/)).toBeTruthy();
    expect(await screen.findByLabelText('Invite code')).toBeTruthy();
    answers.member = ok({ referral: membership() });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Your store was invited')).toBeTruthy();
  });
});

describe('when the page cannot be shown', () => {
  it('says the program is not open, or the role cannot open it, in one text', async () => {
    for (const answer of [no(503, 'marketing.unavailable'), no(403, 'forbidden')]) {
      show(answer);
      expect(await screen.findByText('Refer a seller is not available')).toBeTruthy();
      cleanup();
    }
  });

  it('offers a retry when the read failed', async () => {
    show(no(500, 'internal'));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(call.mock.calls.filter(([, path]) => path === REFERRALS_PATH)).toHaveLength(2),
    );
  });
});
