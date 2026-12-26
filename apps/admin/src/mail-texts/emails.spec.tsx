// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/settings/emails',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AUTOMATIC_EMAILS_VIEW } from '../marketing/automatic-emails-types.ts';
import { GuardedCallContext } from '../step-up/step-up.tsx';
import { ResetEmailsDialog, TestEmailsDialog } from './email-dialogs.tsx';
import { EmailsView } from './emails-view.tsx';
import { ReturnAllDialog } from './return-all-dialog.tsx';
import {
  canReset,
  EMAIL_TEXTS_EDIT,
  EMAIL_TEXTS_PUBLISH,
  EMAIL_TEXTS_VIEW,
  readSelection,
  resetPath,
  type EmailRow,
  type EmailsAnswer,
} from './types.ts';

const call = vi.mocked(callApi);
const PATH = 'notifications/admin/mail-texts';
const OWN = 'admin@example.com';

const row = (mail: string, over: Partial<EmailRow> = {}): EmailRow => ({
  id: mail,
  mail,
  state: null,
  name: mail,
  recipient: 'customer',
  topic: 'order',
  sentWhen: 'when an order is placed',
  subject: `Subject of ${mail}`,
  version: 0,
  editability: 'editable',
  isEdited: false,
  hasDraft: false,
  attention: [],
  outdatedLanguages: [],
  changedAt: null,
  changedByName: null,
  ...over,
});

const PLAIN = row('ordering.plain', { name: 'Order confirmation' });
const EDITED = row('ordering.edited', {
  name: 'Order shipped',
  version: 4,
  isEdited: true,
  hasDraft: true,
  attention: ['translation-outdated', 'default-changed'],
  outdatedLanguages: ['fa', 'ar'],
  changedAt: '2026-12-20T02:00:00.000Z',
  changedByName: 'Sample Admin',
});
const DRAFT = row('ordering.draft', { name: 'Order delivered', version: 2, hasDraft: true });
const LOCKED = row('identity.locked', {
  name: 'Admin sign-in code',
  recipient: 'admin',
  topic: 'security',
  editability: 'view-only',
});
const SOON = row('sellers.soon', {
  name: 'Seller welcome',
  recipient: 'seller',
  subject: null,
  editability: 'not-yet',
});
const ROWS = [PLAIN, EDITED, DRAFT, LOCKED, SOON];

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});
const page = (items: readonly EmailRow[], over: Partial<EmailsAnswer> = {}): EmailsAnswer => ({
  isEditingOn: true,
  isTranslationStateKnown: true,
  editors: [],
  items,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  total: items.length,
  hasNext: false,
  ...over,
});

let post: (path: string, body: unknown) => unknown;
let list: EmailsAnswer;
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  list = page(ROWS);
  post = () => ok({});
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockImplementation(((method: string, path: string, body: unknown) => {
    if (method === 'POST') return Promise.resolve(post(path, body));
    if (path.startsWith(`${PATH}/counts`)) {
      return Promise.resolve(ok({ counts: { all: 5, edited: 1, attention: 1 } }));
    }
    if (path.startsWith('lists/')) return Promise.resolve(ok({ filters: [] }));
    return Promise.resolve(ok(list));
  }) as typeof callApi);
});
afterEach(cleanup);

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const mount = (keys: readonly string[] = [EMAIL_TEXTS_VIEW, EMAIL_TEXTS_EDIT]) =>
  wrap(
    <EmailsView
      permissionKeys={keys}
      csrfToken="csrf-1"
      address={OWN}
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      zone="Australia/Brisbane"
    />,
  );
const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!;

describe('EmailsView', () => {
  it('shows who gets each email, when, its text and what needs somebody', async () => {
    mount();
    const edited = await rowOf('Order shipped');
    expect(edited.textContent).toContain('Sent when an order is placed');
    expect(within(edited).getByText('Edited')).toBeTruthy();
    expect(within(edited).getByText('Draft')).toBeTruthy();
    expect(within(edited).getByText('Translation out of date')).toBeTruthy();
    expect(within(edited).getByText('Persian, Arabic')).toBeTruthy();
    expect(within(edited).getByText('Default text changed')).toBeTruthy();
    expect(within(edited).getByText('Sample Admin')).toBeTruthy();
    expect((await rowOf('Admin sign-in code')).textContent).toContain('a security email to admins');
    expect((await rowOf('Seller welcome')).textContent).toContain('Editing opens soon');
  });

  it('reads the list once, though every answer brings a new list of editors', async () => {
    const answers = call.getMockImplementation()!;
    // As over the network: no answer shares an object with the one before.
    call.mockImplementation(async (...args: Parameters<typeof callApi>) =>
      structuredClone(await answers(...args)),
    );
    list = page(ROWS, { editors: [{ id: 'adm-1', name: 'Sample Admin' }] });
    mount();
    await rowOf('Order shipped');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const reads = call.mock.calls.filter(([, path]) => path.startsWith(`${PATH}?`));
    expect(reads).toHaveLength(1);
  });

  it('opens an email from its row', async () => {
    mount();
    const link = within(await rowOf('Order shipped')).getByRole('link', { name: /Order shipped/ });
    expect(link.getAttribute('href')).toBe('/settings/emails/ordering.edited');
  });

  it('shows a value of the subject in words, not as the code writes it', async () => {
    list = page([{ ...PLAIN, subject: 'Your order {orderNumber} is on its way' }]);
    mount();
    expect((await rowOf('Order confirmation')).textContent).toContain(
      'Your order [order number] is on its way',
    );
  });

  it('offers nothing that changes or sends to an admin who only looks', async () => {
    mount([EMAIL_TEXTS_VIEW]);
    await rowOf('Order shipped');
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });

  it('says so while edited texts cannot be published', async () => {
    list = page(ROWS, { isEditingOn: false });
    mount();
    expect(await screen.findByText(/Edited texts cannot be published yet/)).toBeTruthy();
  });

  it('says so when the translations could not be checked', async () => {
    list = page([{ ...PLAIN, outdatedLanguages: null }], { isTranslationStateKnown: false });
    mount();
    expect(await screen.findByText(/^The translations could not be checked/)).toBeTruthy();
    expect(screen.getByText('Translation not checked')).toBeTruthy();
  });

  it('links to the switches of the automatic emails for an admin who may see them', async () => {
    mount([EMAIL_TEXTS_VIEW, AUTOMATIC_EMAILS_VIEW]);
    await rowOf('Order shipped');
    expect(screen.getByRole('link', { name: 'Automatic emails' }).getAttribute('href')).toBe(
      '/automatic-emails',
    );
    cleanup();
    mount([EMAIL_TEXTS_VIEW]);
    await rowOf('Order shipped');
    expect(screen.queryByRole('link', { name: 'Automatic emails' })).toBeNull();
  });

  describe('the return of all emails', () => {
    const start = async () => {
      mount([EMAIL_TEXTS_VIEW, EMAIL_TEXTS_PUBLISH]);
      await screen.findAllByText('Order confirmation');
      fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Return all emails to default…' }));
      return within(await screen.findByRole('dialog'));
    };
    const confirm = 'Return all to default';

    it('says how many change and works while editing is switched off', async () => {
      list = page(ROWS, { isEditingOn: false });
      const dialog = await start();
      await dialog.findByText('1 edited email goes back to its default text.');
      expect(posts()).toEqual([]);
      const reads = () =>
        call.mock.calls.filter(([, path]) => String(path).startsWith(`${PATH}?`)).length;
      const before = reads();
      post = () => ok({ mails: 1 });
      fireEvent.click(dialog.getByRole('button', { name: confirm }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(posts()[0]!.slice(1, 4)).toEqual([`${PATH}/return-all`, {}, 'csrf-1']);
      await waitFor(() => expect(reads()).toBeGreaterThan(before));
    });

    it('still works when the number cannot be read, and says when it failed', async () => {
      const usual = call.getMockImplementation()!;
      call.mockImplementation((method: string, path: string, body: unknown) =>
        path === `${PATH}/counts`
          ? Promise.resolve(refused(500, 'internal'))
          : usual(method as 'GET', path, body),
      );
      const dialog = await start();
      await dialog.findByText(/could not be read/);
      post = () => refused(0, 'network');
      fireEvent.click(dialog.getByRole('button', { name: confirm }));
      await dialog.findByText(/We could not tell whether it worked/);
    });

    it('goes through the two-step code, and does not wait for the number', async () => {
      call.mockImplementation(() => new Promise(() => undefined));
      const guarded = vi.fn(() => Promise.resolve(ok({ mails: 2 })));
      const onReturned = vi.fn();
      wrap(
        <GuardedCallContext.Provider value={guarded as never}>
          <ReturnAllDialog csrfToken="csrf-1" onClose={vi.fn()} onReturned={onReturned} />
        </GuardedCallContext.Provider>,
      );
      fireEvent.click(screen.getByRole('button', { name: confirm }));
      await waitFor(() => expect(onReturned).toHaveBeenCalledOnce());
      expect(guarded).toHaveBeenCalledExactlyOnceWith('POST', `${PATH}/return-all`, {}, 'csrf-1');
    });

    it('is not offered without the permission to publish', async () => {
      mount();
      await screen.findAllByText('Order confirmation');
      expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    });
  });

  it('asks the API for the view and the search, and counts without them', async () => {
    mount();
    await rowOf('Order shipped');
    fireEvent.click(screen.getByRole('button', { name: /^Sellers/ }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'code' } });
    const asked = () => call.mock.calls.map(([, path]) => String(path));
    await waitFor(() =>
      expect(
        asked().some(
          (path) =>
            path.startsWith(`${PATH}?`) && path.includes('view=sellers') && path.includes('q=code'),
        ),
      ).toBe(true),
    );
    for (const path of asked().filter((each) => each.startsWith(`${PATH}/counts`))) {
      expect(path).not.toMatch(/view=|q=/);
    }
  });

  it('opens the reset of one row from its menu', async () => {
    mount();
    const edited = await rowOf('Order shipped');
    fireEvent.click(within(edited).getByRole('button', { name: 'Actions for Order shipped' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reset to default…' }));
    expect(await screen.findByText('Reset "Order shipped" to its default text?')).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });
});

describe('the reset', () => {
  it('goes back to the default only where something stands against it', () => {
    expect(ROWS.filter(canReset)).toEqual([EDITED, DRAFT]);
    expect(resetPath(EDITED)).toBe(`${PATH}/ordering.edited/draft/reset`);
    expect(resetPath(DRAFT)).toBe(`${PATH}/ordering.draft/draft/discard`);
  });

  const open = (rows: readonly EmailRow[]) => {
    const onClose = vi.fn();
    const onChanged = vi.fn();
    wrap(
      <ResetEmailsDialog
        task={{ kind: 'reset', rows }}
        csrfToken="csrf-1"
        isEditingOn={false}
        onClose={onClose}
        onChanged={onChanged}
      />,
    );
    return { onClose, onChanged };
  };

  it('sends each email with the version that was read, and leaves the others out', async () => {
    const { onClose, onChanged } = open(ROWS);
    expect(screen.getByText('Reset 2 emails to their default text?')).toBeTruthy();
    expect(screen.getByText(/^3 chosen emails have their default text already/)).toBeTruthy();
    expect(screen.getByText(/^1 edited email gets the default text as its draft/)).toBeTruthy();
    expect(screen.getByText(/^1 draft is deleted and cannot be brought back/)).toBeTruthy();
    expect(screen.getByText('Publishing is not switched on yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posts().map(([, path, body, token]) => [path, body, token])).toEqual([
      [`${PATH}/ordering.edited/draft/reset`, { state: null, expectedVersion: 4 }, 'csrf-1'],
      [`${PATH}/ordering.draft/draft/discard`, { state: null, expectedVersion: 2 }, 'csrf-1'],
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('names the email that somebody else changed meanwhile', async () => {
    post = (path) =>
      path.includes('edited') ? refused(409, 'notifications.conflict') : ok({ version: 3 });
    const { onClose, onChanged } = open([EDITED, DRAFT]);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(await screen.findByText('1 of 2 emails were reset.')).toBeTruthy();
    expect(screen.getByText('Not reset: somebody else changed it meanwhile')).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stops at the first refusal of the permission', async () => {
    post = () => refused(403, 'identity.forbidden');
    const { onChanged } = open([EDITED, DRAFT]);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(await screen.findByText(/Your role does not include this/)).toBeTruthy();
    expect(posts()).toHaveLength(1);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('names every email that was left when the permission goes half way', async () => {
    post = (path) => (path.includes('edited') ? ok({}) : refused(403, 'identity.forbidden'));
    const { onChanged } = open([EDITED, DRAFT, { ...DRAFT, id: 'x', mail: 'ordering.other' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(await screen.findByText('1 of 3 emails were reset.')).toBeTruthy();
    expect(screen.getAllByText('Not reset: your role does not include this')).toHaveLength(2);
    expect(posts()).toHaveLength(2);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('tells two states of one email apart', () => {
    open([{ ...EDITED, state: 'late', sentWhen: 'when a parcel is late' }]);
    expect(screen.getByText('when a parcel is late')).toBeTruthy();
  });

  it('has nothing to confirm when no chosen email can go back', () => {
    open([PLAIN, LOCKED]);
    expect(screen.queryByRole('button', { name: 'Reset to default' })).toBeNull();
    expect(screen.getByText(/The chosen emails have their default text already/)).toBeTruthy();
  });
});

describe('the test', () => {
  const open = (rows: readonly EmailRow[] | (() => Promise<readonly EmailRow[] | null>)) => {
    const onClose = vi.fn();
    wrap(
      <TestEmailsDialog
        task={{ kind: 'test', rows }}
        csrfToken="csrf-1"
        address={OWN}
        zone="Australia/Brisbane"
        onClose={onClose}
      />,
    );
    return onClose;
  };

  it('shows where the tests go and never sends the address', async () => {
    post = () =>
      ok({
        mails: [
          { mail: PLAIN.mail, state: null, outcome: 'sent' },
          { mail: LOCKED.mail, state: null, outcome: 'sent' },
        ],
        retryAt: null,
      });
    const onClose = open([PLAIN, LOCKED, SOON]);
    expect(screen.getByText(OWN)).toBeTruthy();
    expect(screen.getByText('1 chosen email cannot be tested yet and is left out.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send 2 tests' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [[, path, body]] = posts() as [[string, string, unknown]];
    expect(path).toBe(`${PATH}/test`);
    expect(body).toEqual({
      mails: [
        { mail: PLAIN.mail, state: null },
        { mail: LOCKED.mail, state: null },
      ],
    });
  });

  it('says what became of each when one did not leave, and when more can go', async () => {
    post = () =>
      ok({
        mails: [
          { mail: PLAIN.mail, state: null, outcome: 'sent' },
          { mail: DRAFT.mail, state: null, outcome: 'limit' },
        ],
        retryAt: '2026-12-26T04:30:00.000Z',
      });
    const onClose = open([PLAIN, DRAFT]);
    fireEvent.click(screen.getByRole('button', { name: 'Send 2 tests' }));
    expect(await screen.findByText(/1 of 2 tests were sent\. You can send more on/)).toBeTruthy();
    expect(screen.getByText('Not sent: you have used the tests of this hour')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers no "0 tests" while the emails are read, or when none can be tested', async () => {
    open(() => new Promise(() => undefined));
    expect(await screen.findByText('Send a test')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    cleanup();
    open([SOON]);
    expect(screen.getByText('Send a test')).toBeTruthy();
    expect(screen.getByText('None of the chosen emails can be tested yet.')).toBeTruthy();
  });

  it('takes ten at most', () => {
    open(Array.from({ length: 11 }, (_, at) => row(`ordering.mail-${at}`)));
    expect(screen.getByText(/You chose 11 emails\. A test can hold at most 10/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('tells an admin without a confirmed address what to do', async () => {
    post = () => refused(409, 'notifications.mail-text-test-no-address');
    open([PLAIN]);
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(await screen.findByText(/Your own email address is not confirmed yet/)).toBeTruthy();
  });

  it('says so when the chosen emails cannot be read', async () => {
    open(() => Promise.resolve(null));
    expect(await screen.findByText(/The chosen emails could not be read/)).toBeTruthy();
  });
});

describe('readSelection', () => {
  const all = Array.from({ length: 150 }, (_, at) => row(`ordering.mail-${at}`));
  beforeEach(() => {
    call.mockImplementation((_: string, path: string) => {
      const at = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return Promise.resolve(
        ok(page(all.slice((at - 1) * 100, at * 100), { page: at, hasNext: at === 1 })),
      );
    });
  });

  it('finds a ticked row on any page', async () => {
    const found = await readSelection({ kind: 'ids', ids: ['ordering.mail-140'] }, () => '');
    expect(found?.map(({ id }) => id)).toEqual(['ordering.mail-140']);
  });

  it('reads in an order that does not move, and a row once', async () => {
    call.mockClear();
    call.mockImplementation((_: string, path: string) =>
      Promise.resolve(
        ok(page([PLAIN], { hasNext: new URLSearchParams(path.split('?')[1]).get('page') === '1' })),
      ),
    );
    const found = await readSelection(
      { kind: 'all', query: {} as never, total: 2 } as never,
      () => 'view=all&sort=changed&direction=desc',
    );
    expect(found).toEqual([PLAIN]);
    const asked = call.mock.calls.map(
      ([, path]) => new URLSearchParams(String(path).split('?')[1]),
    );
    expect(asked).toHaveLength(2);
    for (const query of asked) {
      expect([query.get('sort'), query.get('direction')]).toEqual(['recipient', 'asc']);
    }
  });

  it('is null when a page cannot be read, so that nothing is done to half of a selection', async () => {
    call.mockResolvedValueOnce(refused(503, 'x'));
    expect(await readSelection({ kind: 'ids', ids: ['ordering.mail-1'] }, () => '')).toBeNull();
  });
});
