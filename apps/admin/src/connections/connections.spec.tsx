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
const EMPTY: Connection = {
  service: 'abn-lookup',
  scope: 'market',
  version: 0,
  source: 'none',
  reason: 'not-set',
  accountConfirmed: null,
  needsAccount: false,
  fields: [{ code: 'guid', kind: 'secret', hint: null }],
  lastAction: null,
  updatedAt: null,
  updatedBy: null,
  restorableUntil: null,
  restorableHints: null,
  inUse: 'off',
  tested: true,
  testable: false,
  check: null,
  blockedBy: null,
  subjects: { restore: 's-restore', remove: 's-remove', leaked: 's-leaked', confirm: 's-confirm' },
};
const SAVED: Connection = {
  ...EMPTY,
  version: 2,
  source: 'panel',
  reason: null,
  fields: [{ code: 'guid', kind: 'secret', hint: '41c7' }],
  lastAction: 'replaced',
  updatedAt: '2026-12-27T09:12:00Z',
  updatedBy: 'Ada Admin',
  restorableUntil: '2026-12-28T09:12:00Z',
  restorableHints: { guid: '8d02' },
  testable: true,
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
      // The notice in the bell; ICU select keys take no dash.
      expect(JSON.stringify(messages)).toContain(`${service.code.replaceAll('-', '_')} {<strong>`);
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
    ['leaked', 'It leaked', 'Key deleted. Cancel it at the service too.'],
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
      'Key no longer used here. Cancel it at the service, and ask a developer to delete it from the server.',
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
    await expectToast('Key deleted. Cancel it at the service too.');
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
});

describe('a service whose account an admin confirms', () => {
  const AI: Connection = {
    ...SAVED,
    service: 'claude-bedrock',
    fields: [{ code: 'api-key', kind: 'secret', hint: '41c7' }],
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
    await expectToast('Key deleted. Cancel it at the service too.');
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
    mount({ ...OWN, fields: [{ code: 'api-key', kind: 'secret', hint: null }] });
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
