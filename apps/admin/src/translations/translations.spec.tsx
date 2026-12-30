// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/content/translations',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { GuardedCallContext, STEP_UP_CANCELLED, type GuardedCall } from '../step-up/step-up.tsx';
import { ApproveDialog } from './approve-dialog.tsx';
import { ReviewedDialog } from './reviewed-dialog.tsx';
import { createRowStore } from './row-store.ts';
import { TranslationCell } from './translation-cell.tsx';
import { TranslationsView } from './translations-view.tsx';
import {
  isReadAlone,
  placeOf,
  TRANSLATION_APPROVE_PERMISSION,
  TRANSLATION_EDIT_PERMISSION,
  type TranslationLanguage,
  type TranslationRow,
} from './types.ts';

const call = vi.mocked(callApi);

const FA: TranslationLanguage = {
  code: 'fa',
  englishName: 'Persian',
  nativeName: 'فارسی',
  direction: 'rtl',
  state: 'draft',
  percent: 87,
  humanReview: 12,
};
const AR: TranslationLanguage = {
  code: 'ar',
  englishName: 'Arabic',
  nativeName: 'العربية',
  direction: 'rtl',
  state: 'published',
  percent: 10,
  humanReview: 12,
};

const row = (id: string, over: Partial<TranslationRow> = {}): TranslationRow => ({
  id,
  keys: [{ key: id, version: 0 }],
  kind: 'site',
  areas: [id.split('.')[0] ?? id],
  english: 'Pay {amount}',
  status: 'missing',
  text: null,
  sensitive: false,
  uses: 1,
  updatedAt: null,
  mine: false,
  approvableByYou: false,
  newClaim: false,
  aiDraft: null,
  needsHumanReview: false,
  ...over,
});

const ROWS: readonly TranslationRow[] = [
  row('checkout.payment.button', { english: 'Pay {amount}' }),
  row('home.browse', {
    english: 'Browse products',
    areas: ['checkout', 'home'],
    keys: [
      { key: 'checkout.browse', version: 0 },
      { key: 'home.browse', version: 0 },
    ],
    uses: 2,
  }),
  row('product.badge', {
    english: 'Certified halal',
    status: 'needs-approval',
    text: 'حلال تأییدشده',
    sensitive: true,
    approvableByYou: true,
    keys: [{ key: 'product.badge', version: 3 }],
  }),
];

function mount(
  keys: string[],
  languages: readonly [TranslationLanguage, ...TranslationLanguage[]] = [FA],
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <TranslationsView
        languages={languages}
        initialLanguage="fa"
        permissionKeys={keys}
        csrfToken="csrf-1"
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}

const saved = (key: string, version: number, text: string) => ({
  ok: true as const,
  status: 200,
  body: {
    row: {
      key,
      status: 'reviewed',
      text,
      version,
      mine: true,
      approvableByYou: false,
      newClaim: false,
      aiDraft: null,
      needsHumanReview: false,
      sensitive: false,
    },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockImplementation((method, path) => {
    const p = String(path);
    if (method === 'POST') return Promise.resolve(saved('x', 1, 'y'));
    if (p.includes('/counts')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: { counts: { 'to-translate': 171, 'needs-approval': 9, all: 300 } },
      } as never);
    }
    if (p.includes('/languages')) {
      return Promise.resolve({ ok: true, status: 200, body: { languages: [FA] } } as never);
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        language: 'fa',
        items: ROWS,
        total: 3,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        counts: {},
        areas: ['checkout', 'home', 'product'],
      },
    } as never);
  });
});
afterEach(cleanup);

const click = (element: HTMLElement) => fireEvent.click(element);
const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const press = (key: string, element = document.activeElement as HTMLElement) =>
  fireEvent.keyDown(element, { key });

describe('placeOf', () => {
  it('names the area and where the text sits', () => {
    expect(placeOf('checkout.payment-button.label')).toEqual({
      area: 'Checkout',
      where: 'Payment button label',
    });
    expect(placeOf('header')).toEqual({ area: 'Header', where: '' });
  });
});

describe('Translations list', () => {
  it('shows the rows of the language with uses and the status line', async () => {
    mount([TRANSLATION_EDIT_PERMISSION]);
    expect((await screen.findAllByText('Pay {amount}')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Many areas').length).toBeGreaterThan(0);
    expect(screen.getAllByText('To translate').length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(
        screen.getByText(/Draft · Site 87% done · 171 unique texts left everywhere/),
      ).toBeTruthy(),
    );
    const paths = call.mock.calls.map((args) => String(args[1]));
    expect(
      paths.some(
        (p) => p.startsWith('languages/admin/translation-list?') && p.includes('language=fa'),
      ),
    ).toBe(true);
  });

  it('filters by where the text is shown, in the list and in the tab counts', async () => {
    mount([TRANSLATION_EDIT_PERMISSION]);
    await screen.findAllByText('Pay {amount}');
    click(screen.getByRole('button', { name: 'Filter' }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'kind' } });
    const value = within(panel).getByLabelText('Value');
    expect(
      within(value)
        .getAllByRole('option')
        .map((option) => option.textContent)
        .slice(1),
    ).toEqual(['Site', 'Emails', 'Pages', 'Admin panel', 'Seller panel']);
    fireEvent.change(value, { target: { value: 'email' } });
    click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      const paths = call.mock.calls.map((args) => String(args[1]));
      expect(paths.some((p) => p.includes('translation-list?') && p.includes('kind=email'))).toBe(
        true,
      );
      expect(paths.some((p) => p.includes('/counts?') && p.includes('kind=email'))).toBe(true);
    });
  });

  it('keeps the translation field in the language direction', async () => {
    mount([TRANSLATION_EDIT_PERMISSION]);
    const cells = await screen.findAllByRole('button', { name: /Edit translation of “Pay/ });
    click(cells[0] as HTMLElement);
    const field = await screen.findByRole('textbox', { name: /Translation of “Pay/ });
    expect(field.getAttribute('dir')).toBe('rtl');
    expect(field.getAttribute('lang')).toBe('fa');
  });

  it('saves with Enter, once for every key of the row, and moves to the next text', async () => {
    mount([TRANSLATION_EDIT_PERMISSION]);
    const first = (await screen.findAllByRole('button', { name: /Edit translation of “Pay/ }))[0];
    click(first as HTMLElement);
    const field = await screen.findByRole('textbox', { name: /Translation of “Pay/ });
    type(field, 'پرداخت {amount}');
    press('Enter');
    await waitFor(() =>
      expect(
        call.mock.calls.filter((args) => args[0] === 'POST' && String(args[1]).endsWith('/save')),
      ).toHaveLength(1),
    );
    expect(call).toHaveBeenCalledWith(
      'POST',
      'languages/admin/translations/save',
      {
        language: 'fa',
        key: 'checkout.payment.button',
        text: 'پرداخت {amount}',
        expectedVersion: 0,
      },
      'csrf-1',
    );
    // The next text opens for editing.
    expect(await screen.findByRole('textbox', { name: /Translation of “Browse/ })).toBeTruthy();
    type(screen.getByRole('textbox', { name: /Translation of “Browse/ }), 'مرور');
    press('Enter');
    await waitFor(() =>
      expect(
        call.mock.calls.filter((args) => args[0] === 'POST' && String(args[1]).endsWith('/save')),
      ).toHaveLength(3),
    );
    const keys = call.mock.calls
      .filter((args) => args[0] === 'POST')
      .map((args) => (args[2] as { key: string }).key);
    expect(keys).toEqual(['checkout.payment.button', 'checkout.browse', 'home.browse']);
  });

  it('cancels with Escape and writes nothing', async () => {
    mount([TRANSLATION_EDIT_PERMISSION]);
    const first = (await screen.findAllByRole('button', { name: /Edit translation of “Pay/ }))[0];
    click(first as HTMLElement);
    const field = await screen.findByRole('textbox', { name: /Translation of “Pay/ });
    type(field, 'x');
    press('Escape');
    expect(screen.queryByRole('textbox', { name: /Translation of “Pay/ })).toBeNull();
    expect(call.mock.calls.some((args) => args[0] === 'POST')).toBe(false);
  });

  it('says what the checks found and keeps the field open', async () => {
    call.mockImplementation((method, path) => {
      if (method === 'POST') {
        return Promise.resolve({
          ok: false,
          failure: {
            status: 422,
            code: 'translations.rejected',
            details: { problems: [{ code: 'icu.placeholder-missing', detail: 'amount' }] },
          },
        });
      }
      const p = String(path);
      return Promise.resolve({
        ok: true,
        status: 200,
        body: p.includes('/counts')
          ? { counts: {} }
          : p.includes('/languages')
            ? { languages: [FA] }
            : {
                items: ROWS,
                total: 3,
                page: 1,
                pageSize: 25,
                paging: 'pages',
                hasNext: false,
                areas: [],
              },
      } as never);
    });
    mount([TRANSLATION_EDIT_PERMISSION]);
    const first = (await screen.findAllByRole('button', { name: /Edit translation of “Pay/ }))[0];
    click(first as HTMLElement);
    type(await screen.findByRole('textbox', { name: /Translation of “Pay/ }), 'پرداخت');
    press('Enter');
    expect(await screen.findByText(/Missing placeholder “amount”\./)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /Translation of “Pay/ })).toBeTruthy();
  });

  it('does not offer editing without the edit key', async () => {
    mount([]);
    await screen.findAllByText('Pay {amount}');
    expect(screen.queryByRole('button', { name: /Edit translation of/ })).toBeNull();
    expect(screen.getAllByText('Not translated').length).toBeGreaterThan(0);
  });

  it('offers the Needs approval view only to an approver', async () => {
    const { unmount } = mount([TRANSLATION_EDIT_PERMISSION]);
    await screen.findAllByText('Pay {amount}');
    expect(screen.queryByRole('button', { name: /Needs approval/ })).toBeNull();
    unmount();
    mount([TRANSLATION_EDIT_PERMISSION, TRANSLATION_APPROVE_PERMISSION]);
    expect((await screen.findAllByText(/Needs second approval/)).length).toBeGreaterThan(0);
  });

  it('counts the texts that need human review and marks one as reviewed at the version shown', async () => {
    const flagged = row('header.search', {
      english: 'Search',
      status: 'reviewed',
      text: 'جستجو',
      needsHumanReview: true,
      keys: [
        { key: 'header.search', version: 4 },
        { key: 'nav.search', version: 2 },
      ],
    });
    const usual = call.getMockImplementation();
    call.mockImplementation((method, path, ...rest) => {
      const p = String(path);
      if (method === 'POST') {
        return Promise.resolve({ ok: true, status: 200, body: { marked: 2, skipped: 0 } } as never);
      }
      if (/translation-list\?/.test(p)) {
        const body = { language: 'fa', items: [flagged], total: 1, page: 1, pageSize: 25 };
        return Promise.resolve({
          ok: true,
          status: 200,
          body: { ...body, paging: 'pages', hasNext: false, counts: {}, areas: [] },
        } as never);
      }
      return usual?.(method, path, ...rest) as never;
    });
    mount([TRANSLATION_EDIT_PERMISSION, TRANSLATION_APPROVE_PERMISSION]);
    expect(await screen.findByText(/12 need human review/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Needs human review/ })).toBeTruthy();
    click((await screen.findAllByRole('button', { name: /Actions for Search/ }))[0] as HTMLElement);
    click(await screen.findByRole('menuitem', { name: 'Mark as reviewed…' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('جستجو')).toBeTruthy();
    expect(within(dialog).getByText(/does not approve or publish/)).toBeTruthy();
    click(within(dialog).getByRole('button', { name: 'Mark as reviewed' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/translations/human-reviewed',
        {
          language: 'fa',
          keys: [
            { key: 'header.search', expectedVersion: 4 },
            { key: 'nav.search', expectedVersion: 2 },
          ],
        },
        'csrf-1',
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('drops the mark of a text that was approved on this page just before', async () => {
    let marked = false;
    const usual = call.getMockImplementation();
    call.mockImplementation((method, path, ...rest) => {
      const p = String(path);
      const text = { text: 'حلال', needsHumanReview: !marked };
      if (p.endsWith('/approve')) {
        const { body, ...answer } = saved('product.badge', 4, 'حلال');
        return Promise.resolve({ ...answer, body: { row: { ...body.row, ...text } } } as never);
      }
      if (p.endsWith('/human-reviewed')) {
        marked = true;
        return Promise.resolve({ ok: true, status: 200, body: { marked: 1, skipped: 0 } } as never);
      }
      if (/translation-list\?/.test(p)) {
        const item = { ...(ROWS[2] as TranslationRow), ...text };
        const body = { language: 'fa', items: [item], total: 1, page: 1, pageSize: 25 };
        return Promise.resolve({
          ok: true,
          status: 200,
          body: { ...body, paging: 'pages', hasNext: false, counts: {}, areas: [] },
        } as never);
      }
      return usual?.(method, path, ...rest) as never;
    });
    mount([TRANSLATION_EDIT_PERMISSION, TRANSLATION_APPROVE_PERMISSION]);
    const choose = async (action: string, confirm: string) => {
      const menus = await screen.findAllByRole('button', { name: /Actions for Certified halal/ });
      click(menus[0] as HTMLElement);
      click(await screen.findByRole('menuitem', { name: action }));
      click(within(screen.getByRole('dialog')).getByRole('button', { name: confirm }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    const badges = () => screen.queryAllByText('Needs human review').length;
    await choose('Approve…', 'Approve 1 text');
    const before = badges();
    await choose('Mark as reviewed…', 'Mark as reviewed');
    await waitFor(() => expect(badges()).toBeLessThan(before));
  });

  it('says how many texts it marked when a later part fails, and reads the list again', async () => {
    call.mockReset();
    call
      .mockResolvedValueOnce({ ok: true, status: 200, body: { marked: 100, skipped: 0 } })
      .mockResolvedValueOnce({ ok: false, failure: { status: 403, code: 'access.denied' } });
    const closed = vi.fn();
    const finished = vi.fn();
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ReviewedDialog
          rows={Array.from({ length: 101 }, (_, n) => row(`a.k${n}`, { needsHumanReview: true }))}
          language={FA}
          csrfToken="csrf-1"
          onClose={closed}
          onFinished={finished}
        />
      </NextIntlClientProvider>,
    );
    click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    expect(await screen.findByText('100 texts marked as reviewed')).toBeTruthy();
    click(screen.getByRole('button', { name: 'Cancel' }));
    expect(finished).toHaveBeenCalledOnce();
    expect(closed).not.toHaveBeenCalled();
  });

  it('opens the language menu with the languages own names', async () => {
    mount([TRANSLATION_EDIT_PERMISSION], [FA, AR]);
    await screen.findAllByText('Pay {amount}');
    const trigger = screen.getByRole('button', { name: /Language/ });
    expect(within(trigger).getByText('فارسی')).toBeTruthy();
    fireEvent.click(trigger);
    expect(await screen.findByText('العربية (Arabic)')).toBeTruthy();
  });
});

describe('Approve dialog', () => {
  it('approves each chosen row and counts the ones the API refuses', async () => {
    call.mockReset();
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          row: {
            key: 'product.badge',
            status: 'reviewed',
            text: 'حلال',
            version: 4,
            mine: false,
            approvableByYou: false,
            newClaim: false,
            sensitive: true,
          },
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'translations.own-text' },
      });
    const store = createRowStore();
    const finished = vi.fn();
    const rows = [
      ROWS[2] as TranslationRow,
      row('product.other', { english: 'Halal', status: 'needs-approval', text: 'حلال' }),
    ];
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ApproveDialog
          rows={rows}
          leftOut={0}
          language="fa"
          languageName="Persian"
          store={store}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onFinished={finished}
        />
      </NextIntlClientProvider>,
    );
    click(screen.getByRole('button', { name: 'Approve 2 texts' }));
    await waitFor(() =>
      expect(finished).toHaveBeenCalledWith({ approved: 1, refused: 1, waiting: 0 }),
    );
    expect(call).toHaveBeenNthCalledWith(
      1,
      'POST',
      'languages/admin/translations/approve',
      { language: 'fa', key: 'product.badge', expectedVersion: 3 },
      'csrf-1',
    );
    expect(store.get('product.badge')?.status).toBe('reviewed');
    expect(await screen.findByText(/1 text could not be approved/)).toBeTruthy();
  });

  const dialog = (rows: readonly TranslationRow[], leftOut = 0) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ApproveDialog
          rows={rows}
          leftOut={leftOut}
          language="fa"
          languageName="Persian"
          store={createRowStore()}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onFinished={vi.fn()}
        />
      </NextIntlClientProvider>,
    );

  it('never says that buyers see a text of a panel, and warns of a new claim word', () => {
    dialog([
      row('admin-panel.payouts.approve.title', {
        kind: 'admin',
        english: 'Pay the seller',
        text: 'پرداخت حلال',
        status: 'needs-approval',
        newClaim: true,
      }),
    ]);
    expect(screen.getByText(/This panel text needs a second person/)).toBeTruthy();
    expect(screen.queryByText(/buyers see/)).toBeNull();
    expect(screen.getByText(/holds a claim word that the English does not have/)).toBeTruthy();
  });

  it('saves the same words on Enter when the English changed, and not when the person only leaves', async () => {
    call.mockResolvedValue(saved('header.cart', 2, 'سبد خرید'));
    const changed = row('header.cart', {
      status: 'changed',
      text: 'سبد خرید',
      keys: [{ key: 'header.cart', version: 1 }],
    });
    const cell = () =>
      render(
        <NextIntlClientProvider locale="en-AU" messages={messages}>
          <TranslationCell
            row={changed}
            language="fa"
            direction="rtl"
            store={createRowStore()}
            csrfToken="csrf-1"
            canEdit
          />
        </NextIntlClientProvider>,
      );
    cell();
    fireEvent.click(screen.getByText('سبد خرید'));
    fireEvent.blur(screen.getByRole('textbox'));
    expect(call).not.toHaveBeenCalled();
    cleanup();
    cell();
    fireEvent.click(screen.getByText('سبد خرید'));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    await waitFor(() =>
      expect(call.mock.calls[0]?.[2]).toMatchObject({ key: 'header.cart', text: 'سبد خرید' }),
    );
  });

  describe('of an email', () => {
    const email = row('notifications.order-shipped.sign-in', {
      kind: 'email',
      status: 'needs-approval',
      sensitive: true,
      text: 'وارد شوید',
      keys: [
        { key: 'notifications.order-ready.button-note', version: 2 },
        { key: 'notifications.order-shipped.button-note', version: 5 },
      ],
    });
    const open = (guarded: GuardedCall) => {
      const store = createRowStore();
      const finished = vi.fn();
      render(
        <NextIntlClientProvider locale="en-AU" messages={messages}>
          <GuardedCallContext value={guarded}>
            <ApproveDialog
              rows={[email]}
              leftOut={0}
              language="fa"
              languageName="Persian"
              store={store}
              csrfToken="csrf-1"
              onClose={() => undefined}
              onFinished={finished}
            />
          </GuardedCallContext>
        </NextIntlClientProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Approve 1 text' }));
      return { store, finished };
    };

    it('approves every key of the row in one guarded call', async () => {
      const rows = email.keys.map(({ key, version }) => saved(key, version + 1, 'x').body.row);
      const guarded = vi.fn().mockResolvedValue({ ok: true, status: 200, body: { rows } });
      const { store, finished } = open(guarded);
      await waitFor(() =>
        expect(finished).toHaveBeenCalledWith({ approved: 1, refused: 0, waiting: 0 }),
      );
      expect(guarded.mock.calls).toEqual([
        [
          'POST',
          'languages/admin/translations/approve',
          {
            language: 'fa',
            keys: [
              { key: 'notifications.order-ready.button-note', expectedVersion: 2 },
              { key: 'notifications.order-shipped.button-note', expectedVersion: 5 },
            ],
          },
          'csrf-1',
        ],
      ]);
      expect(store.get(email.id)?.keys.map(({ version }) => version)).toEqual([3, 6]);
    });

    it('stays open, with nothing counted, when the two-step code is cancelled', async () => {
      const cancelled = { ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } };
      const { store, finished } = open(vi.fn().mockResolvedValue(cancelled));
      await waitFor(() =>
        expect(
          screen.getByRole<HTMLButtonElement>('button', { name: 'Approve 1 text' }).disabled,
        ).toBe(false),
      );
      expect(finished).not.toHaveBeenCalled();
      expect(store.get(email.id)).toBeUndefined();
    });

    it('is left out of a bulk approval while it is protected', () => {
      expect(isReadAlone(email)).toBe(true);
      expect(isReadAlone({ ...email, sensitive: false })).toBe(false);
      expect(isReadAlone({ ...email, kind: 'site' })).toBe(false);
    });
  });

  it('shows an AI draft with its doubts before it is approved, and says when a second person is needed', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        row: {
          key: 'cookies.body',
          status: 'needs-approval',
          text: 'سبد شما را به یاد داریم',
          version: 2,
          mine: true,
          approvableByYou: false,
          newClaim: false,
          aiDraft: null,
          sensitive: true,
        },
      },
    } as never);
    const finished = vi.fn();
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ApproveDialog
          rows={[
            row('cookies.body', {
              english: 'We remember your cart',
              status: 'draft',
              text: 'سبد شما را به یاد داریم',
              approvableByYou: true,
              aiDraft: { doubts: ['meaning'], note: '<b>Cart</b> is a list here' },
              keys: [{ key: 'cookies.body', version: 1 }],
            }),
          ]}
          leftOut={0}
          language="fa"
          languageName="Persian"
          store={createRowStore()}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onFinished={finished}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(/AI draft that no person has approved/)).toBeTruthy();
    expect(screen.getByText('سبد شما را به یاد داریم')).toBeTruthy();
    expect(screen.getByText('The meaning may differ from the English.')).toBeTruthy();
    // The note is a model's: its markup stays text.
    expect(screen.getByText('<b>Cart</b> is a list here')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve 1 text' }));
    await waitFor(() =>
      expect(finished).toHaveBeenCalledWith({ approved: 0, refused: 0, waiting: 1 }),
    );
  });

  it('says how many chosen texts a bulk approval left out', () => {
    dialog([], 2);
    expect(screen.getByText(/2 texts that have to be read one by one were left out/)).toBeTruthy();
    expect(screen.queryByText(/None of the chosen texts waits/)).toBeNull();
  });
});

describe('the texts of the panels in the list', () => {
  it('names the area behind the prefix, and splits a name in capitals', () => {
    expect(placeOf('admin-panel.serviceAreas.list.title')).toEqual({
      area: 'Service areas',
      where: 'List title',
    });
    expect(placeOf('seller-panel.catalog.offer')).toEqual({ area: 'Catalog', where: 'Offer' });
    // The site has an area of its own called seller.
    expect(placeOf('seller.badge')).toEqual({ area: 'Seller', where: 'Badge' });
    expect(placeOf('checkout.payment-button')).toEqual({
      area: 'Checkout',
      where: 'Payment button',
    });
  });

  it('says which panel a text is on, and leaves a new claim word out of a bulk approval', async () => {
    const waiting = { status: 'needs-approval', approvableByYou: true, text: 'متن' } as const;
    const rows = [
      row('admin-panel.tax.save', { kind: 'admin', english: 'Save rate', ...waiting }),
      row('seller-panel.payout.title', {
        kind: 'seller',
        english: 'Your bank account',
        newClaim: true,
        ...waiting,
      }),
    ];
    call.mockReset();
    call.mockImplementation((_method, path) => {
      const p = String(path);
      return Promise.resolve({
        ok: true,
        status: 200,
        body: p.includes('/counts')
          ? { counts: {} }
          : p.includes('/languages')
            ? { languages: [FA] }
            : {
                items: rows,
                total: 2,
                page: 1,
                pageSize: 25,
                paging: 'pages',
                hasNext: false,
                areas: [],
              },
      } as never);
    });
    mount([TRANSLATION_EDIT_PERMISSION, TRANSLATION_APPROVE_PERMISSION]);
    expect((await screen.findAllByText('Admin panel')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Seller panel').length).toBeGreaterThan(0);
    expect(screen.getAllByText('New claim word: the English has none').length).toBeGreaterThan(0);
    click(
      screen.getAllByRole('checkbox', { name: 'Select all texts on this page' })[0] as HTMLElement,
    );
    click(await screen.findByRole('button', { name: /Bulk action/ }));
    click(await screen.findByRole('menuitem', { name: 'Approve…' }));
    const opened = await screen.findByRole('dialog', { name: 'Approve 1 text?' });
    expect(within(opened).getByText('Save rate')).toBeTruthy();
    expect(within(opened).queryByText('Your bank account')).toBeNull();
    expect(
      within(opened).getByText(/1 text that has to be read by itself was left out/),
    ).toBeTruthy();
  });
});

describe('the Translator file menu', () => {
  it('leads to the download and the upload of the open language, for an editor only', async () => {
    const others = call.getMockImplementation();
    call.mockImplementation((method, path, ...rest) =>
      path === 'languages/admin/translations/file-parts'
        ? Promise.resolve({ ok: true, status: 200, body: { maxRows: 5000, parts: [] } } as never)
        : (others?.(method, path, ...rest) as never),
    );
    mount([TRANSLATION_EDIT_PERMISSION]);
    click(await screen.findByRole('button', { name: 'Translator file' }));
    expect(screen.getByRole('menuitem', { name: 'Upload translator file…' })).toBeTruthy();
    click(screen.getByRole('menuitem', { name: 'Download translator file…' }));
    expect(
      await screen.findByRole('dialog', { name: 'Download the Persian translator file' }),
    ).toBeTruthy();
    cleanup();
    mount([TRANSLATION_APPROVE_PERMISSION]);
    await screen.findByText(/87% done/);
    expect(screen.queryByRole('button', { name: 'Translator file' })).toBeNull();
  });
});
