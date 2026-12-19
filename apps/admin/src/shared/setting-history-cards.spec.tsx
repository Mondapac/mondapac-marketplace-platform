// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SettingHistoryCards, type SettingHistoryEntry } from './setting-history-cards.tsx';

const call = vi.mocked(callApi);
type Answer = Awaited<ReturnType<typeof callApi>>;
const PATH = 'settings/admin/test/history';

const entry = (code: string, version: number, over: Partial<SettingHistoryEntry> = {}) => ({
  code,
  version,
  previousValue: version === 1 ? null : String(version - 1),
  value: String(version),
  changedAt: '2026-12-18T00:45:00Z',
  changedBy: 'Sara K.',
  note: null,
  current: false,
  ...over,
});
/** Versions `from` down to `to` of one code, newest first. */
const versions = (code: string, from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, i) => entry(code, from - i));
const ok = (items: unknown[]): Answer => ({ ok: true, status: 200, body: items });

/** Answers by `code` and `before` from the query; a function answer may hold the call open. */
let answers: (code: string, before: string | null) => Promise<Answer>;

beforeEach(() => {
  vi.clearAllMocks();
  call.mockImplementation((_method: string, path: string) => {
    const query = new URLSearchParams(path.split('?')[1]);
    return answers(query.get('code') ?? '', query.get('before'));
  });
});
afterEach(cleanup);

const parse = (body: unknown) =>
  Array.isArray(body) ? (body as readonly SettingHistoryEntry[]) : null;
const mount = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SettingHistoryCards
        path={PATH}
        codes={['alpha', 'beta']}
        labelOf={(code) => (code === 'alpha' ? 'Alpha' : 'Beta')}
        valueOf={(_code, value) => value ?? 'Default'}
        parse={parse}
      />
    </NextIntlClientProvider>,
  );
const titles = () => screen.queryAllByText(/^Version \d+$/u).map((el) => el.textContent);

describe('SettingHistoryCards', () => {
  it('pages 20 at a time: a different second page, then no Show older on the last one', async () => {
    answers = (_code, before) =>
      Promise.resolve(
        ok(
          before === null
            ? versions('alpha', 45, 25)
            : before === '26'
              ? versions('alpha', 25, 5)
              : versions('alpha', 5, 1),
        ),
      );
    mount();
    await screen.findByText('Version 45');
    expect(titles()).toHaveLength(20);
    expect(call).toHaveBeenCalledWith('GET', `${PATH}?code=alpha&limit=21`);
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    await screen.findByText('Version 6');
    expect(titles()).toHaveLength(40);
    expect(call).toHaveBeenCalledWith('GET', `${PATH}?code=alpha&limit=21&before=26`);
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    await screen.findByText('Version 1');
    expect(titles()).toHaveLength(45);
    expect(new Set(titles()).size).toBe(45);
    expect(screen.queryByRole('button', { name: 'Show older changes' })).toBeNull();
  });

  it('shows no Show older when exactly 20 changes exist', async () => {
    answers = () => Promise.resolve(ok(versions('alpha', 20, 1)));
    mount();
    await screen.findByText('Version 20');
    expect(titles()).toHaveLength(20);
    expect(screen.queryByRole('button', { name: 'Show older changes' })).toBeNull();
  });

  it('drops an older page that answers after the admin chose another setting', async () => {
    let finishOlder: (answer: Answer) => void = () => undefined;
    answers = (code, before) => {
      if (code === 'beta') return Promise.resolve(ok([entry('beta', 7)]));
      if (before !== null) return new Promise((resolve) => (finishOlder = resolve));
      return Promise.resolve(ok(versions('alpha', 30, 10)));
    };
    mount();
    await screen.findByText('Version 30');
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Beta' }));
    await screen.findByText('Version 7');
    finishOlder(ok(versions('alpha', 10, 1)));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(titles()).toEqual(['Version 7']);
    expect(screen.getByRole('radio', { name: 'Beta' }).getAttribute('aria-checked')).toBe('true');
  });

  it('chooses a setting with the arrow keys', async () => {
    answers = (code) => Promise.resolve(ok([entry(code, code === 'alpha' ? 3 : 9)]));
    mount();
    await screen.findByText('Version 3');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Alpha' }), { key: 'ArrowRight' });
    expect(await screen.findByText('Version 9')).toBeTruthy();
  });

  it('shows placeholders while loading, and Try again after a failure reads once more', async () => {
    let fail = true;
    answers = () =>
      Promise.resolve(
        fail
          ? { ok: false, failure: { status: 503, code: 'unavailable' } }
          : ok([entry('alpha', 2, { changedBy: null })]),
      );
    mount();
    expect(screen.getByRole('status').textContent).toContain('Loading history');
    expect(await screen.findByText("Couldn't load the history.")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const card = (await screen.findByText('Version 2')).closest('li')!;
    // A change by someone whose name is gone says so by role, with the full date shown.
    expect(within(card).getByText('Former team member')).toBeTruthy();
    expect(card.querySelector('time')?.textContent).toMatch(/2026/u);
    expect(call).toHaveBeenCalledTimes(2);
  });
});
