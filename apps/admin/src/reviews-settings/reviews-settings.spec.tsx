// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { ReviewsSettingsPanel } from './reviews-settings-panel.tsx';
import {
  HISTORY_CODES,
  historyOf,
  numberValueOf,
  reviewsSettingsOf,
  type ReviewsSettingsAnswer,
} from './types.ts';
import { agree } from '../../test/confirm-question.ts';

const isOn = (el: HTMLElement) => el.getAttribute('aria-checked') === 'true';

const call = vi.mocked(callApi);
type Answer = Awaited<ReturnType<typeof callApi>>;
const GROUPS = 'customers/admin/groups';
const TEAM = '0190a000-0000-7000-8000-0000000000b1';
let queue: unknown[] = [];
let always: unknown = undefined;
let groupsAnswer: unknown;
const WORDS = 'settings/admin/reviews/blocked-words';
let wordsAnswer: unknown;
/** The next answer of a call other than the customer groups read (the page reads those itself). */
const reply = (answer: unknown) => queue.push(answer);
const replyAlways = (answer: unknown) => {
  always = answer;
};
/** The calls the page made, the reads of the customer groups and the blocked words left out. */
const sent = () =>
  call.mock.calls.filter(
    ([method, path]) => path !== GROUPS && !(method === 'GET' && path === WORDS),
  );
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const row = (code: string, value: string, version = 0, reviewed = false) => ({
  code,
  value,
  version,
  updatedAt: null,
  review: { reviewed, risk: 'low' },
});
const VALUES: Readonly<Record<string, string>> = {
  'reviews-status': 'off',
  'reviews-emergency-stop': 'off',
  'reviews-review-window-days': '60',
  'reviews-edit-window-days': '30',
  'reviews-title-max-length': '120',
  'reviews-body-max-length': '2000',
  'reviews-publish-mode': 'publish-clean',
  'reviews-repeated-char-run': '8',
  'reviews-repeated-word-share': '60',
  'reviews-daily-cap': '20',
  'reviews-reply-edit-window-days': '7',
  'reviews-reply-max-length': '2000',
  'reviews-title-mode': 'optional',
  'reviews-text-mode': 'optional',
  'reviews-title-min-length': '0',
  'reviews-body-min-length': '0',
  'reviews-team-group': 'none',
};
const defaults = (overrides: Readonly<Record<string, string>> = {}, reviewed = false) => ({
  settings: HISTORY_CODES.map((code) =>
    row(code, overrides[code] ?? VALUES[code] ?? 'on', 0, reviewed),
  ),
});
const mount = (initial: ReviewsSettingsAnswer = defaults(), canManage = true) =>
  render(wrap(<ReviewsSettingsPanel initial={initial} canManage={canManage} csrfToken="csrf" />));
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const openTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  queue = [];
  always = undefined;
  groupsAnswer = {
    ok: true,
    status: 200,
    body: { items: [{ groupId: TEAM, name: 'Team', archived: false }] },
  };
  wordsAnswer = { ok: true, status: 200, body: { words: [] } };
  call.mockImplementation((method: string, path: string) =>
    Promise.resolve(
      (path === GROUPS
        ? groupsAnswer
        : method === 'GET' && path === WORDS
          ? wordsAnswer
          : queue.length > 0
            ? queue.shift()
            : always) as Answer,
    ),
  );
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('buyer reviews settings answers', () => {
  it('takes whole numbers within the bounds only', () => {
    expect(numberValueOf('reviews-review-window-days', ' 90 ')).toBe('90');
    for (const typed of ['', '6', '181', '1.5', '060', 'ten']) {
      expect(numberValueOf('reviews-review-window-days', typed), typed).toBeNull();
    }
    expect(numberValueOf('reviews-edit-window-days', '0')).toBe('0');
    expect(numberValueOf('reviews-repeated-word-share', '49')).toBeNull();
  });

  it('refuses an answer that is malformed or misses a setting of the page', () => {
    expect(reviewsSettingsOf(defaults())).not.toBeNull();
    expect(reviewsSettingsOf({ settings: [{ code: 'x', value: 1, version: 0 }] })).toBeNull();
    expect(reviewsSettingsOf(null)).toBeNull();
    const withoutStop = defaults().settings.filter((one) => one.code !== 'reviews-emergency-stop');
    expect(reviewsSettingsOf({ settings: withoutStop })).toBeNull();
  });

  it('reads the history rows, and refuses a malformed one', () => {
    const entry = {
      code: 'reviews-status',
      version: 1,
      previousValue: null,
      value: 'on',
      changedAt: '2026-12-05T20:00:00Z',
      changedBy: 'Sara K.',
      note: 'Launch',
      current: true,
    };
    expect(historyOf({ history: [entry] })).toEqual([entry]);
    expect(historyOf({ history: [{ ...entry, version: 'x' }] })).toBeNull();
  });
});

describe('ReviewsSettingsPanel', () => {
  it('opens on General with the values in force, the emergency stop button and no save bar', () => {
    mount();
    expect(screen.getByRole('heading', { level: 1, name: 'Buyer reviews' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'General' }).getAttribute('aria-selected')).toBe('true');
    expect(field('Status').value).toBe('off');
    expect(
      screen.getByText('No one writes or sees reviews. Reviews already written are kept.'),
    ).toBeTruthy();
    expect(isOn(field('Product reviews'))).toBe(true);
    expect(field('Time to review (days)').value).toBe('60');
    expect(screen.getByRole('button', { name: 'Emergency stop' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('saves changes from two tabs in one save, each with its version', async () => {
    reply({
      ok: true,
      status: 200,
      body: {
        settings: [
          { ...row('reviews-status', 'internal', 1), request: null },
          { ...row('reviews-publish-mode', 'hold-text', 1), request: null },
        ],
      },
    });
    mount();
    fireEvent.change(field('Status'), { target: { value: 'internal' } });
    expect(
      screen.getByText('Only team accounts write and see reviews. Buyers see nothing.'),
    ).toBeTruthy();
    openTab('Moderation');
    fireEvent.change(field('Publish mode'), { target: { value: 'hold-text' } });
    save();
    await expectToast('Saved.', 'success');
    expect(sent()[0]?.[0]).toBe('PUT');
    expect(sent()[0]?.[1]).toBe('settings/admin/reviews');
    expect(sent()[0]?.[2]).toEqual({
      changes: [
        { code: 'reviews-status', value: 'internal', expectedVersion: 0 },
        { code: 'reviews-publish-mode', value: 'hold-text', expectedVersion: 0 },
      ],
    });
  });

  it('turns a check off on the Moderation tab', async () => {
    reply({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('reviews-check-phone-number', 'off', 1), request: null }] },
    });
    mount();
    openTab('Moderation');
    fireEvent.click(field('Phone numbers'));
    save();
    await expectToast('Saved.', 'success');
    expect(sent()[0]?.[2]).toEqual({
      changes: [{ code: 'reviews-check-phone-number', value: 'off', expectedVersion: 0 }],
    });
  });

  it('keeps a number outside its bounds on the page and shows its tab', async () => {
    mount();
    openTab('Sellers');
    type('Reply, longest (characters)', '50');
    replyAlways({ ok: true, status: 200, body: { history: [] } });
    openTab('History');
    save();
    expect(await screen.findAllByText('Enter a whole number from 100 to 2000.')).not.toHaveLength(
      0,
    );
    expect(screen.getByRole('tab', { name: 'Sellers' }).getAttribute('aria-selected')).toBe('true');
    expect(sent().every(([method]) => method === 'GET')).toBe(true);
  });

  it('asks for a note where the Market reviews these changes', async () => {
    mount(defaults({}, true));
    type('Time to review (days)', '90');
    save();
    expect(
      await screen.findByText('Write a note for the reviewers (1 to 500 characters).'),
    ).toBeTruthy();
    expect(sent()).toHaveLength(0);
    reply({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('reviews-review-window-days', '90', 1, true), request: null }] },
    });
    type('Note for reviewers', 'Longer for slow deliveries');
    save();
    await expectToast('Saved.', 'success');
    expect(sent()[0]?.[2]).toEqual({
      changes: [{ code: 'reviews-review-window-days', value: '90', expectedVersion: 0 }],
      note: 'Longer for slow deliveries',
    });
  });

  it('switches the emergency stop on with a reason, on its own', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Emergency stop' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn on the emergency stop?' });
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText('Enter a reason of up to 500 characters.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    reply({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('reviews-emergency-stop', 'on', 1), request: null }] },
    });
    type('Reason', 'Fake review wave');
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await expectToast('Emergency stop is on.', 'success');
    expect(sent()[0]).toEqual([
      'PUT',
      'settings/admin/reviews/emergency-stop',
      { value: 'on', expectedVersion: 0, note: 'Fake review wave' },
      'csrf',
    ]);
    expect(screen.getByText('Emergency stop is on')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off emergency stop' })).toBeTruthy();
  });

  it('shows the history of the chosen setting on the History tab', async () => {
    replyAlways({
      ok: true,
      status: 200,
      body: {
        history: [
          {
            code: 'reviews-emergency-stop',
            version: 1,
            previousValue: null,
            value: 'on',
            changedAt: '2026-12-05T20:00:00Z',
            changedBy: 'Sara K.',
            note: 'Fake review wave',
            current: true,
          },
        ],
      },
    });
    mount();
    openTab('History');
    // A collapsed card per change, the newest open: version, current, before and after, note.
    expect(await screen.findByText('Version 1')).toBeTruthy();
    expect(screen.getByText('Current')).toBeTruthy();
    expect(screen.getByText(/Fake review wave/)).toBeTruthy();
    const cells = screen.getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(['Emergency stop', 'Before:Initial value', 'After:On']);
    expect(sent()[0]?.[1]).toBe(
      'settings/admin/reviews/history?code=reviews-emergency-stop&limit=21',
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Status', checked: false }));
    await vi.waitFor(() =>
      expect(sent().at(-1)?.[1]).toBe(
        'settings/admin/reviews/history?code=reviews-status&limit=21',
      ),
    );
  });

  it('pages the history twenty at a time with Show older changes', async () => {
    const change = (version: number) => ({
      code: 'reviews-emergency-stop',
      version,
      previousValue: 'off',
      value: 'on',
      changedAt: '2026-12-05T20:00:00Z',
      changedBy: 'Sara K.',
      note: null,
      current: version === 25,
    });
    replyAlways({
      ok: true,
      status: 200,
      body: { history: Array.from({ length: 21 }, (_, index) => change(25 - index)) },
    });
    mount();
    openTab('History');
    expect(await screen.findByText('Version 25')).toBeTruthy();
    expect(screen.queryByText('Version 5')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    await vi.waitFor(() =>
      expect(sent().at(-1)?.[1]).toBe(
        'settings/admin/reviews/history?code=reviews-emergency-stop&limit=21&before=6',
      ),
    );
  });

  it('picks the Team group by name and saves its id with the content and who-can-review rows', async () => {
    reply({
      ok: true,
      status: 200,
      body: {
        settings: [
          { ...row('reviews-team-group', TEAM, 1), request: null },
          { ...row('reviews-refunded-orders', 'off', 1), request: null },
          { ...row('reviews-text-mode', 'required-low-stars', 1), request: null },
        ],
      },
    });
    mount();
    await screen.findByRole('option', { name: 'Team' });
    fireEvent.change(field('Team group'), { target: { value: TEAM } });
    fireEvent.click(field('Refunded orders can review'));
    fireEvent.change(field('Text'), { target: { value: 'required-low-stars' } });
    expect(
      screen.getByText('A review of 1 or 2 stars needs text, so the seller knows what went wrong.'),
    ).toBeTruthy();
    save();
    await expectToast('Saved.', 'success');
    expect(sent()[0]?.[2]).toEqual({
      changes: [
        { code: 'reviews-team-group', value: TEAM, expectedVersion: 0 },
        { code: 'reviews-refunded-orders', value: 'off', expectedVersion: 0 },
        { code: 'reviews-text-mode', value: 'required-low-stars', expectedVersion: 0 },
      ],
    });
  });

  it('shows the group in force by its words when the customer groups cannot be read', async () => {
    groupsAnswer = { ok: false, failure: { status: 403, code: 'access.denied' } };
    mount(defaults({ 'reviews-team-group': TEAM }));
    expect(
      await screen.findByText(/You can't read customer groups, so the group in force shows/),
    ).toBeTruthy();
    expect(screen.getByRole('option', { name: "A group you can't see" })).toBeTruthy();
  });

  it('keeps a shortest length above the longest on the page', async () => {
    mount();
    type('Title, shortest (characters)', '50');
    type('Title, longest (characters)', '40');
    save();
    expect(
      await screen.findAllByText("The shortest can't be more than the longest."),
    ).not.toHaveLength(0);
    expect(sent().every(([method]) => method === 'GET')).toBe(true);
  });

  it('switches the seller rating questions and reasons on the Sellers tab', async () => {
    reply({
      ok: true,
      status: 200,
      body: {
        settings: [
          { ...row('reviews-question-as-described', 'off', 1), request: null },
          { ...row('reviews-arrived-reason-temperature', 'off', 1), request: null },
        ],
      },
    });
    mount();
    openTab('Sellers');
    fireEvent.click(field('Ask "Matched description"'));
    fireEvent.click(field('Reason: Wrong temperature'));
    save();
    await expectToast('Saved.', 'success');
    expect(sent()[0]?.[2]).toEqual({
      changes: [
        { code: 'reviews-question-as-described', value: 'off', expectedVersion: 0 },
        { code: 'reviews-arrived-reason-temperature', value: 'off', expectedVersion: 0 },
      ],
    });
  });

  it('lists, adds and removes blocked words on the Moderation tab, each on its own', async () => {
    const word = { id: '0190a000-0000-7000-8000-0000000000c1', addedAt: '2026-12-05T20:00:00Z' };
    wordsAnswer = {
      ok: true,
      status: 200,
      body: { words: [{ ...word, language: 'en', word: 'crap' }] },
    };
    mount();
    openTab('Moderation');
    expect(await screen.findByText('crap')).toBeTruthy();
    expect(screen.getByText('Language: en')).toBeTruthy();

    type('Words to add', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Add words' }));
    expect(await screen.findByText('Enter 1 to 50 words of 2 to 64 characters each.')).toBeTruthy();
    expect(sent()).toHaveLength(0);

    reply({ ok: true, status: 200, body: { added: [{}, {}], alreadyListed: 1 } });
    type('Words to add', 'bad word, rubbish\ncrap');
    fireEvent.click(screen.getByRole('button', { name: 'Add words' }));
    await expectToast('2 words added, 1 already listed.', 'success');
    expect(sent()[0]).toEqual([
      'POST',
      'settings/admin/reviews/blocked-words',
      { language: 'en', words: ['bad word', 'rubbish', 'crap'] },
      'csrf',
    ]);
  });

  it('removes a blocked word by its id after a fresh two-step code', async () => {
    const word = { id: '0190a000-0000-7000-8000-0000000000c1', addedAt: '2026-12-05T20:00:00Z' };
    wordsAnswer = {
      ok: true,
      status: 200,
      body: { words: [{ ...word, language: 'fa', word: 'بد' }] },
    };
    mount();
    openTab('Moderation');
    const remove = await screen.findByRole('button', { name: 'Remove بد' });
    reply({ ok: true, status: 200, body: { id: word.id } });
    fireEvent.click(remove);
    await agree('Remove word');
    await expectToast('"بد" removed.', 'success');
    expect(sent()[0]).toEqual([
      'POST',
      `settings/admin/reviews/blocked-words/${word.id}/remove`,
      {},
      'csrf',
    ]);
  });

  it('is read-only without the manage key, with no emergency stop button', () => {
    mount(defaults(), false);
    expect(field('Status').disabled).toBe(true);
    expect(field('Product reviews').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Emergency stop' })).toBeNull();
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
    expect(field('Team group').disabled).toBe(true);
    openTab('Moderation');
    expect(screen.queryByRole('button', { name: 'Add words' })).toBeNull();
  });
});
