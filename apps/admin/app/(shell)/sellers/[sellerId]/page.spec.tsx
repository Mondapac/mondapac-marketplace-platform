// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import type { AdminSession } from '../../../../src/server/session.ts';
import type * as AiAccessModule from '../../../../src/sellers/ai-access-card.tsx';
import type * as BlogAccessModule from '../../../../src/sellers/blog-access-card.tsx';
import SellerReviewPage from './page.tsx';

const mocks = vi.hoisted(() => ({ get: vi.fn(), session: vi.fn() }));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/sellers/review-view.tsx', () => ({
  ReviewView: ({ header }: { header?: ReactNode }) => <div>{header}</div>,
  BackToSellers: ({ label }: { label: string }) => <a href="/sellers">{label}</a>,
}));
vi.mock('../../../../src/sellers/register-now-card.tsx', () => ({
  RegisterNowCard: ({ check }: { check: { state: string } }) => (
    <section data-state={check.state}>register now card</section>
  ),
}));
vi.mock('../../../../src/sellers/progress-view.tsx', () => ({
  ProgressView: ({ progress }: { progress: { status: string } }) => (
    <section data-status={progress.status}>progress view</section>
  ),
}));
// The header is a client part (menu, dialogs): here it only shows what the page hands it.
vi.mock('../../../../src/sellers/seller-header.tsx', () => ({
  SellerHeader: (props: {
    storeName: string;
    accessLabel: string;
    storeUrl: string | null;
    canResetOwner: boolean;
    canSuspend: boolean;
    canAllowReapply: boolean;
    canSeeOrders: boolean;
    canRecalculate: boolean;
  }) => (
    <header
      data-access-label={props.accessLabel}
      data-store-url={String(props.storeUrl)}
      data-can-reset={String(props.canResetOwner)}
      data-can-suspend={String(props.canSuspend)}
      data-can-allow-reapply={String(props.canAllowReapply)}
      data-can-orders={String(props.canSeeOrders)}
      data-can-recalculate={String(props.canRecalculate)}
    >
      {props.storeName}
    </header>
  ),
}));
vi.mock('../../../../src/sellers/store-hours-card.tsx', () => ({
  StoreHoursCard: ({ hours }: { hours: { zone: string } | null }) => (
    <section data-zone={hours === null ? 'unreadable' : hours.zone}>store hours card</section>
  ),
}));
vi.mock('../../../../src/sellers/category-proposals-card.tsx', () => ({
  CategoryProposalsCard: ({ canSeeQueue }: { canSeeQueue: boolean }) => (
    <section data-can-see-queue={String(canSeeQueue)}>category proposals card</section>
  ),
}));
// The Overview tab is its own tested part: here it only shows what the page hands it.
vi.mock('../../../../src/sellers/overview/overview-load.ts', () => ({
  loadOverview: (_sellerId: string, keys: readonly string[]) =>
    Promise.resolve({ readWith: keys.length }),
}));
vi.mock('../../../../src/sellers/overview/overview-tab.tsx', () => ({
  OverviewTab: (props: { access: string; storeUrl: string | null; progress: unknown }) => (
    <section
      data-access={props.access}
      data-store-url={String(props.storeUrl)}
      data-progress={props.progress === null ? 'none' : 'read'}
    >
      overview tab
    </section>
  ),
}));
vi.mock('../../../../src/sellers/ai-access-card.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof AiAccessModule>()),
  AiAccessCard: ({
    initial,
    canView,
  }: {
    initial: { enabled: boolean } | null;
    canView: boolean;
  }) => (
    <section
      data-can-view={String(canView)}
      data-initial={initial === null ? 'none' : String(initial.enabled)}
    >
      ai access card
    </section>
  ),
}));
vi.mock('../../../../src/sellers/blog-access-card.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof BlogAccessModule>()),
  BlogAccessCard: ({
    initial,
    canView,
    canEdit,
  }: {
    initial: { enabled: boolean } | null;
    canView: boolean;
    canEdit: boolean;
  }) => (
    <section
      data-can-view={String(canView)}
      data-can-edit={String(canEdit)}
      data-initial={initial === null ? 'none' : String(initial.enabled)}
    >
      blog access card
    </section>
  ),
}));
vi.mock('../../../../src/commission/rate-card.tsx', () => ({ CommissionRateCard: () => <div /> }));
// The save bar's form is a client part: here it only passes its cards through.
vi.mock('../../../../src/sellers/seller-edit-form.tsx', () => ({
  SellerEditForm: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('../../../../src/commission/ledger-card.tsx', () => ({
  LedgerCard: ({
    paging,
    marketId,
    currency,
  }: {
    paging: string;
    marketId: string;
    currency: string;
  }) => (
    <section data-paging={paging} data-market={marketId} data-currency={currency}>
      ledger card
    </section>
  ),
}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: 'admin.localhost:3002' })),
}));
vi.mock('../../../../src/server/config.ts', () => ({
  panelConfig: () => ({ storefrontOrigin: 'https://shop.example.test' }),
}));
vi.mock('../../../../src/server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../../../../src/payouts/terms-card.tsx', () => ({
  PayoutTermsCard: ({ currency, canEdit }: { currency: string | null; canEdit: boolean }) => (
    <section data-currency={String(currency)} data-can-edit={String(canEdit)}>
      payout terms card
    </section>
  ),
}));
vi.mock('../../../../src/payouts/holds-card.tsx', () => ({
  PayoutHoldsCard: ({
    canPlace,
    paging,
    marketId,
  }: {
    canPlace: boolean;
    paging: string;
    marketId: string;
  }) => (
    <section data-can-place={String(canPlace)} data-paging={paging} data-market={marketId}>
      payout holds card
    </section>
  ),
}));
vi.mock('../../../../src/sellers/owner-tab.tsx', () => ({
  OwnerTab: (props: { read: unknown; canInvite: boolean; canResetOwner: boolean }) => (
    <div
      data-read={props.read === null ? 'none' : 'read'}
      data-invite={String(props.canInvite)}
      data-reset={String(props.canResetOwner)}
    >
      owner tab
    </div>
  ),
}));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>,
}));

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
/** What every read answers: the review read needs a store name and an access state. */
const READ = {
  access: 'approved',
  slug: 'cedar-lane',
  current: { content: { storeName: 'Cedar Lane Halal Meats' } },
};
const session = (permissionKeys: string[]): AdminSession => ({
  accountId: 'a',
  roleId: 'r',
  permissionKeys,
  secondFactorActive: true,
  lastSignInAt: null,
  timezone: null,
  marketTimezone: 'UTC',
  locale: null,
  email: 'ada@example.test',
  displayName: 'Ada',
  csrfToken: 'c',
});
const show = async (tab?: string) =>
  render(
    await SellerReviewPage({
      params: Promise.resolve({ sellerId: SELLER }),
      searchParams: Promise.resolve(tab === undefined ? {} : { tab }),
    }),
  );

describe('admin seller page: the header', () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ kind: 'ok', body: READ });
  });
  afterEach(cleanup);

  it('hands the header what the role may do, and the store address', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view', 'sellers.seller.view']),
    });
    await show();
    const header = screen.getByRole('banner');
    expect(header.textContent).toBe('Cedar Lane Halal Meats');
    expect(header.getAttribute('data-can-reset')).toBe('false');
    expect(header.getAttribute('data-can-suspend')).toBe('false');
    expect(header.getAttribute('data-can-orders')).toBe('false');
    expect(header.getAttribute('data-store-url')).toBe('https://shop.example.test/s/cedar-lane');
    cleanup();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([
        'sellers.business-details.view',
        'identity.seller-account.reset-second-factor',
        'identity.seller-access.suspend',
        'ordering.order.view',
      ]),
    });
    await show();
    const full = screen.getByRole('banner');
    expect(full.getAttribute('data-can-reset')).toBe('true');
    expect(full.getAttribute('data-can-suspend')).toBe('true');
    expect(full.getAttribute('data-can-orders')).toBe('true');
    // Without the list key the slug cannot be read: no store button.
    expect(full.getAttribute('data-store-url')).toBe('null');
  });

  it('says that changes were requested while the seller is to act, though access is pending', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view']),
    });
    for (const status of ['changes-requested', 'pending']) {
      mocks.get.mockResolvedValue({
        kind: 'ok',
        body: { ...READ, access: 'pending', current: { ...READ.current, status } },
      });
      await show('overview');
    }
    const labels = screen.getAllByRole('banner').map((h) => h.getAttribute('data-access-label'));
    expect(new Set(labels).size).toBe(2);
    expect(labels[0]).toMatch(/changes-requested|Changes requested/);
  });
});

describe('admin seller page: May propose categories', () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ kind: 'ok', body: READ });
  });
  afterEach(cleanup);

  it('groups the Selling cards by when a change applies', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view', 'sellers.seller-settings.edit']),
    });
    await show('selling');
    expect(screen.getByRole('heading', { name: 'Takes effect now' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Saved with Save' })).toBeTruthy();
  });

  it('shows the switch only to a holder of the seller settings key, and the shelves link by the decide key', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view']),
    });
    await show('selling');
    expect(screen.queryByText('category proposals card')).toBeNull();
    cleanup();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view', 'sellers.seller-settings.edit']),
    });
    await show('selling');
    expect(screen.getByText('category proposals card').getAttribute('data-can-see-queue')).toBe(
      'false',
    );
    cleanup();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([
        'sellers.business-details.view',
        'sellers.seller-settings.edit',
        'catalog.category-proposal.decide',
      ]),
    });
    await show('selling');
    expect(screen.getByText('category proposals card').getAttribute('data-can-see-queue')).toBe(
      'true',
    );
  });
});

describe('admin seller page: the store’s opening hours', () => {
  const HOURS = {
    enabled: false,
    zone: 'Australia/Perth',
    week: null,
    marketWeek: [{ startDay: 1, startMinute: 540, lengthMinutes: 480 }],
    specialDays: [],
    status: 'open',
    openNow: true,
    changesAt: null,
    shortStatus: null,
    closedDays: null,
    pauses: { count: 0, minutes: 0, openMinutes: 0, reasons: [], more: false },
  };
  const path = /\/store-hours$/;
  const answer = (read: unknown) =>
    mocks.get.mockImplementation((asked: string) =>
      Promise.resolve(path.test(asked) ? read : { kind: 'ok', body: READ }),
    );
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view', 'sellers.seller.view']),
    });
  });
  afterEach(cleanup);

  it('shows them on Selling & delivery only', async () => {
    answer({ kind: 'ok', body: HOURS });
    await show('selling');
    expect(screen.getByText('store hours card').getAttribute('data-zone')).toBe('Australia/Perth');
    cleanup();
    mocks.get.mockClear();
    await show();
    expect(screen.queryByText('store hours card')).toBeNull();
    expect(mocks.get.mock.calls.some(([asked]) => path.test(String(asked)))).toBe(false);
  });

  it('says so when they cannot be read, and shows nothing for a seller without a store yet', async () => {
    for (const read of [{ kind: 'unavailable' }, { kind: 'ok', body: { zone: 1 } }]) {
      answer(read);
      await show('selling');
      expect(screen.getByText('store hours card').getAttribute('data-zone')).toBe('unreadable');
      cleanup();
    }
    answer({ kind: 'not-found' });
    await show('selling');
    expect(screen.queryByText('store hours card')).toBeNull();
  });

  it('does not ask for them without the key', async () => {
    answer({ kind: 'ok', body: HOURS });
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view']),
    });
    await show('selling');
    expect(screen.queryByText('store hours card')).toBeNull();
    expect(mocks.get.mock.calls.some(([asked]) => path.test(String(asked)))).toBe(false);
  });
});

describe('admin seller page: AI writing help card', () => {
  const REVIEW = 'sellers.business-details.view';
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        kind: 'ok',
        body:
          path.endsWith('/ai-access') || path.endsWith('/blog-access')
            ? { enabled: true, changedAt: null }
            : READ,
      }),
    );
  });
  afterEach(cleanup);

  it('shows the card only to an actor who may edit seller settings', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW]) });
    await show('plan');
    expect(screen.queryByText('ai access card')).toBeNull();
  });

  it('hands the card the setting it read, with the seller view key', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([REVIEW, 'sellers.seller-settings.edit', 'sellers.seller.view']),
    });
    await show('plan');
    expect(screen.getByText('ai access card').getAttribute('data-initial')).toBe('true');
    expect(screen.getByText('ai access card').getAttribute('data-can-view')).toBe('true');
    expect(mocks.get).toHaveBeenCalledWith(`sellers/admin/${SELLER}/ai-access`);
  });

  it('reads nothing without the view key and the card then shows no switch', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([REVIEW, 'sellers.seller-settings.edit']),
    });
    await show('plan');
    expect(screen.getByText('ai access card').getAttribute('data-initial')).toBe('none');
    expect(screen.getByText('ai access card').getAttribute('data-can-view')).toBe('false');
    expect(mocks.get).not.toHaveBeenCalledWith(`sellers/admin/${SELLER}/ai-access`);
  });
});

describe('admin seller page: blog switch card', () => {
  const REVIEW = 'sellers.business-details.view';
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        kind: 'ok',
        body: path.endsWith('/blog-access') ? { enabled: true, changedAt: null } : READ,
      }),
    );
  });
  afterEach(cleanup);

  it('shows the card read-only to a role that can view sellers but not switch the blog', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([REVIEW, 'sellers.seller.view']),
    });
    await show('plan');
    const card = screen.getByText('blog access card');
    expect(card.getAttribute('data-can-edit')).toBe('false');
    expect(card.getAttribute('data-initial')).toBe('true');
    expect(mocks.get).toHaveBeenCalledWith(`sellers/admin/${SELLER}/blog-access`);
  });

  it('lets the holder of the blog key switch it', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([REVIEW, 'sellers.seller.view', 'sellers.blog-access.edit']),
    });
    await show('plan');
    expect(screen.getByText('blog access card').getAttribute('data-can-edit')).toBe('true');
  });

  it('shows no card to a role with neither key, and reads nothing', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW]) });
    await show('plan');
    expect(screen.queryByText('blog access card')).toBeNull();
    expect(mocks.get).not.toHaveBeenCalledWith(`sellers/admin/${SELLER}/blog-access`);
  });
});

describe('admin seller page: payout terms and holds', () => {
  const REVIEW = 'sellers.business-details.view';
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        kind: 'ok',
        body: path.endsWith('settings/admin/list-paging')
          ? { listPaging: 'pages' }
          : path.endsWith('/ledger?limit=1')
            ? { currency: 'AUD', entries: [], totals: {}, nextCursor: null }
            : READ,
      }),
    );
  });
  afterEach(cleanup);

  it('reads nothing and shows no card without the keys', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW]) });
    await show('money');
    expect(screen.queryByText('payout terms card')).toBeNull();
    expect(screen.queryByText('payout holds card')).toBeNull();
    const paths = mocks.get.mock.calls.map((call) => String(call[0]));
    expect(paths.some((path) => path.includes('payout-terms'))).toBe(false);
    expect(paths.some((path) => path.includes('payout-holds'))).toBe(false);
  });

  it('shows the terms to a holder of the view key, with the ledger currency, and whether they may edit', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([
        REVIEW,
        'commission-payouts.settlement.view',
        'commission-payouts.payout-terms.view',
      ]),
    });
    const { container } = await show('money');
    expect(screen.getByText('payout terms card')).toBeTruthy();
    expect(container.querySelector('[data-currency]')?.getAttribute('data-currency')).toBe('AUD');
    expect(container.querySelector('[data-can-edit]')?.getAttribute('data-can-edit')).toBe('false');
  });

  it('shows the holds with the place key told apart from the view key, and does not read them', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([REVIEW, 'commission-payouts.settlement.view']),
    });
    const { container } = await show('money');
    expect(container.querySelector('[data-can-place]')?.getAttribute('data-can-place')).toBe(
      'false',
    );
    cleanup();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([
        REVIEW,
        'commission-payouts.settlement.view',
        'commission-payouts.payout-hold.place',
      ]),
    });
    const placing = await show('money');
    expect(screen.getByText('payout holds card')).toBeTruthy();
    expect(
      placing.container.querySelector('[data-can-place]')?.getAttribute('data-can-place'),
    ).toBe('true');
    // The card reads its own rows: the page asks for none of them.
    const paths = mocks.get.mock.calls.map((call) => String(call[0]));
    expect(paths.some((path) => path.includes('payout-holds'))).toBe(false);
  });

  it("hands both lists the Market's List paging setting, and Previous and next when it cannot be read", async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([REVIEW, 'commission-payouts.settlement.view']),
    });
    const pages = await show('money');
    expect(
      pages.container.querySelector('[data-paging="pages"][data-market="AU"][data-currency="AUD"]'),
    ).toBeTruthy();
    expect(pages.container.querySelectorAll('[data-paging="pages"]')).toHaveLength(2);
    cleanup();
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('settings/admin/list-paging')
          ? { kind: 'forbidden' }
          : {
              kind: 'ok',
              body: path.endsWith('/ledger?limit=1')
                ? { currency: 'AUD', entries: [], totals: {}, nextCursor: null }
                : READ,
            },
      ),
    );
    const fallback = await show('money');
    expect(fallback.container.querySelectorAll('[data-paging="prev-next"]')).toHaveLength(2);
  });

  it('reads no paging setting for a role that sees neither list', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW]) });
    await show('money');
    const paths = mocks.get.mock.calls.map((call) => String(call[0]));
    expect(paths.some((path) => path.includes('list-paging'))).toBe(false);
  });
});

describe('admin seller page: a seller that has submitted nothing', () => {
  const REVIEW = 'sellers.business-details.view';
  const LIST = 'sellers.seller.view';
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('/review')
          ? { kind: 'conflict', code: 'review.no-revision' }
          : { kind: 'ok', body: { status: 'ready-to-submit' } },
      ),
    );
  });
  afterEach(cleanup);

  it('shows where the seller stands instead of a dead end', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW, LIST]) });
    await show();
    expect(screen.getByText('progress view').getAttribute('data-status')).toBe('ready-to-submit');
    expect(mocks.get).toHaveBeenCalledWith(`sellers/admin/${SELLER}/progress`);
    expect(screen.queryByText('Nothing submitted yet')).toBeNull();
  });

  const CHECK = 'sellers.seller-file.review';
  const withRegister = (over: object) =>
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('/review')
          ? { kind: 'conflict', code: 'review.no-revision' }
          : path.endsWith('/register-check')
            ? {
                kind: 'ok',
                body: { lookup: 'configured', identifierSaved: true, state: 'negative', ...over },
              }
            : { kind: 'ok', body: { status: 'ready-to-submit' } },
      ),
    );

  it('shows the register card, so a wrong "not found" can be asked again before a submission', async () => {
    withRegister({});
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW, LIST, CHECK]) });
    await show();
    expect(screen.getByText('register now card').getAttribute('data-state')).toBe('negative');
  });

  it('shows no register card without a lookup, without a saved number or without the key', async () => {
    for (const over of [{ lookup: 'none' }, { identifierSaved: false }]) {
      withRegister(over);
      mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW, LIST, CHECK]) });
      await show();
      expect(screen.queryByText('register now card')).toBeNull();
      cleanup();
    }
    withRegister({});
    mocks.get.mockClear();
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW, LIST]) });
    await show();
    expect(screen.queryByText('register now card')).toBeNull();
    expect(mocks.get).not.toHaveBeenCalledWith(`sellers/admin/${SELLER}/register-check`);
  });

  it('keeps the empty state without the list key, and reads nothing more', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW]) });
    await show();
    expect(screen.getByText('Nothing submitted yet')).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalledWith(`sellers/admin/${SELLER}/progress`);
  });

  it('keeps the empty state when the progress cannot be read', async () => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('/review')
          ? { kind: 'conflict', code: 'review.no-revision' }
          : { kind: 'unavailable' },
      ),
    );
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([REVIEW, LIST]) });
    await show();
    expect(screen.getByText('Nothing submitted yet')).toBeTruthy();
    expect(screen.queryByText('progress view')).toBeNull();
  });
});

describe('admin seller page: tabs', () => {
  const keys = ['sellers.business-details.view', 'sellers.seller.view'];
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ kind: 'ok', body: READ });
  });
  afterEach(cleanup);

  const names = () => screen.getAllByRole('link').map((link) => link.textContent);

  it('offers only the tabs the role has something to see on, as links to ?tab=', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(keys) });
    await show();
    expect(names()).toEqual([
      'Overview',
      'Business details',
      'Selling & delivery',
      'Plan & features',
    ]);
    expect(screen.getByRole('link', { name: 'Plan & features' }).getAttribute('href')).toBe(
      `/sellers/${SELLER}?tab=plan`,
    );
  });

  it('opens Overview for a missing or unknown tab, and marks the open tab', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(keys) });
    await show('nonsense');
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('opens Overview when the tab asked for is one the role may not see', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view']),
    });
    await show('money');
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('hands the Overview the access state, the masked progress read and the store address', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view', 'sellers.seller.view']),
    });
    await show();
    const overview = screen.getByText('overview tab');
    expect(overview.getAttribute('data-access')).toBe('approved');
    expect(overview.getAttribute('data-progress')).toBe('read');
    expect(overview.getAttribute('data-store-url')).toBe('https://shop.example.test/s/cedar-lane');
    expect(mocks.get).toHaveBeenCalledWith(`sellers/admin/${SELLER}/progress`);
  });

  it.each([
    [false, true, 'true'],
    [true, true, 'false'],
    [null, true, 'false'],
    [false, false, 'false'],
  ])(
    'offers one more application: may apply again %s, may decide %s: %s',
    async (mayApplyAgain, decides, offered) => {
      mocks.get.mockResolvedValue({
        kind: 'ok',
        body: { ...READ, access: 'rejected', mayApplyAgain },
      });
      mocks.session.mockResolvedValue({
        kind: 'ok',
        session: session([...keys, ...(decides ? ['identity.seller-access.approve'] : [])]),
      });
      await show();
      expect(document.querySelector('header')?.getAttribute('data-can-allow-reapply')).toBe(
        offered,
      );
    },
  );

  it('reads no progress for a role without the list key, and the Overview then has none', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['sellers.business-details.view']),
    });
    await show();
    expect(screen.getByText('overview tab').getAttribute('data-progress')).toBe('none');
    expect(mocks.get).not.toHaveBeenCalledWith(`sellers/admin/${SELLER}/progress`);
  });

  it('opens Business details for a seller whose application waits for a decision', async () => {
    mocks.get.mockResolvedValue({ kind: 'ok', body: { ...READ, access: 'pending' } });
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(keys) });
    await show();
    expect(
      screen.getByRole('link', { name: 'Business details' }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('reads the data of the open tab only', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([...keys, 'commission-payouts.settlement.view']),
    });
    await show('plan');
    const paths = mocks.get.mock.calls.map((call) => String(call[0]));
    expect(paths.some((path) => path.includes('commission-payouts'))).toBe(false);
  });

  it('offers Owner & security to a holder of the seller access key, and reads the owner masked', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([...keys, 'identity.seller-access.view']),
    });
    await show('owner');
    expect(
      screen.getByRole('link', { name: 'Owner & security' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(mocks.get).toHaveBeenCalledWith(`identity/admin/sellers/${SELLER}/owner`);
    expect(screen.getByText('owner tab').getAttribute('data-invite')).toBe('false');
  });

  it('reads the owner address in clear only on an explicit reveal of the owner tab', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([...keys, 'identity.seller-access.view']),
    });
    render(
      await SellerReviewPage({
        params: Promise.resolve({ sellerId: SELLER }),
        searchParams: Promise.resolve({ tab: 'owner', reveal: '1' }),
      }),
    );
    expect(mocks.get).toHaveBeenCalledWith(`identity/admin/sellers/${SELLER}/owner?reveal=true`);
    // The business details stay masked: a reveal is for the tab it was asked on.
    expect(mocks.get).toHaveBeenCalledWith(`sellers/admin/${SELLER}/review`);
  });

  it('hides Owner & security without the seller access key', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(keys) });
    await show('owner');
    expect(names()).not.toContain('Owner & security');
    const paths = mocks.get.mock.calls.map((call) => String(call[0]));
    expect(paths.some((path) => path.includes('/owner'))).toBe(false);
  });
});
