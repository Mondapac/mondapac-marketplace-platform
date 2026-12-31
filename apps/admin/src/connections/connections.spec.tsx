// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const guarded = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', () => ({
  useGuardedCall: () => guarded,
  isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
    !result.ok && result.failure?.code === 'step-up.cancelled',
}));

import { expectToast } from '../../test/toast-spy.ts';
import { callApi } from '../api/client.ts';
import { ConnectionPanel } from './connection-panel.tsx';
import { ConnectionsList } from './connections-list.tsx';
import { CONNECTION_SERVICES } from './services.ts';
import { connectionsOf, type Connection, type ConnectionChange } from './types.ts';

// Settings › Integrations › Connections. The keys here are invented.

const call = vi.mocked(callApi);
const GUID = '0a1b2c3d-1111-2222-3333-0123456741c7';
const BASE = 'settings/admin/connections';
/** What a field has when the service signs no events with it. */
const PLAIN = { set: true, webhook: false, firstEventAt: null, overlapUntil: null };
const EMPTY: Connection = {
  service: 'abn-lookup',
  scope: 'market',
  version: 0,
  source: 'none',
  reason: 'not-set',
  accountConfirmed: null,
  needsAccount: false,
  fields: [{ code: 'guid', kind: 'secret', hint: null, value: null, optional: false, ...PLAIN }],
  lastAction: null,
  updatedAt: null,
  updatedBy: null,
  restorableUntil: null,
  restorableHints: null,
  inUse: 'off',
  callback: null,
  tested: true,
  testable: false,
  mustAnswer: false,
  check: null,
  blockedBy: null,
  subjects: { restore: 's-restore', remove: 's-remove', leaked: 's-leaked', confirm: 's-confirm' },
};
const SAVED: Connection = {
  ...EMPTY,
  version: 2,
  source: 'panel',
  reason: null,
  fields: [{ code: 'guid', kind: 'secret', hint: '41c7', value: null, optional: false, ...PLAIN }],
  lastAction: 'replaced',
  updatedAt: '2026-12-27T09:12:00Z',
  updatedBy: 'Ada Admin',
  restorableUntil: '2026-12-28T09:12:00Z',
  restorableHints: { guid: '8d02' },
  tested: true,
  testable: true,
  mustAnswer: false,
  check: { outcome: 'working', checkedAt: '2026-12-27T09:12:00Z' },
};
const CHANGES: readonly ConnectionChange[] = [
  {
    version: 2,
    action: 'replaced',
    hints: { guid: '41c7' },
    changedAt: '2026-12-27T09:12:00Z',
    changedBy: 'Ada Admin',
  },
  {
    version: 1,
    action: 'removed',
    hints: null,
    changedAt: '2026-12-26T09:12:00Z',
    changedBy: null,
  },
];

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const mount = (initial: Connection = EMPTY, canManage = true) =>
  wrap(
    <ConnectionPanel
      initial={initial}
      initialHistory={CHANGES}
      marketName="Australia"
      canManage={canManage}
      csrfToken="csrf"
    />,
  );
const refused = (code: string, status = 409, details?: object) =>
  ({ ok: false, failure: { status, code, ...(details ? { details } : {}) } }) as never;
/** What the API answers: reads with `now`, and the first draft or test with `post`. */
const answers = (now: Connection, ...post: unknown[]) =>
  call.mockImplementation(((method: string, path: string) => {
    if (method === 'GET') {
      const body = path === BASE ? { storage: 'file', services: [now] } : { changes: CHANGES };
      return Promise.resolve({ ok: true, status: 200, body });
    }
    return Promise.resolve(post.shift());
  }) as never);
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');
const press = (name: string, inside: HTMLElement = document.body) =>
  fireEvent.click(within(inside).getByRole('button', { name }));
const guid = () => screen.getByLabelText<HTMLInputElement>('Authentication GUID');
const DRAFT = { ok: true, status: 201, body: { id: 'd-1', subject: 'd-1:0' } };

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the list', () => {
  const list = (connection: Connection, canManage = true) =>
    wrap(<ConnectionsList connections={[connection]} canManage={canManage} />);

  it('has the words of every service it knows, and leaves out one it does not', () => {
    for (const service of CONNECTION_SERVICES) {
      const words = messages.connections.service[service.code];
      expect(Object.keys(words)).toEqual(
        expect.arrayContaining(['name', 'about', 'without', 'field']),
      );
      if ('providerUrl' in service) {
        expect(Object.keys(words)).toEqual(expect.arrayContaining(['get-key', 'cancel-key']));
      }
      if ('switchHref' in service) {
        expect(Object.keys(words)).toEqual(
          expect.arrayContaining(['switch', 'switch-page', 'on-without-key']),
        );
      }
      expect(messages.notifications.kind['connection-changed']).toContain(
        ` ${service.code.replaceAll('-', '_')} {<strong>`,
      );
    }
    expect(connectionsOf({ services: [EMPTY, { ...EMPTY, service: 'new-one' }] })).toEqual([EMPTY]);
    expect(connectionsOf({})).toBeNull();
  });

  it.each<[string, Partial<Connection>]>([
    ['Working', {}],
    ['Key refused', { check: { outcome: 'refused', checkedAt: '2026-12-27T09:12:00Z' } }],
    ['Not checked', { check: { outcome: 'no-answer', checkedAt: '2026-12-27T09:12:00Z' } }],
    ['Not checked', { check: null }],
    ['Not set', { source: 'none', reason: 'removed', check: null }],
    ["Key can't be read", { source: 'none', reason: 'unreadable', check: null }],
  ])('says %s', (status, change) => {
    list({ ...SAVED, ...change });
    expect(screen.getByText(status)).toBeTruthy();
  });

  it('links to the service and to the page with its switch, and names a key of the server', () => {
    list({ ...SAVED, source: 'server', inUse: 'on' }, false);
    expect(screen.getByRole('link', { name: 'ABN Lookup' }).getAttribute('href')).toBe(
      '/settings/connections/abn-lookup',
    );
    expect(screen.getByRole('link', { name: 'Seller sign-up' }).getAttribute('href')).toContain(
      '/settings/seller-sign-up',
    );
    expect(screen.getByText('On')).toBeTruthy();
    expect(screen.getByText('From server')).toBeTruthy();
    expect(screen.getByText('View only')).toBeTruthy();
  });
});

describe('a service with values that are no secret', () => {
  const TOKEN = 'pk.a-token-every-browser-gets';
  const MAPS: Connection = {
    ...EMPTY,
    fields: [
      { code: 'guid', kind: 'public', hint: null, value: null, optional: false, ...PLAIN },
      { code: 'style', kind: 'public', hint: null, value: null, optional: true, ...PLAIN },
    ],
  };

  it('shows one whole, with a button that copies it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      mount({
        ...SAVED,
        fields: [
          { code: 'guid', kind: 'public', hint: 'gets', value: TOKEN, optional: false, ...PLAIN },
        ],
      });
      expect(screen.getByText(TOKEN)).toBeTruthy();
      press('Copy Authentication GUID');
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(TOKEN));
      await expectToast('Copied.');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('has the words of the maps, and says that the server may have tokens of its own', async () => {
    const names = [
      'site-token',
      'panel-token',
      'site-style',
      'panel-light-style',
      'panel-dark-style',
    ];
    const field = (code: string) => ({
      code,
      kind: 'public' as const,
      hint: null,
      value: null,
      ...PLAIN,
    });
    const maps: Connection = {
      ...EMPTY,
      service: 'mapbox-maps',
      inUse: 'always',
      fields: names.map((code) => ({ ...field(code), optional: code.endsWith('style') })),
    };
    answers(maps, refused('settings.connection-refused'));
    const { unmount } = mount(maps);
    expect(screen.getByText(/If the server has its own tokens, the maps use those/)).toBeTruthy();
    for (const label of ['Buyer site token', 'Admin panel token']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: TOKEN } });
    }
    press('Test and save');
    // One of the two was refused; which one is not known, so neither is marked.
    expect(
      await screen.findByText(
        'Mapbox refused at least one of the two tokens. Nothing was changed.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/^Key refused\. Nothing was saved/)).toBeNull();
    unmount();
    // Of several values no last four are named: they could be of one that did not change.
    const saved = {
      ...maps,
      source: 'panel' as const,
      reason: null,
      lastAction: 'replaced' as const,
    };
    const both = mount({
      ...saved,
      restorableUntil: SAVED.restorableUntil,
      restorableHints: { 'site-token': '8d02', 'panel-token': '9e13' },
    });
    expect(screen.getByText('Previous keys')).toBeTruthy();
    press('Restore');
    expect(screen.getByText('The previous keys are used again. We test them first.')).toBeTruthy();
    both.unmount();
    // Once it was taken away here, the server's tokens no longer count.
    mount({ ...maps, reason: 'removed', lastAction: 'removed', version: 2 });
    expect(screen.getByText('Without tokens, both maps are drawn without streets.')).toBeTruthy();
    expect(screen.queryByText(/If the server has its own/)).toBeNull();
  });

  it('asks for the required fields alone', async () => {
    answers(SAVED, DRAFT);
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    mount(MAPS);
    press('Test and save');
    expect(await screen.findAllByText(/^Enter the /)).toHaveLength(1);
    fireEvent.change(guid(), { target: { value: TOKEN } });
    press('Test and save');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]![2]).toEqual({ values: { guid: TOKEN }, expectedVersion: 0 });
  });
});

describe('a service without a key', () => {
  it('tests and saves it with the code of the draft, and keeps nothing of it on the page', async () => {
    answers(SAVED, DRAFT);
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount();
    expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull();
    expect(guid().type).toBe('password');
    press('Show');
    expect(guid().type).toBe('text');
    fireEvent.change(guid(), { target: { value: 'x' } });
    fireEvent.change(guid(), { target: { value: '' } });
    expect(guid().type).toBe('password');
    fireEvent.change(guid(), { target: { value: GUID } });
    press('Test and save');
    await expectToast('Key saved.');
    expect(posts()).toEqual([
      ['POST', `${BASE}/abn-lookup/drafts`, { values: { guid: GUID }, expectedVersion: 0 }, 'csrf'],
    ]);
    expect(guarded).toHaveBeenCalledWith('POST', `${BASE}/drafts/d-1/apply`, {}, 'csrf', {
      actionKey: 'settings.connections.change',
      subject: 'd-1:0',
    });
    expect(screen.getAllByText('Ends in 41c7').length).toBeGreaterThan(0);
    expect(document.body.innerHTML).not.toContain(GUID);
  });

  it('asks nothing for an empty field, and says what is wrong with a refused one', async () => {
    answers(
      EMPTY,
      refused('settings.connection-refused'),
      refused('validation.failed', 400, { fields: [{ path: 'values.guid', code: 'format' }] }),
    );
    mount();
    press('Test and save');
    expect(await screen.findByText('Enter the Authentication GUID.')).toBeTruthy();
    expect(document.activeElement).toBe(guid());
    expect(posts()).toEqual([]);
    fireEvent.change(guid(), { target: { value: GUID } });
    press('Test and save');
    expect(await screen.findByText(/^Key refused\. Nothing was saved\./)).toBeTruthy();
    expect(guid().value).toBe(GUID);
    press('Test and save');
    expect(await screen.findByText(/doesn't look like a valid/)).toBeTruthy();
    expect(guarded).not.toHaveBeenCalled();
  });

  it('saves without a test only when the service did not answer and the admin says so', async () => {
    answers(SAVED, refused('settings.connection-no-answer'), DRAFT);
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount();
    fireEvent.change(guid(), { target: { value: GUID } });
    press('Test and save');
    expect(await screen.findByText(/did not answer, so we could not test/)).toBeTruthy();
    press('Save without a test');
    await waitFor(() => expect(guarded).toHaveBeenCalled());
    expect(posts()[1]![2]).toEqual({
      values: { guid: GUID },
      expectedVersion: 0,
      acceptUnchecked: true,
    });
  });

  it('offers no save without a test where only a tested key is saved', async () => {
    answers(EMPTY, refused('settings.connection-no-answer'));
    mount({ ...EMPTY, mustAnswer: true });
    fireEvent.change(guid(), { target: { value: GUID } });
    press('Test and save');
    expect(await screen.findByText(/did not answer/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save without a test' })).toBeNull();
  });

  it('blames no single value when a service refuses two', async () => {
    answers(EMPTY, refused('settings.connection-refused'));
    mount({
      ...EMPTY,
      service: 'amazon-ses',
      fields: [
        {
          code: 'access-key-id',
          kind: 'identifier',
          hint: null,
          value: null,
          optional: false,
          ...PLAIN,
        },
        {
          code: 'secret-access-key',
          kind: 'password',
          hint: null,
          value: null,
          optional: false,
          ...PLAIN,
        },
      ],
      mustAnswer: true,
    });
    for (const label of ['Access key ID', 'Secret access key']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'x' } });
    }
    press('Test and save');
    expect(await screen.findByText(/Check both values/)).toBeTruthy();
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('names the settings a developer must set before Amazon SES can take a key', () => {
    mount({
      ...EMPTY,
      service: 'amazon-ses',
      fields: [
        {
          code: 'access-key-id',
          kind: 'secret',
          hint: null,
          value: null,
          optional: false,
          ...PLAIN,
        },
        {
          code: 'secret-access-key',
          kind: 'password',
          hint: null,
          value: null,
          optional: false,
          ...PLAIN,
        },
      ],
      mustAnswer: true,
      blockedBy: 'settings.connection-server-not-ready',
    });
    expect(
      screen.getByText(/isn't set up for Amazon SES yet.*MAIL_BLOCK_HMAC_KEY_K1/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test and save' })).toBeNull();
  });

  it('keeps the form when the code is cancelled, and asks again for the same draft', async () => {
    answers(SAVED, DRAFT);
    guarded.mockResolvedValue(refused('step-up.cancelled', 0));
    mount();
    fireEvent.change(guid(), { target: { value: GUID } });
    press('Test and save');
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(guid().disabled).toBe(false));
    expect(guid().value).toBe(GUID);
    press('Test and save');
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(2));
    expect(posts()).toHaveLength(1);
  });

  it('shows what is saved now when another admin was first', async () => {
    answers(SAVED, refused('settings.conflict'));
    mount();
    fireEvent.change(guid(), { target: { value: GUID } });
    press('Test and save');
    expect(await screen.findByText(/Someone changed this first/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace key' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Key' }));
    expect(document.body.innerHTML).not.toContain(GUID);
  });

  it('has the focus on the heading as soon as the change of another admin shows', async () => {
    answers(SAVED, refused('settings.conflict'));
    mount();
    fireEvent.change(guid(), { target: { value: GUID } });
    // The form goes away with the pressed button. Read right after the change of the page, before
    // anything React left for later: a wait would hide a moment without focus.
    const focused = new Promise<Element | null>((resolve) => {
      const seen = new MutationObserver(() => {
        if (screen.queryByText(/Someone changed this first/) === null) return;
        seen.disconnect();
        resolve(document.activeElement);
      });
      seen.observe(document.body, { childList: true, characterData: true, subtree: true });
    });
    screen.getByRole('button', { name: 'Test and save' }).focus();
    press('Test and save');
    const at = await focused;
    expect(at).toBe(screen.getByRole('heading', { name: 'Key' }));
  });

  it('has no form where this server keeps no keys', () => {
    mount({ ...EMPTY, blockedBy: 'settings.connections-no-key-store' });
    expect(screen.getByText(/isn't set up to keep keys yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test and save' })).toBeNull();
  });
});

describe('a service with a key', () => {
  it('shows its last characters, who saved it, the previous one and the history', () => {
    mount(SAVED);
    expect(screen.getByText(/by Ada Admin$/)).toBeTruthy();
    expect(screen.getByText('Previous key, ends in 8d02')).toBeTruthy();
    expect(screen.getByText('Key replaced')).toBeTruthy();
    expect(screen.getByText('Key removed')).toBeTruthy();
    expect(screen.queryByLabelText('Authentication GUID')).toBeNull();
  });

  it('can only be read without the manage key', () => {
    mount(SAVED, false);
    expect(screen.getByText('View only')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it.each([
    ['refused', /refused the key\. It is still saved/],
    ['no-answer', /don't know if the key works/],
  ])('tests the key in use: %s', async (outcome, text) => {
    answers(SAVED, { ok: true, status: 200, body: { outcome } });
    mount(SAVED);
    press('Test connection');
    expect(await screen.findByText(text)).toBeTruthy();
    expect(posts()).toEqual([['POST', `${BASE}/abn-lookup/test`, {}, 'csrf']]);
  });

  it('says how long to wait after too many tests', async () => {
    answers(SAVED, refused('settings.connection-tests-used-up', 429, { retryAfterSeconds: 90 }));
    mount(SAVED);
    press('Test connection');
    expect(await screen.findByText('Too many tests. Try again in 2 minutes.')).toBeTruthy();
  });

  it('replaces it in a dialog that stays open when the code is cancelled', async () => {
    answers(SAVED, DRAFT);
    guarded.mockResolvedValueOnce(refused('step-up.cancelled', 0));
    mount(SAVED);
    press('Replace key');
    const dialog = screen.getByRole('dialog', { name: 'Replace the ABN Lookup key' });
    const input = within(dialog).getByLabelText<HTMLInputElement>('New Authentication GUID');
    fireEvent.change(input, { target: { value: GUID } });
    press('Test and save', dialog);
    await waitFor(() => expect(input.readOnly).toBe(false));
    expect(guarded).toHaveBeenCalledTimes(1);
    expect(input.value).toBe(GUID);
    press('Cancel', dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
    press('Replace key');
    expect(screen.getByLabelText<HTMLInputElement>('New Authentication GUID').value).toBe('');
  });

  it('restores the previous one, also without a test when the service did not answer', async () => {
    answers({ ...SAVED, version: 3 });
    guarded
      .mockResolvedValueOnce(refused('settings.connection-no-answer'))
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount(SAVED);
    press('Restore');
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(/ends in 8d02 replaces the key that ends in 41c7/),
    ).toBeTruthy();
    press('Restore key', dialog);
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Restore without a test' }));
    await expectToast('Key restored.');
    const step = { actionKey: 'settings.connections.change', subject: 's-restore' };
    expect(guarded.mock.calls).toEqual([
      ['POST', `${BASE}/abn-lookup/restore`, { expectedVersion: 2 }, 'csrf', step],
      [
        'POST',
        `${BASE}/abn-lookup/restore`,
        { expectedVersion: 2, acceptUnchecked: true },
        'csrf',
        step,
      ],
    ]);
  });

  it.each([
    ['remove', "I don't need it", 'Key removed.'],
    ['leaked', 'It leaked', 'Key deleted. Cancel it at ABN Lookup too.'],
  ])('asks before it takes the key away (%s)', async (command, choice, said) => {
    answers({ ...EMPTY, version: 3, reason: 'removed' });
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount(SAVED);
    press('Remove key');
    expect(guarded).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Remove the ABN Lookup key?' });
    fireEvent.click(within(dialog).getByRole('radio', { name: choice }));
    press('Remove key', dialog);
    await expectToast(said);
    expect(guarded).toHaveBeenCalledWith(
      'POST',
      `${BASE}/abn-lookup/${command}`,
      { expectedVersion: 2 },
      'csrf',
      { actionKey: 'settings.connections.change', subject: `s-${command}` },
    );
    expect(guid()).toBeTruthy();
  });

  it('says that the previous key is in use elsewhere, and changes nothing', async () => {
    const fields = [{ path: 'values.token', code: 'used-elsewhere' }];
    guarded.mockResolvedValueOnce(refused('validation.failed', 400, { fields }));
    mount({ ...SAVED, service: 'mapbox-search' });
    press('Restore');
    const dialog = screen.getByRole('dialog');
    press('Restore key', dialog);
    expect(
      await within(dialog).findByText(/can't share a token\. Nothing was changed\./),
    ).toBeTruthy();
  });

  it('takes away the key of a service that this server does not use, and nothing else', () => {
    mount({
      ...{ ...SAVED, source: 'none', reason: 'not-offered', testable: false },
      ...{ blockedBy: 'settings.connection-not-offered', restorableUntil: null },
    });
    expect(screen.getByText('Not used here')).toBeTruthy();
    expect(screen.getByText(/doesn't use ABN Lookup\. There is still a key for it/)).toBeTruthy();
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
      'Remove key',
    ]);
  });

  it('says of a key of the server that a developer deletes it', async () => {
    answers({ ...EMPTY, version: 1, reason: 'removed', lastAction: 'leaked' });
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount({ ...EMPTY, source: 'server', reason: null });
    press('Remove key');
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'It leaked' }));
    expect(within(dialog).getByText(/ask a developer to delete it from the server/)).toBeTruthy();
    press('Remove key', dialog);
    await expectToast(
      'Key no longer used here. Cancel it at ABN Lookup, and ask a developer to delete it from the server.',
    );
  });

  it('deletes a leaked previous key when none is in use', async () => {
    answers({ ...EMPTY, version: 4, reason: 'removed', lastAction: 'leaked' });
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount({ ...SAVED, ...{ source: 'none', reason: 'removed', lastAction: 'removed' } });
    expect(screen.queryByRole('button', { name: 'Remove key' })).toBeNull();
    press('Delete now');
    const dialog = screen.getByRole('dialog', { name: 'Delete the previous ABN Lookup key?' });
    expect(within(dialog).queryByRole('radio')).toBeNull();
    expect(guarded).not.toHaveBeenCalled();
    press('Delete now', dialog);
    await expectToast('Key deleted. Cancel it at ABN Lookup too.');
    expect(guarded.mock.calls[0]?.[1]).toBe(`${BASE}/abn-lookup/leaked`);
  });

  it('can remove a key the server cannot read', () => {
    mount({ ...SAVED, source: 'none', reason: 'unreadable', check: null });
    expect(screen.getByText("Key can't be read")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove key' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete now' })).toBeNull();
  });

  it('judges nothing while the server still loads the key', () => {
    mount({ ...SAVED, source: 'none', reason: 'starting', check: null, restorableUntil: null });
    expect(screen.getByText('Not checked')).toBeTruthy();
    expect(screen.getByText(/still loading this key/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test and save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove key' })).toBeNull();
  });

  it('gives the focus to the heading when a change took the button away', async () => {
    answers({ ...EMPTY, version: 3, reason: 'removed' });
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount(SAVED);
    screen.getByRole('button', { name: 'Remove key' }).focus();
    press('Remove key');
    press('Remove key', screen.getByRole('dialog'));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Key' })),
    );
  });

  it.each([
    ['off', SAVED, 'Saving a key does not turn this on.'],
    ['on', EMPTY, /^On, but nothing is checked until you add a key/],
  ] as const)('says what the switch means here: %s', (inUse, connection, text) => {
    mount({ ...connection, inUse });
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('adds no words to a switch that is on with a key', () => {
    mount({ ...SAVED, inUse: 'on' });
    expect(screen.queryByText('Saving a key does not turn this on.')).toBeNull();
    expect(screen.queryByText(/nothing is checked until/)).toBeNull();
  });

  it('reminds the admin to cancel a leaked key at the service', () => {
    mount({ ...EMPTY, version: 3, reason: 'removed', lastAction: 'leaked' });
    expect(screen.getByText('This key was marked as leaked')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: /^Cancel the key at ABN Lookup ?\(opens in a new tab\)$/ })
        .getAttribute('href'),
    ).toMatch(/^https:\/\/abr\.business\.gov\.au\//);
  });

  describe('of a courier that signs its events', () => {
    const secret = { kind: 'secret', value: null, optional: false, set: true } as const;
    const DRIVE: Connection = {
      ...SAVED,
      service: 'mondapac-drive',
      fields: [
        { ...secret, code: 'api-key', hint: 'a1b2', ...PLAIN },
        { ...secret, code: 'webhook-secret', hint: 'c3d4', ...PLAIN, webhook: true },
      ],
      restorableHints: null,
      restorableUntil: null,
    };
    const [apiKey, hook] = DRIVE.fields as [
      Connection['fields'][number],
      Connection['fields'][number],
    ];

    it('says that no event came yet, and until when the old secret counts', () => {
      mount({ ...DRIVE, fields: [apiKey, { ...hook, overlapUntil: '2026-12-28T09:12:00Z' }] });
      expect(screen.getByText('Working')).toBeTruthy();
      expect(screen.getByText('Waiting for first message')).toBeTruthy();
      expect(
        screen.getByText(
          /^No message from Mondapac Drive has used this secret .* also works until 28 Dec 2026/,
        ),
      ).toBeTruthy();
      press('Replace keys');
      expect(
        within(screen.getByRole('dialog')).getByText(
          /^If you change the webhook secret, the old one still works for 24 hours/,
        ),
      ).toBeTruthy();
    });

    it('speaks of keys, and names none by four characters that may be of another', () => {
      mount({
        ...DRIVE,
        restorableUntil: '2026-12-28T09:12:00Z',
        restorableHints: { 'api-key': 'a1b2', 'webhook-secret': 'zz99' },
      });
      expect(screen.getByText('Previous keys')).toBeTruthy();
      press('Restore');
      const dialog = screen.getByRole('dialog', {
        name: 'Restore the previous Mondapac Drive keys?',
      });
      expect(
        within(dialog).getByText('The previous keys are used again. We test them first.'),
      ).toBeTruthy();
      expect(
        within(dialog).getByText(
          /^For 24 hours after this, the webhook secret in use now still works\./,
        ),
      ).toBeTruthy();
    });

    it('says when the first one came', () => {
      const came = { ...hook, firstEventAt: '2026-12-27T10:00:00Z' };
      mount({ ...DRIVE, fields: [apiKey, came] });
      expect(screen.queryByText('Waiting for first message')).toBeNull();
      expect(screen.getByText(/^First message: 27 Dec 2026/)).toBeTruthy();
    });

    it('waits for no event with a secret the server does not have', () => {
      mount({ ...DRIVE, source: 'server', fields: [apiKey, { ...hook, hint: null, set: false }] });
      expect(screen.getByText('Not set')).toBeTruthy();
      expect(screen.queryByText('Waiting for first message')).toBeNull();
    });

    it('says before anything is typed that a pilot keeps no key of a courier', () => {
      mount({
        ...EMPTY,
        service: 'mondapac-drive',
        fields: DRIVE.fields.map((field) => ({ ...field, set: false, hint: null })),
        blockedBy: 'settings.connection-high-risk',
      });
      expect(
        screen.getByText(
          /can't save the Mondapac Drive keys .* because they can book real deliveries/,
        ),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Test and save' })).toBeNull();
    });

    it('names the field whose value counts for another one', async () => {
      answers(
        DRIVE,
        refused('validation.failed', 422, {
          fields: [{ path: 'values.webhook-secret', code: 'counts-already' }],
        }),
      );
      mount(DRIVE);
      press('Replace keys');
      const dialog = screen.getByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText('New webhook secret'), {
        target: { value: 'canary-hook' },
      });
      press('Test and save', dialog);
      expect(
        await within(dialog).findByText(/was just before, another key of this service/),
      ).toBeTruthy();
    });
  });

  describe('Stripe', () => {
    const secret = { ...PLAIN, optional: false, value: null };
    const STRIPE: Connection = {
      ...SAVED,
      service: 'stripe',
      scope: 'site',
      inUse: 'always',
      mustAnswer: true,
      fields: [
        { ...secret, code: 'secret-key', kind: 'secret', hint: '6789' },
        { ...secret, code: 'publishable-key', kind: 'public', hint: '6789', value: 'pk_test_x' },
        {
          ...{ ...secret, code: 'payment-method-configuration', kind: 'public', hint: '6789' },
          value: 'pmc_x',
        },
      ],
    };
    const HOOKS: Connection = {
      ...SAVED,
      ...{
        service: 'stripe-webhooks',
        inUse: 'always',
        tested: false,
        testable: false,
        check: null,
      },
      fields: (['platform-secret', 'connect-secret'] as const).map((code) => ({
        ...{ ...secret, code, kind: 'secret', hint: 'aaaa', webhook: true },
      })),
    };
    const enterSecret = (dialog: HTMLElement) =>
      fireEvent.change(within(dialog).getByLabelText('New secret key'), {
        target: { value: 'sk_test_canary0123456789' },
      });

    it('says that the refused key can be of another account', async () => {
      answers(STRIPE, refused('settings.connection-refused'));
      mount(STRIPE);
      press('Replace keys');
      const dialog = screen.getByRole('dialog');
      enterSecret(dialog);
      press('Test and save', dialog);
      expect(await within(dialog).findByText(/from Mondapac's own Stripe account/)).toBeTruthy();
    });

    it('offers no way around the test when Stripe does not answer', async () => {
      answers(STRIPE, refused('settings.connection-no-answer'));
      mount(STRIPE);
      press('Replace keys');
      const dialog = screen.getByRole('dialog');
      enterSecret(dialog);
      press('Test and save', dialog);
      expect(await within(dialog).findByText(/did not answer, so we could not test/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Save without a test' })).toBeNull();
    });

    it('asks for the account on the server before anything is typed', () => {
      mount({
        ...{ ...STRIPE, source: 'none', reason: 'not-set', version: 0 },
        blockedBy: 'settings.connection-account-not-set',
      });
      expect(screen.getByText(/does not know which Stripe account is ours/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Test and save' })).toBeNull();
    });

    it('promises no test of the webhook secrets, and names both in the note', () => {
      mount(HOOKS);
      press('Replace keys');
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByRole('button', { name: 'Save' })).toBeTruthy();
      expect(
        within(dialog).getByText(
          /If you change the payments signing secret or the seller accounts signing secret, the old one .* Change it at Stripe in/,
        ),
      ).toBeTruthy();
      // What each secret is, also when it is replaced.
      expect(within(dialog).getByText(/open the endpoint for connected accounts/)).toBeTruthy();
    });

    it('takes the first messages as the only sign that the webhook secrets work', () => {
      const show = (change: Partial<Connection>) => {
        cleanup();
        mount({ ...HOOKS, ...change });
      };
      const heard = HOOKS.fields.map((field) => ({
        ...field,
        firstEventAt: '2026-12-27T00:00:00Z',
      }));
      show({ fields: [heard[0]!, { ...HOOKS.fields[1]!, firstEventAt: null }] });
      expect(screen.getByText('Waiting for first message')).toBeTruthy();
      expect(screen.queryByText('Not checked')).toBeNull();
      expect(screen.getByText(/The first message shows that they work/)).toBeTruthy();
      show({ fields: heard });
      expect(screen.getByText('Working')).toBeTruthy();
      show({ source: 'server' });
      expect(screen.getByText('From server')).toBeTruthy();
      expect(screen.queryByText('Not checked')).toBeNull();
      expect(screen.queryByText('Working')).toBeNull();
    });
  });
});

describe('the keys of buyer sign-in', () => {
  const ADDRESS = 'https://shop.example/api/identity/customer/social/facebook/callback';
  const APP = '123456789012345';
  const field = (code: string, kind: 'public' | 'secret', hint: string | null, value?: string) => ({
    ...{ code, kind, hint },
    value: value ?? null,
    optional: false,
    ...PLAIN,
  });
  const NONE: Connection = {
    ...EMPTY,
    service: 'facebook-sign-in',
    scope: 'site',
    fields: [field('app-id', 'public', null), field('app-secret', 'secret', null)],
    callback: { address: ADDRESS },
  };
  const FACEBOOK: Connection = {
    ...SAVED,
    ...{ service: 'facebook-sign-in', scope: 'site', callback: NONE.callback },
    fields: [field('app-id', 'public', '2345', APP), field('app-secret', 'secret', 'cdef')],
    restorableHints: { 'app-id': '2345', 'app-secret': '9999' },
  };
  const WARNING = /This is a different Facebook app/;
  const appId = (label = 'App ID') => screen.getByLabelText<HTMLInputElement>(label);

  it('shows the address to register before there is a key, and says when there is none', () => {
    mount(NONE);
    expect(screen.getByText(ADDRESS)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy Redirect address' })).toBeTruthy();
    expect(appId().type).toBe('text');
    expect(appId('App secret').type).toBe('password');
    cleanup();
    mount({ ...NONE, callback: { address: null } });
    expect(screen.getByText(/has no redirect address yet/)).toBeTruthy();
  });

  it('shows the App ID whole and names a key by the end of its secret', () => {
    mount(FACEBOOK);
    expect(screen.getByText(APP)).toBeTruthy();
    expect(screen.getByText('Ends in cdef')).toBeTruthy();
    expect(screen.getByText('Previous key, ends in 9999')).toBeTruthy();
    press('Restore');
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(/ends in 9999 replaces the key that ends in cdef/),
    ).toBeTruthy();
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  const OTHER = { ...FACEBOOK, restorableHints: { 'app-id': '7777', 'app-secret': '9999' } };
  const box = () => screen.getByRole<HTMLInputElement>('checkbox');
  const type = (value: string, label?: string) =>
    fireEvent.change(appId(label), { target: { value } });

  it('asks to confirm another app on its own before a replacement', async () => {
    answers(OTHER, refused('settings.connection-no-answer'), DRAFT);
    mount(FACEBOOK);
    press('Replace keys');
    expect(screen.queryByText(WARNING)).toBeNull();
    type(` ${APP} `, 'New App ID');
    expect(screen.queryByText(WARNING)).toBeNull();
    type('99999', 'New App ID');
    expect(screen.getByText(/connected Facebook with the old app can't log in/)).toBeTruthy();
    press('Test and save');
    // The saved secret belongs to the old app.
    await waitFor(() => expect(appId('New App secret').getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getAllByText('Enter the App secret of the new app.').length).toBeGreaterThan(0);
    type('ab'.repeat(16), 'New App secret');
    press('Test and save');
    expect(await screen.findByText('Tick the box to go on.')).toBeTruthy();
    expect(document.activeElement).toBe(box());
    expect(posts()).toEqual([]);
    fireEvent.click(box());
    type('88888', 'New App ID');
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    press('Test and save');
    await screen.findByRole('button', { name: 'Save without a test' });
    expect(posts()).toHaveLength(1);
    fireEvent.click(box());
    press('Save without a test');
    expect(await screen.findByText('Tick the box to go on.')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    // A closed dialog forgets the tick.
    fireEvent.click(box());
    press('Cancel');
    press('Replace keys');
    type('88888', 'New App ID');
    expect(box().checked).toBe(false);
    expect(screen.queryByText('Tick the box to go on.')).toBeNull();
  });

  it('asks the same before a restore that brings another app back', async () => {
    mount(OTHER);
    press('Restore');
    expect(screen.getByText(/with the app in use now can't log in/)).toBeTruthy();
    press('Restore keys');
    expect(await screen.findByText('Tick the box to go on.')).toBeTruthy();
    expect(guarded).not.toHaveBeenCalled();
    fireEvent.click(box());
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    answers(FACEBOOK);
    press('Restore keys');
    await expectToast('Keys restored.');
  });

  it('asks after a removal too, but not at the very first key', () => {
    mount(NONE);
    type('99999');
    expect(screen.queryByRole('checkbox')).toBeNull();
    cleanup();
    const removed = { ...NONE, version: 3, reason: 'removed' } as const;
    mount({ ...removed, restorableHints: FACEBOOK.restorableHints });
    type(APP);
    expect(screen.queryByRole('checkbox')).toBeNull();
    type('99999');
    expect(screen.getByText(WARNING)).toBeTruthy();
    cleanup();
    // Nothing is left of a leaked key, so no one can say that the app is a different one.
    mount(removed);
    type(APP);
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(screen.getByText(/^Use the same App ID as before/)).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'I checked the App ID.' })).toBeTruthy();
  });

  it('names every value when a pair is refused', async () => {
    answers(NONE, refused('settings.connection-refused'));
    mount(NONE);
    type(APP);
    type('ab'.repeat(16), 'App secret');
    press('Test and save');
    expect(await screen.findByText(/Check the App ID and App secret, then try again/)).toBeTruthy();
  });

  it('offers no Remove for a server key that nobody could set again here', () => {
    const server: Connection = { ...FACEBOOK, version: 0, source: 'server', restorableUntil: null };
    mount(server);
    expect(screen.getByRole('button', { name: 'Remove keys' })).toBeTruthy();
    cleanup();
    for (const blockedBy of [
      'settings.connection-shared-by-markets',
      'settings.connection-server-only',
    ]) {
      mount({ ...server, blockedBy });
      expect(screen.queryByRole('button', { name: 'Remove keys' })).toBeNull();
      cleanup();
    }
    mount({ ...server, blockedBy: 'settings.connection-server-only' });
    expect(screen.getByText(/can only be set on the server by a developer/)).toBeTruthy();
  });

  it('says above the button that a method which is on goes live with its first key', async () => {
    const LIVE = /Buyers will see "Continue with Facebook" when you save/;
    const HREF = '/settings/buyer-sign-in#setting-buyer-sign-in-facebook';
    mount(NONE);
    expect(screen.queryByText(LIVE)).toBeNull();
    cleanup();
    const on: Connection = { ...NONE, inUse: 'on' };
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    answers({ ...FACEBOOK, inUse: 'on' }, DRAFT);
    mount(on);
    expect(screen.getByText(LIVE)).toBeTruthy();
    for (const link of screen.getAllByRole('link', { name: 'Buyer sign-in' })) {
      expect(link.getAttribute('href')).toBe(HREF);
    }
    type(APP);
    type('ab'.repeat(16), 'App secret');
    press('Test and save');
    await expectToast('Key saved. Buyers will soon see "Continue with Facebook".');
    expect(screen.queryByText(LIVE)).toBeNull();
    cleanup();
    // Without a redirect address the button stays hidden, with a key too.
    for (const connection of [on, { ...FACEBOOK, inUse: 'on' as const }]) {
      mount({ ...connection, callback: { address: null } });
      expect(screen.queryByText(LIVE)).toBeNull();
      expect(screen.getByText(/until this market has a redirect address/)).toBeTruthy();
      cleanup();
    }
  });
});

describe('a service whose account an admin confirms', () => {
  const AI: Connection = {
    ...SAVED,
    service: 'claude-bedrock',
    fields: [
      { code: 'api-key', kind: 'secret', hint: '41c7', value: null, optional: false, ...PLAIN },
    ],
    restorableHints: { 'api-key': '8d02' },
    needsAccount: true,
    accountConfirmed: false,
  };

  it('says that the key waits, and confirms it only with the box ticked and a two-step code', async () => {
    answers({ ...AI, version: 3, accountConfirmed: true, lastAction: 'confirmed' });
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount(AI);
    expect(screen.getByText('Account not confirmed')).toBeTruthy();
    expect(screen.getByText(/confirm that it belongs to Mondapac's own account/)).toBeTruthy();
    press('Confirm account');
    const dialog = screen.getByRole('dialog', {
      name: 'Confirm the account of this key?',
    });
    expect(within(dialog).getByText('This is about the key that ends in 41c7.')).toBeTruthy();
    press('Confirm account', dialog);
    expect(within(dialog).getByRole('alert').textContent).toMatch(/tick the box/);
    expect(guarded).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: "This key was made in Mondapac's own AWS account.",
      }),
    );
    press('Confirm account', dialog);
    await expectToast('Account confirmed.');
    expect(guarded).toHaveBeenCalledWith(
      'POST',
      `${BASE}/claude-bedrock/confirm`,
      { expectedVersion: 2 },
      'csrf',
      { actionKey: 'settings.connections.change', subject: 's-confirm' },
    );
    expect(screen.getByText('Working')).toBeTruthy();
    expect(screen.queryByText('Account not confirmed')).toBeNull();
    // Who confirmed is not who saved the key.
    expect(screen.getByText('Account confirmed')).toBeTruthy();
  });

  it('says before the confirmation that AI features start using the key', () => {
    mount({ ...AI, inUse: 'on' });
    press('Confirm account');
    expect(screen.getByText(/They can use this key as soon as you confirm/)).toBeTruthy();
    press('Cancel', screen.getByRole('dialog'));
    cleanup();
    mount({ ...AI, inUse: 'off' });
    press('Confirm account');
    expect(screen.queryByText(/They can use this key/)).toBeNull();
  });

  it('leaves the page when the last key of a service not used here is gone', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { services: [EMPTY] } } as never);
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount({
      ...{ ...AI, source: 'none', reason: 'not-offered', testable: false, check: null },
      ...{ blockedBy: 'settings.connection-not-offered', restorableUntil: null },
    });
    press('Remove key');
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'It leaked' }));
    press('Remove key', dialog);
    await expectToast('Key deleted. Cancel it at Amazon Bedrock too.');
    expect(push).toHaveBeenCalledWith('/settings/connections');
    expect(screen.queryByText(/This page may be out of date/)).toBeNull();
  });

  it('does not call a service unused when the server only cannot read its key', () => {
    mount({
      ...{ ...SAVED, source: 'none', reason: 'unreadable', check: null, testable: false },
      ...{ blockedBy: 'settings.connections-no-key-store', restorableUntil: null },
    });
    expect(screen.getByText(/isn't set up to keep keys yet/)).toBeTruthy();
    expect(screen.queryByText(/doesn't use ABN Lookup/)).toBeNull();
  });

  it('does not call a waiting key in use before it is replaced', () => {
    mount(AI);
    press('Replace key');
    expect(screen.getByText(/^The new key replaces the saved one/)).toBeTruthy();
    expect(screen.queryByText(/The key in use works until/)).toBeNull();
  });

  it('says after a restore that the account comes next', async () => {
    answers({ ...AI, version: 4, lastAction: 'restored' });
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    mount({ ...AI, version: 3, accountConfirmed: true });
    press('Restore');
    press('Restore key', screen.getByRole('dialog'));
    await expectToast('Key restored. Now confirm the account.');
  });

  it('names nobody to cancel a leaked key of our own model but the team that runs it', () => {
    const own = { ...AI, service: 'mondapac-intelligence', source: 'none', accountConfirmed: null };
    mount({ ...own, reason: 'removed', lastAction: 'leaked' } as Connection);
    expect(
      screen.getByText(/Ask the team that runs the model to cancel it\. Then add/),
    ).toBeTruthy();
  });

  it('takes away a key of the server for a service that is not used here', () => {
    const { version, lastAction, updatedAt, updatedBy } = EMPTY;
    mount({
      ...{ ...AI, version, lastAction, updatedAt, updatedBy, accountConfirmed: null },
      ...{ source: 'none', reason: 'not-offered', testable: false, check: null },
      ...{ blockedBy: 'settings.connection-not-offered', restorableUntil: null },
    });
    press('Remove key');
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'It leaked' }));
    expect(within(dialog).getByText(/ask a developer to delete it from the server/)).toBeTruthy();
  });

  it('says before a replacement and a restore that the service stops until then', () => {
    mount({ ...AI, accountConfirmed: true });
    press('Replace key');
    expect(
      screen.getByText(/can't be used until you confirm the account of the new key/),
    ).toBeTruthy();
    press('Cancel', screen.getByRole('dialog'));
    press('Restore');
    expect(screen.getByText(/You may have to confirm its account again/)).toBeTruthy();
  });

  it('shows the waiting key without a button to an admin who may only look', () => {
    mount(AI, false);
    expect(screen.getByText('Account not confirmed')).toBeTruthy();
    expect(screen.getByText(/An admin who can change connections must confirm/)).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('promises no test where there is none, and links to no provider for our own model', () => {
    const OWN = { ...EMPTY, service: 'mondapac-intelligence', tested: false, needsAccount: true };
    mount({
      ...OWN,
      fields: [
        { code: 'api-key', kind: 'secret', hint: null, value: null, optional: false, ...PLAIN },
      ],
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test and save' })).toBeNull();
    expect(
      screen.getByText(/After that, confirm that the key is for Mondapac's own model server/),
    ).toBeTruthy();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/settings/ai-gateway',
    ]);
  });
});
