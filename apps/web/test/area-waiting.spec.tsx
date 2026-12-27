// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { joinAreaWaiting, stepAreaWaiting } from '../src/sell/actions.ts';
import {
  callAreaWaiting,
  callAreaWaitingLink,
  type AreaWaitingAnswer,
  type AreaWaitingLinkAnswer,
  type AreaWaitingStep,
} from '../src/sell/area-waiting-api.ts';
import { AREA_WAITING_CONSENT_VERSION } from '../src/sell/area-waiting-consent.ts';
import { AreaWaitingForm } from '../src/sell/area-waiting-form.tsx';
import { AreaWaitingLink } from '../src/sell/area-waiting-link.tsx';
import { SellerAreaCheck } from '../src/sell/seller-area-check.tsx';
import type { SellerSignUpCall } from '../src/storefront/seller-sign-up-api.ts';

// The waiting list of areas that take no sellers yet, on the sell page and behind the link of its mail
// (seller sign-up journey PR 1.4).

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
const settle = (work: () => void) =>
  act(async () => {
    work();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const press = (name: string) =>
  settle(() => void fireEvent.click(screen.getByRole('button', { name })));
const never = () => {
  throw new Error('the area did not open');
};
const email = () => screen.getByLabelText('Email');
const type = (value: string) => fireEvent.change(email(), { target: { value } });

describe('the text a person agrees to', () => {
  it('is the text of its version: a new promise needs a new version here and in sellers', () => {
    expect([AREA_WAITING_CONSENT_VERSION, messages.sell.waiting.consent]).toEqual([
      'area-waiting-1',
      "We'll email you a link to confirm your address. Then we'll email you once, when Mondapac opens to sellers in your area. We use your address only for that. We delete it after that email, if you don't confirm within 48 hours, or if your area stays closed for a long time. You can leave the list at any time with the link in our first email. <privacy>Privacy policy</privacy>",
    ]);
  });
});

describe('the form under "not yet"', () => {
  it('is there only when the area is closed, and goes when the postcode changes', async () => {
    show(
      <SellerAreaCheck
        check={(code) => Promise.resolve({ kind: code === '1' ? 'open' : 'not-yet' })}
      />,
    );
    const postcode = screen.getByLabelText('Postcode');
    for (const [value, there] of [
      ['1', false],
      ['4500', true],
    ] as const) {
      fireEvent.change(postcode, { target: { value } });
      expect(screen.queryByLabelText('Email')).toBeNull();
      await press('Check');
      expect(screen.queryByLabelText('Email') !== null).toBe(there);
    }
    expect(screen.getByRole('heading', { name: 'Hear when we open in 4500' })).toBeTruthy();
  });

  it('sends the address once and says to look in the mailbox', async () => {
    const join = vi.fn((): Promise<AreaWaitingAnswer> => Promise.resolve({ kind: 'sent' }));
    show(<AreaWaitingForm postcode="4500" join={join} onOpen={never} />);
    expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    type(' amina@example.test ');
    await press('Email me when you open');
    expect(join.mock.calls).toEqual([[{ email: 'amina@example.test', postcode: '4500' }]]);
    const heading = screen.getByRole('heading', { name: 'Check your email' });
    expect(document.activeElement).toBe(heading);
    expect(heading.parentElement!.textContent).toContain('amina@example.test');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('puts a missing or a wrong address on the field', async () => {
    const join = vi.fn((): Promise<AreaWaitingAnswer> =>
      Promise.resolve({ kind: 'invalid', email: 'format' }),
    );
    show(<AreaWaitingForm postcode="4500" join={join} onOpen={never} />);
    await press('Email me when you open');
    expect(join).not.toHaveBeenCalled();
    const first = screen.getByRole('alert');
    await press('Email me when you open');
    // A new alert on each attempt, so it is read out again.
    expect(screen.getByRole('alert')).not.toBe(first);
    expect(document.body.textContent).toContain('Enter your email address.');
    type('amina');
    expect(document.body.textContent).not.toContain('Enter your email address.');
    await press('Email me when you open');
    expect(document.body.textContent).toContain('like name@example.com');
    expect(email().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(email());
  });

  it.each([
    ['throttled', 'Too many requests today'],
    ['failed', "We couldn't save this"],
  ] as const)('keeps the address and says so when the answer is %s', async (kind, text) => {
    show(<AreaWaitingForm postcode="4500" join={() => Promise.resolve({ kind })} onOpen={never} />);
    type('amina@example.test');
    await press('Email me when you open');
    expect(screen.getByRole('alert').textContent).toContain(text);
    expect((email() as HTMLInputElement).value).toBe('amina@example.test');
  });

  it('gives way to the sign-up when the area opened meanwhile', async () => {
    const onOpen = vi.fn();
    const join = () => Promise.resolve({ kind: 'open' } as const);
    show(<AreaWaitingForm postcode="4500" join={join} onOpen={onOpen} />);
    type('amina@example.test');
    await press('Email me when you open');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('keeps an answer to itself when another postcode was checked meanwhile', async () => {
    const onOpen = vi.fn();
    let answer: (value: AreaWaitingAnswer) => void = never;
    const join = () => new Promise<AreaWaitingAnswer>((resolve) => (answer = resolve));
    const page = show(<AreaWaitingForm postcode="4500" join={join} onOpen={onOpen} />);
    type('amina@example.test');
    await press('Email me when you open');
    page.unmount();
    await settle(() => answer({ kind: 'open' }));
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('the page of the link', () => {
  const open = async (
    answers: Partial<Record<AreaWaitingStep, AreaWaitingLinkAnswer>>,
    hash = '#w1.token',
  ) => {
    window.history.replaceState(null, '', `/sell/waiting-list${hash}`);
    const step = vi.fn<(name: AreaWaitingStep, token: string) => Promise<AreaWaitingLinkAnswer>>(
      (name) => {
        const answer = answers[name];
        return answer ? Promise.resolve(answer) : Promise.reject(new Error('offline'));
      },
    );
    await settle(() => void show(<AreaWaitingLink step={step} />));
    return step;
  };
  const title = () => screen.getByRole('heading', { level: 1 }).textContent;

  it('only reads the link when it opens; the buttons confirm and leave', async () => {
    const step = await open({
      link: { kind: 'waiting', postcode: '4500' },
      confirm: { kind: 'on-list', postcode: '4500' },
      leave: { kind: 'left' },
    });
    expect(step.mock.calls).toEqual([['link', 'w1.token']]);
    expect(title()).toBe('Confirm your email');
    await press('Confirm my email');
    expect(title()).toBe("You're on the waiting list");
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    await press('Leave the list');
    expect(title()).toBe("You've left the waiting list");
    expect(step.mock.calls.map(([name]) => name)).toEqual(['link', 'confirm', 'leave']);
    expect(screen.getByRole('link', { name: 'Go to the sell page' })).toBeTruthy();
  });

  it('keeps the page and says so when a button fails', async () => {
    await open({ link: { kind: 'waiting', postcode: '4500' } });
    await press('Confirm my email');
    expect(title()).toBe('Confirm your email');
    expect(screen.getByRole('alert').textContent).toContain('Please try again');
  });

  it('tells apart a link that is over, one cut off, and one nobody could read', async () => {
    await open({ link: { kind: 'gone' } });
    expect(title()).toBe('This link no longer works');
    cleanup();
    await open({}, '');
    expect(title()).toBe('Open the link in our email again');
    cleanup();
    const step = await open({ link: { kind: 'failed' } });
    expect(title()).toBe("We couldn't check your link");
    await press('Try again');
    expect(step).toHaveBeenCalledTimes(2);
  });
});

describe('the calls behind them', () => {
  const lines: unknown[] = [];
  const call = (status: number, body: unknown) => {
    const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status })),
    );
    return {
      fetched,
      call: {
        apiBaseUrl: 'http://api.test',
        host: { marketId: 'ZZ', locale: 'en', origin: 'https://shop.test' },
        clientAddressKey: null,
        incoming: new Headers(),
        fetch: fetched,
        log: (line: unknown) => lines.push(line),
      } as unknown as SellerSignUpCall,
    };
  };
  const input = {
    email: 'canary@example.test',
    postcode: '4500',
    consentVersion: AREA_WAITING_CONSENT_VERSION,
  };

  it.each([
    [200, { answer: 'accepted' }, { kind: 'sent' }],
    [200, { answer: 'open' }, { kind: 'open' }],
    [200, { answer: 'other' }, { kind: 'failed' }],
    [429, { code: 'request.throttled' }, { kind: 'throttled' }],
    [
      400,
      { code: 'validation.failed', details: { fields: [{ path: 'email', code: 'format' }] } },
      { kind: 'invalid', email: 'format' },
    ],
    [400, { code: 'validation.failed' }, { kind: 'failed' }],
    [503, null, { kind: 'failed' }],
  ])('reads %s %j', async (status, body, answer) => {
    const { call: to, fetched } = call(status, body);
    expect(await callAreaWaiting(to, input)).toEqual(answer);
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe('http://api.test/sellers/area-waiting-list');
    expect(JSON.parse(init.body as string)).toEqual(input);
  });

  it.each([
    ['link', 200, { state: 'waiting', postcode: '4500' }, { kind: 'waiting', postcode: '4500' }],
    ['confirm', 200, { state: 'on-list', postcode: '4500' }, { kind: 'on-list', postcode: '4500' }],
    ['confirm', 200, { state: 'gone' }, { kind: 'gone' }],
    ['link', 200, { state: 'waiting' }, { kind: 'failed' }],
    ['leave', 200, { left: true }, { kind: 'left' }],
    ['leave', 200, { state: 'gone' }, { kind: 'failed' }],
    ['leave', 429, {}, { kind: 'failed' }],
  ] as const)('reads %s %s %j', async (step, status, body, answer) => {
    const { call: to, fetched } = call(status, body);
    expect(await callAreaWaitingLink(to, step, 'w1.canary')).toEqual(answer);
    const [url, init] = fetched.mock.calls[0]!;
    // The token is in the body, never in an address.
    expect(url).toBe(`http://api.test/sellers/area-waiting-list/${step}`);
    expect(JSON.parse(init.body as string)).toEqual({ token: 'w1.canary' });
  });

  it('writes neither the address, the postcode nor the token into a log line', () => {
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines)).not.toMatch(/canary|4500/);
  });

  it('refuses what is no text or no step', async () => {
    expect(await joinAreaWaiting({ email: 1, postcode: '4500' })).toEqual({ kind: 'failed' });
    expect(await joinAreaWaiting(null)).toEqual({ kind: 'failed' });
    expect(await stepAreaWaiting('delete', 'w1.x')).toEqual({ kind: 'failed' });
    expect(await stepAreaWaiting('link', { token: 'x' })).toEqual({ kind: 'failed' });
  });
});
