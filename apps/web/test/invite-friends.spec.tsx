// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetClub } from '../src/account/club/club-api.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { myInvitesOf, receivedOf } from '../src/account/invite/invite-api.ts';
import { InvitePage } from '../src/account/invite/invite-page.tsx';
import { RewardsPage } from '../src/account/rewards/rewards-page.tsx';
import { forgetWallet } from '../src/account/wallet-api.ts';
import { reportedPath } from '../src/analytics/page-path.ts';
import { FriendInvite, FriendInviteUnread } from '../src/invite/friend-invite.tsx';
import { friendOfferOf } from '../src/invite/friend-offer.ts';
import {
  clearInvite,
  keepFriendCode,
  keepInvite,
  readFriendCode,
  readInvite,
} from '../src/invite/invite-cookie.ts';
import { InviteJoiner, InviteSignUpLine } from '../src/invite/invite-ui.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadAccount } from '../src/storefront/source.ts';

// Invite friends on the buyer site (marketing plan PR 3.4): the friend's link, the prompt after a
// sign-up, the buyer's own invite page and its card on Rewards. Nothing is used without a click, a
// program in test mode is not offered, and no reason is given for a refusal or a wait.

// One object, as Next gives.
const router = { push: () => undefined, refresh: () => undefined, replace: () => undefined };
vi.mock('next/navigation', () => ({
  usePathname: () => '/account/invite',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
  notFound: () => undefined,
}));

const CODE = 'ABCDEFGH2345';
const ME = 'GET promotions/referral/me';
const INVITE = 'GET promotions/referral/invite';
const APPLY = 'POST promotions/referral/apply';
const SESSION = 'GET identity/customer/session';

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer | (() => Answer)>;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const found = answers[`${init?.method ?? 'GET'} ${url.replace(/^\/api\//, '')}`];
  const { status, body } = (typeof found === 'function' ? found() : found) ?? { status: 404 };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});
const applied = () =>
  fetchMock.mock.calls
    .filter(([url, init]) => `${init?.method} ${url}` === 'POST /api/promotions/referral/apply')
    .map(([, init]) => JSON.parse(init!.body as string) as unknown);

const CREDIT = {
  creditMinor: '1000',
  couponMinor: null,
  couponDays: null,
  couponMinSpendMinor: null,
};
const COUPON = {
  creditMinor: null,
  couponMinor: '800',
  couponDays: 30,
  couponMinSpendMinor: '4000',
};
const offer = {
  refereeRewardMinor: '800',
  referee: COUPON,
  currency: 'AUD',
  minFirstOrderMinor: '5000',
  qualifyWithinDays: 30,
};
const me = (over: Record<string, unknown> = {}): Answer => ({
  status: 200,
  body: {
    ...offer,
    code: CODE,
    referrerRewardMinor: '1000',
    referrer: CREDIT,
    testMode: false,
    maxRewarded: 10,
    pending: 1,
    qualified: 2,
    earnedMinor: '2000',
    ...over,
  },
});
const received = (state: string | null, canJoin = false): Answer => ({
  status: 200,
  body: {
    canJoin,
    invite:
      state === null
        ? null
        : {
            state,
            refereeRewardMinor: '800',
            referee: COUPON,
            currency: 'AUD',
            minFirstOrderMinor: '5000',
            expiresAt: '2027-01-24T15:00:00Z',
          },
  },
});
const NONE: Answer = { status: 404, body: { code: 'promotions.not-found' } };
const NOT_ELIGIBLE: Answer = { status: 409, body: { code: 'promotions.referral-not-eligible' } };
const signedOut: Answer = { status: 401, body: { code: 'access.unauthenticated' } };

const writeText = vi.fn<(text: string) => Promise<void>>();
beforeEach(() => {
  answers = {
    [SESSION]: {
      status: 200,
      body: {
        accountId: 'a1',
        email: 'jo@example.com',
        displayName: 'Jo',
        csrfToken: 'csrf-1',
        marketTimezone: 'Australia/Brisbane',
      },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET promotions/coupons/mine': {
      status: 200,
      body: { coupons: [], canAddCode: true, firstOrder: null },
    },
    'GET wallet/me': { status: 404, body: { code: 'wallet.disabled' } },
    'GET memberships/me/club': { status: 404, body: { code: 'memberships.club-closed' } },
    [ME]: me(),
    [INVITE]: received(null),
    [APPLY]: { status: 200, body: { status: 'PENDING', expiresAt: '2027-01-24T15:00:00Z' } },
  };
  forgetCsrfToken();
  forgetWallet();
  forgetClub();
  clearInvite();
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

function Login() {
  const { loginOpen, signOut } = useStore();
  return (
    <>
      <output data-testid="login">{loginOpen ? 'open' : 'closed'}</output>
      <button type="button" onClick={() => void signOut()}>
        Leave
      </button>
    </>
  );
}
const show = (children: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <Login />
        <main>{children}</main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
async function account(page: ReactNode) {
  const sample = await loadAccount();
  return show(
    <AccountArea
      source={{ ...sample, live: true, orders: [], marketTimezone: 'Australia/Brisbane' }}
    >
      {page}
    </AccountArea>,
  );
}
const region = (name: string) => screen.findByRole('region', { name });
const button = (name: string) => screen.findByRole('button', { name });

describe('the relay and the reports', () => {
  it('lets a buyer read their invites and use a code, and nothing of an admin', () => {
    expect(isSessionPathAllowed('GET', ['promotions', 'referral', 'me'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['promotions', 'referral', 'invite'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['promotions', 'referral', 'apply'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['promotions', 'referral', 'me'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['promotions', 'referral', 'apply'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['promotions', 'admin', 'referrals'])).toBe(false);
  });

  it('never reports the friend’s code of a link', () => {
    expect(reportedPath(`/invite/friend/${CODE}`, '?utm_source=x')).toBe('/invite');
  });
});

describe('reading the answers', () => {
  it('shows no half of a promise: a part that cannot be read fails the whole', () => {
    expect(friendOfferOf(offer)).toEqual({
      reward: {
        total: { amount: 800, currency: 'AUD' },
        credit: null,
        coupon: {
          amount: { amount: 800, currency: 'AUD' },
          days: 30,
          minSpend: { amount: 4000, currency: 'AUD' },
        },
        points: null,
      },
      minOrder: { amount: 5000, currency: 'AUD' },
      days: 30,
    });
    expect(friendOfferOf({ ...offer, minFirstOrderMinor: '0' })?.minOrder).toBeNull();
    for (const wrong of [
      { refereeRewardMinor: '0' },
      { refereeRewardMinor: 800 },
      { currency: 'aud' },
      { qualifyWithinDays: 0 },
      { minFirstOrderMinor: '50.00' },
      { referee: { ...COUPON, couponMinSpendMinor: undefined } },
      { referee: { ...CREDIT, creditMinor: null } },
      { referee: null },
      { referee: { ...COUPON, points: 0 } },
      { referee: { ...COUPON, points: '500' } },
    ]) {
      expect(friendOfferOf({ ...offer, ...wrong })).toBeUndefined();
    }
  });

  it('reads points beside money or alone, with their name', () => {
    const points = { ...CREDIT, creditMinor: null, points: 500 };
    const only = { ...offer, refereeRewardMinor: '0', referee: points };
    expect(friendOfferOf({ ...only, pointsName: 'Mondapoint' })?.reward).toEqual({
      total: { amount: 0, currency: 'AUD' },
      credit: null,
      coupon: null,
      points: { count: 500, name: 'Mondapoint' },
    });
    expect(friendOfferOf({ ...only, pointsName: null })?.reward.points?.name).toBeNull();
    // A sum of money with no credit and no coupon contradicts itself.
    expect(friendOfferOf({ ...only, refereeRewardMinor: '100' })).toBeUndefined();
    const body = me().body as Record<string, unknown>;
    expect(myInvitesOf({ ...body, earnedPoints: 700 })?.earnedPoints).toBe(700);
    expect(myInvitesOf({ ...body, earnedPoints: -1 })).toBeUndefined();
  });

  it('takes a program in test mode as none, and an answer without the flag as unreadable', () => {
    const body = me().body as Record<string, unknown>;
    expect(myInvitesOf({ ...body, testMode: true })).toBeNull();
    expect(myInvitesOf({ ...body, testMode: undefined })).toBeUndefined();
    expect(myInvitesOf({ ...body, code: '../x' })).toBeUndefined();
    expect(myInvitesOf({ ...body, earnedMinor: '-1' })).toBeUndefined();
    expect(myInvitesOf(body)?.waiting).toBe(1);
  });

  it('knows three states of a received invite and no fourth', () => {
    const body = (state: string) => received(state).body as Record<string, unknown>;
    expect(receivedOf(body('waiting'))?.invite?.state).toBe('waiting');
    expect(receivedOf(body('held'))).toBeUndefined();
  });
});

describe('the kept invitation', () => {
  it('is one at a time: the link opened last wins', () => {
    keepInvite('abcDEF123456', 'Green Grocer');
    keepFriendCode(CODE);
    expect(readFriendCode()).toBe(CODE);
    expect(readInvite()).toBeNull();
    keepInvite('abcDEF123456', 'Green Grocer');
    expect(readFriendCode()).toBeNull();
    expect(readInvite()?.token).toBe('abcDEF123456');
    keepFriendCode('no code!');
    expect(readInvite()?.token).toBe('abcDEF123456');
    clearInvite();
    expect(readInvite()).toBeNull();
  });

  it('is named on the sign-up form, where Not now forgets it', async () => {
    keepFriendCode(CODE);
    show(<InviteSignUpLine />);
    expect(await screen.findByText(/You have a friend’s invite\./)).toBeTruthy();
    fireEvent.click(await button('Not now'));
    expect(readFriendCode()).toBeNull();
    expect(screen.queryByText(/a friend’s invite/)).toBeNull();
  });
});

describe('the page of a friend’s link', () => {
  const page = () => <FriendInvite code={CODE} offer={friendOfferOf(offer)!} />;

  it('does not call the link over while the invite cannot be read, and reads it again', async () => {
    const refresh = vi.spyOn(router, 'refresh');
    show(<FriendInviteUnread />);
    expect(screen.getByText(/Try the link again in a moment/)).toBeTruthy();
    expect(screen.queryByText(/no longer valid/)).toBeNull();
    expect(screen.queryByText(/^It still does not open/)).toBeNull();
    fireEvent.click(await button('Try again'));
    expect(refresh).toHaveBeenCalledTimes(1);
    // Still on this page after the read: it says so, and can be tried once more.
    expect((await screen.findByText(/^It still does not open/)).getAttribute('role')).toBe(
      'status',
    );
    fireEvent.click(await button('Try again'));
    expect(refresh).toHaveBeenCalledTimes(2);
    refresh.mockRestore();
  });

  it('says what a visitor gets and what it takes, keeps the code and uses nothing', async () => {
    answers[SESSION] = signedOut;
    show(page());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'A friend invited you to Mondapac',
    );
    expect(
      screen.getByText('Get A$8 in rewards after your first order is delivered.'),
    ).toBeTruthy();
    const how = await region('How it works');
    expect(how.textContent).toContain('A$50 or more of products from one store');
    expect(how.textContent).toContain('within 30 days');
    expect(how.textContent).toContain('A coupon for A$8 off');
    expect(how.textContent).toContain('on an order of A$40 or more. It is good for 30 days.');
    expect(screen.getByRole('link', { name: 'Create account' }).getAttribute('href')).toBe(
      '/account?create=1',
    );
    await waitFor(() => expect(readFriendCode()).toBe(CODE));
    fireEvent.click(await button('Sign in'));
    expect(screen.getByTestId('login').textContent).toBe('open');
    expect(applied()).toEqual([]);
  });

  it('asks a signed-in new buyer once, not in the shell too, and uses the code on the click', async () => {
    answers[INVITE] = received(null, true);
    show(
      <>
        <InviteJoiner />
        {page()}
      </>,
    );
    const use = await button('Use the invite');
    expect(readFriendCode()).toBeNull();
    expect(applied()).toEqual([]);
    fireEvent.click(use);
    const said = await screen.findByText('The invite is on your account.');
    expect(applied()).toEqual([{ code: CODE }]);
    await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true));
    expect(screen.getByRole('link', { name: 'See your invite' }).getAttribute('href')).toBe(
      '/account/invite',
    );
  });

  it('tells a buyer who cannot use it at once, without a reason', async () => {
    show(page());
    expect(await screen.findByText('This account can’t use this invite.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use the invite' })).toBeNull();
    expect(applied()).toEqual([]);
  });
});

describe('the prompt after a sign-up', () => {
  it('offers the kept invite, uses it only on the click, and forgets it', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    show(<InviteJoiner />);
    const use = await button('Use the invite');
    expect(applied()).toEqual([]);
    fireEvent.click(use);
    expect(await screen.findByText('The invite is on your account.')).toBeTruthy();
    expect(readFriendCode()).toBeNull();
    fireEvent.click(await button('Dismiss'));
    expect(screen.queryByText('The invite is on your account.')).toBeNull();
  });

  it('No thanks forgets it and uses nothing', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    show(<InviteJoiner />);
    fireEvent.click(await button('No thanks'));
    expect(readFriendCode()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use the invite' })).toBeNull();
    expect(applied()).toEqual([]);
  });

  it.each([
    ['a refusal', NOT_ELIGIBLE, 'This account can’t use this invite.', null],
    ['a code nobody has', NONE, 'This invite link is no longer valid.', null],
    ['an outage', { status: 503 }, 'We could not use the invite just now. Try again.', CODE],
    ['too many tries', { status: 429 }, 'Too many tries. Wait a moment and try again.', CODE],
  ])('words %s, and keeps the code only for another try', async (_name, answer, text, kept) => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    answers[APPLY] = answer;
    show(<InviteJoiner />);
    fireEvent.click(await button('Use the invite'));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(readFriendCode()).toBe(kept);
    expect(screen.queryByRole('button', { name: 'Use the invite' }) !== null).toBe(kept !== null);
  });

  it('asks to sign in again when the session ended, and then offers the invite again', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    answers[APPLY] = signedOut;
    show(<InviteJoiner />);
    fireEvent.click(await button('Use the invite'));
    expect(await screen.findByText('Sign in again to use the invite.')).toBeTruthy();
    fireEvent.click(await button('Sign in'));
    expect(screen.getByTestId('login').textContent).toBe('open');
    expect(await button('Use the invite')).toBeTruthy();
    expect(readFriendCode()).toBe(CODE);
  });

  it('refuses nothing while it cannot be read whether the invite was used already', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    answers[APPLY] = NOT_ELIGIBLE;
    show(<InviteJoiner />);
    const use = await button('Use the invite');
    answers[INVITE] = { status: 503 };
    fireEvent.click(use);
    expect(
      await screen.findByText('We could not use the invite just now. Try again.'),
    ).toBeTruthy();
    expect(readFriendCode()).toBe(CODE);
  });

  it('knows an invite whose answer was lost on the way', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    answers[APPLY] = () => {
      answers[INVITE] = received('waiting');
      answers[APPLY] = NOT_ELIGIBLE;
      return { status: 503 };
    };
    show(<InviteJoiner />);
    fireEvent.click(await button('Use the invite'));
    await screen.findByText('We could not use the invite just now. Try again.');
    fireEvent.click(await button('Use the invite'));
    expect(await screen.findByText('The invite is on your account.')).toBeTruthy();
    expect(readFriendCode()).toBeNull();
  });

  it('does not come back for a code that was used or refused on the page of the link', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    answers[APPLY] = NONE;
    function Visit() {
      const [isThere, setIsThere] = useState(true);
      return (
        <>
          <InviteJoiner />
          {isThere ? <FriendInvite code={CODE} offer={friendOfferOf(offer)!} /> : null}
          <button type="button" onClick={() => setIsThere(false)}>
            Go on
          </button>
        </>
      );
    }
    show(<Visit />);
    fireEvent.click(await button('Use the invite'));
    await screen.findByText('This invite link is no longer valid.');
    fetchMock.mockClear();
    fireEvent.click(await button('Go on'));
    expect(screen.queryByRole('button', { name: 'Use the invite' })).toBeNull();
    // Nothing is even asked again.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still asks when it cannot be read whether the buyer may', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = { status: 503 };
    show(<InviteJoiner />);
    expect(await button('Use the invite')).toBeTruthy();
  });

  it('is forgotten when the buyer signs out', async () => {
    keepFriendCode(CODE);
    answers[INVITE] = received(null, true);
    answers['POST identity/customer/sign-out'] = { status: 200 };
    show(<InviteJoiner />);
    await button('Use the invite');
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(readFriendCode()).toBeNull());
  });
});

describe('/account/invite', () => {
  it('asks a buyer who never ordered to order first, and offers no link', async () => {
    answers[ME] = me({ code: null, pending: 0, qualified: 0, earnedMinor: '0' });
    await account(<InvitePage />);
    const first = 'Place your first order to get your own invite link.';
    expect(await screen.findByText(first)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Start shopping' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('heading', { name: 'How it works' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Your invites' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
    cleanup();
    // One who came by a friend's invite is led to the shop by that card, once.
    answers[INVITE] = received('waiting');
    await account(<InvitePage />);
    expect(await screen.findByText(first)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Start shopping' })).toHaveLength(1);
    cleanup();
    await account(<RewardsPage />);
    expect(await screen.findByText(first)).toBeTruthy();
    expect(screen.queryByText('Share your invite')).toBeNull();
  });

  const link = `${window.location.origin}/invite/friend/${CODE}`;

  it('gives the link, the code and the QR code to share, and copies them', async () => {
    await account(<InvitePage />);
    const share = await region('Give A$8, get A$10');
    await waitFor(() =>
      expect(within(share).getByLabelText<HTMLInputElement>('Your invite link').value).toBe(link),
    );
    expect(within(share).getByRole('img', { name: 'QR code of your invite link' })).toBeTruthy();
    fireEvent.click(within(share).getByRole('button', { name: 'Copy link' }));
    expect(await within(share).findByText('Link copied.')).toBeTruthy();
    fireEvent.click(within(share).getByRole('button', { name: 'Copy code' }));
    expect(await within(share).findByText('Code copied.')).toBeTruthy();
    expect(writeText.mock.calls).toEqual([[link], [CODE]]);
    writeText.mockRejectedValue(new Error('denied'));
    fireEvent.click(within(share).getByRole('button', { name: 'Copy link' }));
    expect(await within(share).findByText(/We could not copy it\./)).toBeTruthy();
  });

  it('tells points as points, beside money or alone, and where they are used', async () => {
    const points = { ...CREDIT, creditMinor: null, points: 500 };
    answers[ME] = me({
      refereeRewardMinor: '0',
      referee: points,
      referrer: { ...COUPON, creditMinor: '200', points: 1 },
      pointsName: 'Mondapoint',
      earnedMinor: '0',
      earnedPoints: 1500,
    });
    await account(<InvitePage />);
    const share = await region('Your friend gets 500 points, you get A$10 and 1 point');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(within(share).getByRole('button', { name: 'WhatsApp' }));
    expect(decodeURIComponent(String(open.mock.calls[0]?.[0]))).toContain('get 500 points after');
    open.mockRestore();
    const how = await region('How it works');
    expect(within(how).getByText('500 points')).toBeTruthy();
    expect(
      within(how).getByText('A$2 of store credit, a coupon for A$8 off and 1 point'),
    ).toBeTruthy();
    expect(within(how).getAllByText(/^Our points are called Mondapoint\. You can/)).toHaveLength(1);
    expect((await region('Your invites')).textContent).toContain('You earned1,500 points');
  });

  it('opens WhatsApp and the mail app with the link, and has no link that holds the code', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await account(<InvitePage />);
    const share = await region('Give A$8, get A$10');
    fireEvent.click(within(share).getByRole('button', { name: 'WhatsApp' }));
    fireEvent.click(within(share).getByRole('button', { name: 'Email' }));
    const text = `Join me on Mondapac and get A$8 in rewards after your first order is delivered. Conditions apply. ${link}`;
    expect(open.mock.calls.map(([to, target]) => [decodeURIComponent(String(to)), target])).toEqual(
      [
        [`https://wa.me/?text=${text}`, '_blank'],
        [`mailto:?subject=An invite to Mondapac&body=${text}`, '_self'],
      ],
    );
    const addresses = [...document.querySelectorAll('a')].map((one) => one.href);
    expect(addresses.filter((one) => one.includes(CODE))).toEqual([]);
    open.mockRestore();
  });

  it('counts the invites and says the terms, naming no friend and no reason', async () => {
    await account(<InvitePage />);
    const yours = await region('Your invites');
    expect([...yours.querySelectorAll('dl > div')].map((row) => row.textContent)).toEqual([
      'Joined, reward to come1',
      'Rewarded2',
      'You earnedA$20',
      'Rewards left8',
    ]);
    const how = await region('How it works');
    expect(how.textContent).toContain('A$10 of store credit');
    expect(how.textContent).toContain('A coupon for A$8 off');
    expect(how.textContent).toContain('A$50 or more of products from one store');
    expect(how.textContent).toContain('up to 10 friends');
    expect(document.body.textContent).not.toMatch(/fraud|held|review|same address/i);
  });

  it('stops sharing once every reward is taken', async () => {
    answers[ME] = me({ qualified: 10 });
    await account(<InvitePage />);
    const share = await region('Give A$8, get A$10');
    expect(share.textContent).toContain('You were rewarded for 10 friends');
    expect(within(share).queryByRole('button')).toBeNull();
    expect(document.body.textContent).not.toContain(CODE);
  });

  it.each([
    ['in test mode', me({ testMode: true })],
    ['off', NONE],
  ])(
    'offers nothing while the program is %s, and keeps the invite of before',
    async (_n, answer) => {
      answers[ME] = answer;
      const { unmount } = await account(<InvitePage />);
      expect(await screen.findByText('Invites are not open right now')).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/A\$|ABCDEFGH/);
      unmount();
      answers[INVITE] = received('waiting');
      await account(<InvitePage />);
      const got = await region('You joined with a friend’s invite');
      // 15:00 UTC is the next day in Brisbane.
      expect(got.textContent).toContain('It must be delivered by Jan 25, 2027.');
      expect(within(got).getByText('A coupon for A$8 off')).toBeTruthy();
      expect(screen.queryByText('Invites are not open right now')).toBeNull();
    },
  );

  it('takes a friend’s code from a buyer who may still join, and shows the invite', async () => {
    answers[INVITE] = received(null, true);
    answers[APPLY] = () => {
      answers[INVITE] = received('waiting');
      return { status: 200, body: { status: 'PENDING' } };
    };
    await account(<InvitePage />);
    const box = await region('Did a friend invite you?');
    const input = within(box).getByLabelText('Your friend’s code');
    fireEvent.click(within(box).getByRole('button', { name: 'Use the invite' }));
    expect((await within(box).findByRole('alert')).textContent).toBe('Enter a code first.');
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: ' zzzz2345abcd ' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Use the invite' }));
    const got = await region('You joined with a friend’s invite');
    expect(applied()).toEqual([{ code: 'zzzz2345abcd' }]);
    expect(document.activeElement).toBe(within(got).getByRole('heading'));
    expect(screen.queryByRole('region', { name: 'Did a friend invite you?' })).toBeNull();
  });

  it.each([
    ['its own code or any other refusal', NOT_ELIGIBLE, 'This account can’t use this invite.'],
    ['a code nobody has', NONE, 'We don’t know this code. Check it and try again.'],
    ['no answer', { status: 503 }, 'We could not use the invite just now. Try again.'],
  ])('keeps %s in the box with the words under it', async (_name, answer, text) => {
    answers[INVITE] = received(null, true);
    answers[APPLY] = answer;
    await account(<InvitePage />);
    const box = await region('Did a friend invite you?');
    const input = within(box).getByLabelText<HTMLInputElement>('Your friend’s code');
    fireEvent.change(input, { target: { value: 'WRONG' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Use the invite' }));
    const alert = await within(box).findByRole('alert');
    expect(alert.textContent).toMatch(text);
    expect(input.value).toBe('WRONG');
  });

  it('says that the code is used also when the invite cannot be read again', async () => {
    answers[INVITE] = received(null, true);
    answers[APPLY] = () => {
      answers[INVITE] = { status: 503 };
      return { status: 200, body: { status: 'PENDING' } };
    };
    await account(<InvitePage />);
    const box = await region('Did a friend invite you?');
    fireEvent.change(within(box).getByLabelText('Your friend’s code'), { target: { value: CODE } });
    fireEvent.click(within(box).getByRole('button', { name: 'Use the invite' }));
    const said = await screen.findByText('The invite is on your account.');
    await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true));
    expect(screen.queryByRole('region', { name: 'Did a friend invite you?' })).toBeNull();
  });

  it('asks for no order once the day has gone by', async () => {
    const late = received('waiting');
    (late.body as { invite: Record<string, unknown> }).invite.expiresAt = null;
    answers[INVITE] = late;
    await account(<InvitePage />);
    const got = await region('You joined with a friend’s invite');
    expect(got.textContent).toContain('We check every invite first');
    expect(got.textContent).not.toMatch(/Place a first order|delivered by/);
    expect(within(got).queryByRole('link')).toBeNull();
  });

  it('says which part cannot be read when the buyer’s own invites are there', async () => {
    answers[INVITE] = { status: 503 };
    await account(<InvitePage />);
    await region('Give A$8, get A$10');
    expect(screen.getByText('We can’t show the invite you joined with right now.')).toBeTruthy();
  });

  it('says that the invites cannot be read, and reads them again', async () => {
    answers[ME] = { status: 503 };
    await account(<InvitePage />);
    expect(await screen.findByText('We can’t show your invites right now.')).toBeTruthy();
    answers[ME] = me();
    fireEvent.click(await button('Try again'));
    const share = await region('Give A$8, get A$10');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(share).getByRole('heading', { level: 2 })),
    );
  });

  it.each([
    ['rewarded', 'Your friend’s invite is complete', 'You got: A coupon for A$8 off'],
    ['ended', 'Your friend’s invite has ended', 'It gives no reward any more.'],
  ])('shows an invite that is %s', async (state, title, text) => {
    answers[INVITE] = received(state);
    await account(<InvitePage />);
    expect((await region(title)).textContent).toContain(text);
  });
});

describe('the Rewards page', () => {
  const coupon = {
    id: 'c1',
    use: 'SAVED',
    code: 'SPRING',
    state: 'ready',
    reward: { kind: 'FIXED', amountMinor: '800' },
    currency: 'AUD',
    capMinor: null,
    minSpendMinor: null,
    endsAt: null,
    maxUses: 1,
    uses: 0,
    limitedItems: false,
    store: null,
  };
  const withCoupon = (over: Record<string, unknown> = {}): Answer => ({
    status: 200,
    body: { coupons: [{ ...coupon, ...over }], canAddCode: true, firstOrder: null },
  });
  const MINE = 'GET promotions/coupons/mine';

  it('has a card of the invites, and inviting is the next step when nothing ends soon', async () => {
    answers[MINE] = withCoupon();
    await account(<RewardsPage />);
    const step = await region('Invite a friend and get A$10');
    expect(within(step).getByRole('link').getAttribute('href')).toBe('/account/invite');
    const card = await region('Invite friends');
    expect(card.textContent).toContain(
      'A friend gets A$8 after a first order is delivered, and you get A$10.',
    );
    expect(within(card).getByRole('link', { name: 'Your invites' })).toBeTruthy();
  });

  it('puts a coupon that ends soon before inviting', async () => {
    answers[MINE] = withCoupon({ endsAt: new Date(Date.now() + 2 * 86_400_000).toISOString() });
    await account(<RewardsPage />);
    await region('Save A$8');
    expect(screen.queryByText('Invite a friend and get A$10')).toBeNull();
  });

  it('suggests no invite that gives nothing any more', async () => {
    answers[MINE] = withCoupon();
    answers[ME] = me({ qualified: 10 });
    await account(<RewardsPage />);
    expect((await region('Invite friends')).textContent).toContain('rewarded for 10 friends');
    expect(screen.queryByText('Invite a friend and get A$10')).toBeNull();
  });

  it.each([
    ['test mode', me({ testMode: true })],
    ['no program', NONE],
  ])('has no trace of invites in %s', async (_name, answer) => {
    answers[ME] = answer;
    await account(<RewardsPage />);
    await region('Coupons and vouchers');
    expect(document.body.textContent).not.toMatch(/invite/i);
  });

  it('reminds a friend of the order while there is something to do, not after', async () => {
    answers[INVITE] = received('waiting');
    const { unmount } = await account(<RewardsPage />);
    await region('You joined with a friend’s invite');
    unmount();
    answers[INVITE] = received('ended');
    await account(<RewardsPage />);
    await region('Invite friends');
    expect(screen.queryByText(/friend’s invite/)).toBeNull();
  });

  it('keeps the rest when the invites cannot be read, and reads them again', async () => {
    answers[ME] = { status: 503 };
    await account(<RewardsPage />);
    await region('Coupons and vouchers');
    const failed = await region('Invite friends');
    expect(failed.textContent).toContain('We can’t show your invites right now.');
    answers[ME] = me();
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/A friend gets A\$8/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe('ivp-card-h'));
  });
});
