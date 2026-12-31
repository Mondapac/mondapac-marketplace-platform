// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SupportBanner } from './support-banner.tsx';
import { SupportSession } from './support-session.tsx';
import { SupportTitle, SupportTitleProvider } from './support-title.tsx';
import { SupportVisitEnded } from './support-visit-ended.tsx';
import { rememberSupportVisit, SUPPORT_CLOSED_PATH } from './support-visit.ts';

const call = vi.mocked(callApi);
const assign = vi.fn();
const replace = vi.fn();
const failure = (code: string, status: number) =>
  ({ ok: false, failure: { status, code } }) as const;
const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-31T04:00:00Z') });
  vi.clearAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/support-session');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SupportBanner', () => {
  // Each test has a visit of its own: the tab remembers when a visit ends.
  let minute = 30;
  const mount = (msLeft = 30 * 60_000) => {
    vi.stubGlobal('location', { assign });
    const endsAt = `2026-12-31T04:${minute}:00Z`;
    minute += 1;
    const banner = (left: number) => (
      <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
        <SupportBanner
          storeName="Cedar Lane"
          adminName="Sam Lee"
          endsAt={endsAt}
          msLeft={left}
          csrfToken="csrf"
        />
      </NextIntlClientProvider>
    );
    const { rerender } = render(banner(msLeft));
    return { endsAt, again: (left: number) => rerender(banner(left)) };
  };
  const focus = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });

  it('says whose panel it is, who looks, that it is view only and when it ends', () => {
    mount();
    const text = screen.getByTestId('support-banner').textContent;
    expect(text).toContain('You are looking at Cedar Lane as Mondapac support, Sam Lee.');
    expect(text).toMatch(/View only, and some pages stay closed\. Ends at 2:30\spm AEST\./);
    // The row of a phone.
    expect(text).toMatch(/^View only: Cedar LaneEnds at 2:30\spm AEST\./);
  });

  it('closes the visit and leaves the panel', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    mount();
    await press('Close the panel');
    expect(call).toHaveBeenCalledWith('POST', 'identity/seller/sign-out', {}, 'csrf');
    expect(assign).toHaveBeenCalledWith(SUPPORT_CLOSED_PATH);
  });

  it('stays, and says so, when closing failed', async () => {
    call.mockResolvedValue(failure('network', 0));
    mount();
    await press('Close the panel');
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain("couldn't close it");
  });

  it('leaves the panel by itself when the time is over, whatever clock this computer has', () => {
    vi.setSystemTime(new Date('2027-03-01T00:00:00Z'));
    const { again } = mount();
    // A page kept by the browser comes back with the time it was made with.
    void act(() => vi.advanceTimersByTime(60_000));
    again(30 * 60_000 - 1);
    void act(() => vi.advanceTimersByTime(29 * 60_000 - 1));
    expect(assign).not.toHaveBeenCalled();
    void act(() => vi.advanceTimersByTime(1));
    expect(assign).toHaveBeenCalledWith(SUPPORT_CLOSED_PATH);
  });

  it('looks again when the tab is used: over, or another visit took its place', async () => {
    const { endsAt } = mount();
    void act(() => vi.advanceTimersByTime(10_000));
    const same = { actingAs: {}, session: { absoluteExpiresAt: endsAt } };
    call.mockResolvedValue({ ok: true, status: 200, body: same });
    await focus();
    expect(call).toHaveBeenCalledWith('GET', 'identity/seller/session');
    expect(assign).not.toHaveBeenCalled();

    void act(() => vi.advanceTimersByTime(10_000));
    const other = { actingAs: {}, session: { absoluteExpiresAt: '2026-12-31T05:00:00Z' } };
    call.mockResolvedValue({ ok: true, status: 200, body: other });
    await focus();
    expect(assign).toHaveBeenLastCalledWith('/');

    void act(() => vi.advanceTimersByTime(10_000));
    call.mockResolvedValue(failure('session.invalid', 401));
    await focus();
    expect(assign).toHaveBeenLastCalledWith(SUPPORT_CLOSED_PATH);
  });

  it('looks again when the page is seen after the computer slept', async () => {
    mount();
    vi.setSystemTime(Date.now() + 60 * 60_000);
    call.mockResolvedValue(failure('session.invalid', 401));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(assign).toHaveBeenCalledWith(SUPPORT_CLOSED_PATH);
  });

  it('sends a visit that the server ended to its own last page, and nobody else', () => {
    vi.stubGlobal('location', { replace });
    render(<SupportVisitEnded />);
    expect(replace).not.toHaveBeenCalled();
    cleanup();
    rememberSupportVisit();
    render(<SupportVisitEnded />);
    render(<SupportVisitEnded />);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(SUPPORT_CLOSED_PATH);
  });

  it('leaves at once when no time is left', () => {
    mount(-5);
    void act(() => vi.advanceTimersByTime(0));
    expect(assign).toHaveBeenCalledWith(SUPPORT_CLOSED_PATH);
  });
});

describe('SupportSession', () => {
  const mount = (hash: string, closed = false) => {
    window.location.hash = hash;
    wrap(
      <SupportTitleProvider>
        <h1>
          <SupportTitle first="Look at a store as Mondapac support" />
        </h1>
        <SupportSession closed={closed} />
      </SupportTitleProvider>,
    );
  };

  it('takes the secret out of the address at once and uses it only after Continue', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    mount('mh1_secret');
    expect(window.location.hash).toBe('');
    expect(document.body.textContent).not.toContain('mh1_');
    expect(call).not.toHaveBeenCalled();
    vi.stubGlobal('location', { replace });
    await press('Continue');
    expect(call).toHaveBeenCalledWith('POST', 'identity/seller/support-session', {
      handover: 'mh1_secret',
    });
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('never replaces a signed-in seller, and lets the admin try again', async () => {
    call.mockResolvedValue(failure('seller-session.open', 409));
    mount('mh1_secret');
    await press('Continue');
    expect(screen.getByText(/Someone is signed in to a seller account/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
  });

  it('says when the link no longer works', async () => {
    call.mockResolvedValue(failure('handover.invalid', 401));
    mount('mh1_secret');
    await press('Continue');
    const title = screen.getByRole('heading', { name: 'This link no longer works' });
    expect(title.contains(document.activeElement)).toBe(true);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('has nothing to press without a secret: opened by hand, or after Close', () => {
    mount('');
    expect(screen.getByRole('heading', { name: 'Open this from the admin panel' })).toBeTruthy();
    cleanup();
    mount('', true);
    expect(screen.getByRole('heading', { name: 'The visit has ended' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
