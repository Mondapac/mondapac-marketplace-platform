// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PopupEditor } from './popup-editor.tsx';
import { PopupNew } from './popup-new.tsx';
import type { PopupContent, PopupDetail, PopupTiming, PopupVersion } from './popup-types.ts';

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const GATES = { edit: true, pause: false, approve: false };
const failed = { ok: false, failure: { status: 503, code: 'network' } } as never;

const wrap = (children: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
      {children}
    </NextIntlClientProvider>,
  );
const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const parts = () => screen.getByRole('navigation', { name: 'Parts of this popup' });
const part = (name: RegExp) => within(parts()).getByRole('button', { name });
/** The bodies the editor saved. */
const saved = () =>
  call.mock.calls
    .filter(([method]) => method !== 'GET')
    .map(([, , body]) => body as { content: PopupContent; timing: PopupTiming } & PopupDetail);

const version = (format: 'modal' | 'top-bar', content: Partial<PopupContent>): PopupVersion => ({
  id: 'v1',
  versionNo: 1,
  internalName: 'Eid',
  format,
  content: {
    eyebrow: null,
    headline: 'Eid specials',
    body: null,
    ctaLabel: 'Shop',
    ctaPath: '/offers',
    dismissLabel: null,
    image: null,
    offer: null,
    ...content,
  },
  targeting: {
    audience: 'everyone',
    devices: 'all',
    areas: [],
    pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
  },
  timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
  priority: 50,
  startsAt: '2026-12-05T00:00:00Z',
  endsAt: '2026-12-20T00:00:00Z',
  endsWithOffer: false,
  createdAt: '2026-12-03T00:00:00Z',
  approvedAt: null,
});
function edit(format: 'modal' | 'top-bar' = 'modal', content: Partial<PopupContent> = {}) {
  const draft = version(format, content);
  const popup: PopupDetail = {
    id: '0190a000-0000-7000-8000-0000000000a1',
    format,
    internalName: 'Eid',
    status: 'draft',
    startsAt: draft.startsAt,
    endsAt: draft.endsAt,
    priority: 50,
    hasDraft: true,
    updatedAt: draft.createdAt,
    attention: [],
    draft,
    live: null,
    blockedFields: [],
    pending: false,
    offers: {},
    submittedBy: null,
    ownDraft: false,
    versions: [
      {
        endsAt: '2026-12-31T00:00:00Z',
        createdBy: { displayName: 'Sara' },
        id: 'v1',
        versionNo: 1,
        createdAt: draft.createdAt,
        approvedAt: null,
      },
    ],
  };
  return wrap(<PopupEditor popup={popup} gates={GATES} csrfToken="c" zone={ZONE} />);
}

const scrolled = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = scrolled;
  call.mockResolvedValue(failed);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('a new popup', () => {
  const start = () => wrap(<PopupNew gates={GATES} csrfToken="c" zone={ZONE} />);

  it('asks for the format and a template first, and Cancel goes back to the list', () => {
    start();
    expect(screen.getByRole('dialog', { name: 'New popup' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    press('Cancel');
    expect(router.push).toHaveBeenCalledWith('/content/popups');
  });

  it('fills the form from the template and saves it with the chosen format', async () => {
    start();
    pick('Top bar');
    pick('Delivery notice');
    press('Continue');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/Format: Top bar/u)).toBeTruthy();
    // A top bar has no text, small line, picture or "No thanks" of its own.
    for (const label of [/^Text/u, /^Small line/u, /^Image/u, /No thanks/u]) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    type('Internal name', 'Delivery');
    press('Save to draft');
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0]).toMatchObject({
      format: 'top-bar',
      internalName: 'Delivery',
      content: {
        headline: 'We deliver to your door',
        body: null,
        ctaPath: '/help/delivery',
        offer: null,
        alignment: 'center',
      },
    });
  });

  it('counts the problems of each part after a refused save, and moves to the first', () => {
    start();
    pick('Category sale');
    press('Continue');
    expect(part(/^Content$/u)).toBeTruthy();
    press('Save to draft');
    expect(saved()).toHaveLength(0);
    expect(part(/^Content.*2 problems/u)).toBeTruthy();
    expect(part(/^Where.*1 problem/u)).toBeTruthy();
    expect(part(/^Offer.*complete/u)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Internal name'));
    expect(screen.getByText(/Enter the category\./u)).toBeTruthy();
  });
});

describe('the popup editor', () => {
  it('lists its parts in a fixed order and moves the focus to the chosen one', () => {
    edit();
    const names = within(parts())
      .getAllByRole('button')
      .map((button) => button.textContent.replace('complete', ''));
    expect(names).toEqual([
      'Content',
      'Offer',
      'Where',
      'When & how often',
      'Order',
      'Performance',
      'Versions',
    ]);
    fireEvent.click(part(/^Performance/u));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Performance' }));
    expect(scrolled).toHaveBeenCalledWith({ block: 'start' });
    expect(part(/^Performance/u).getAttribute('aria-current')).toBe('true');
  });

  it('keeps a top bar’s alignment on save, and offers it for a top bar only', async () => {
    edit('top-bar', { alignment: 'start' });
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Start' }).checked).toBe(true);
    type('Headline', 'New words');
    press('Save to draft');
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0]?.content.alignment).toBe('start');
    cleanup();
    call.mockClear();
    edit('modal');
    expect(screen.queryByRole('radio', { name: 'Start' })).toBeNull();
    type('Headline', 'New words');
    press('Save to draft');
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0]?.content).not.toHaveProperty('alignment');
  });

  it('turns Send for approval off with the reason while a change is not saved', () => {
    edit();
    const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send for approval' });
    expect(send().disabled).toBe(false);
    type('Headline', 'New words');
    expect(send().disabled).toBe(true);
    const why = screen.getByText('Save your changes to the draft first.');
    expect(send().getAttribute('aria-describedby')).toBe(why.id);
    press('Discard');
    expect(send().disabled).toBe(false);
  });

  it('fills how often from a ready choice, and shows the numbers for Custom only', async () => {
    edit();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Normal' }).checked).toBe(true);
    expect(screen.queryByLabelText('Rest after closing, in days')).toBeNull();
    pick('Custom');
    expect(screen.getByLabelText<HTMLInputElement>('Rest after closing, in days').value).toBe('7');
    pick('Gentle');
    expect(screen.queryByLabelText('Rest after closing, in days')).toBeNull();
    press('Save to draft');
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0]?.timing).toMatchObject({ maxViews: 1, restDays: 14 });
  });

  it('offers Leaving only where a mouse can leave the window', () => {
    edit('top-bar');
    const leaving = () => screen.getByRole<HTMLInputElement>('radio', { name: 'Leaving' });
    expect(leaving().disabled).toBe(true);
    cleanup();
    edit('modal');
    expect(leaving().disabled).toBe(false);
    pick('Leaving');
    // Chosen first, then the devices change under it: the save says so on the choice.
    type('Devices', 'mobile');
    press('Save to draft');
    expect(saved()).toHaveLength(0);
    expect(leaving().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(/cannot open this way/u)).toBeTruthy();
    type('Devices', 'all');
    expect(screen.queryByText(/cannot open this way/u)).toBeNull();
  });

  it('warns about a number typed by hand, and saves all the same', async () => {
    edit();
    expect(screen.queryByText(/not checked against the offer/u)).toBeNull();
    type('Headline', '20% off lamb');
    expect(screen.getByText(/not checked against the offer/u)).toBeTruthy();
    press('Save to draft');
    await waitFor(() => expect(saved()).toHaveLength(1));
  });
});
