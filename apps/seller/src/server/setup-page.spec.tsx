// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

// The setup pages right after the email is confirmed: the worker creates the seller's file a moment
// later, so the first read answers 404 `file.not-found`. That is a wait, never an error.

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  serverGet: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

vi.mock('./session.ts', () => ({ requireSession: mocks.requireSession }));
vi.mock('./server-fetch.ts', () => ({ serverGet: mocks.serverGet }));
vi.mock('./support-email.ts', () => ({
  supportEmail: () => Promise.resolve('support@example.com'),
}));
vi.mock('./config.ts', () => ({ panelConfig: () => ({ storefrontAddress: null }) }));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn(() => new Promise(() => undefined)) }));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: 'sellers') =>
    Promise.resolve(
      createTranslator({ locale: 'en', messages, ...(namespace ? { namespace } : {}) }),
    ),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('./seller-shell.tsx', () => ({
  SellerShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('./setup-frame.tsx', () => ({
  SetupFrame: ({ steps, children }: { steps?: { current: string }; children: ReactNode }) => (
    <main data-steps={steps?.current ?? 'none'}>{children}</main>
  ),
}));
// An async server component inside the page: the test renderer draws only what is resolved, so the
// page shows its client part here and the component itself is called in a test of its own.
vi.mock('./preparing-page.tsx', async (original) => ({
  ...(await original<typeof PreparingModule>()),
  PreparingPage: () => <PreparingAccount supportEmail="" />,
}));

// Async too; setup-frame.spec.tsx shows the real one.
vi.mock('./setup-unavailable.tsx', () => ({
  SetupUnavailable: () => <p>{messages.sellers.page.unavailable}</p>,
}));

import StorePage from '../../app/(shell)/account-setup/store/page.tsx';
import ContinuePage from '../../app/(shell)/account-setup/continue/page.tsx';
import DetailsPage from '../../app/(shell)/account-setup/business-details/page.tsx';
import HubPage from '../../app/(shell)/account-setup/page.tsx';
import ReviewPage from '../../app/(shell)/account-setup/review/page.tsx';
import type * as PreparingModule from './preparing-page.tsx';
import { loadSetupPage } from './setup-page.ts';
import { SetupStepPage } from './setup-step-page.tsx';
import { PreparingAccount } from '../setup/preparing-account.tsx';
import type { SellerSession } from './session.ts';

type Answer = { readonly kind: string; readonly body?: unknown; readonly code?: string };
const ERROR = "We couldn't load this page. Try again in a moment.";
const PREPARING = "We're getting your account ready";

/** What the API answers per path; anything not named is an empty, good answer. */
function answers(byPath: Readonly<Record<string, Answer>>) {
  const known: Readonly<Record<string, Answer>> = {
    'sellers/my-file/form-descriptors': {
      kind: 'ok',
      body: { identifier: { labelKey: 'sellers.business-identifier.abn' } },
    },
    ...byPath,
  };
  mocks.serverGet.mockImplementation((path: string) =>
    Promise.resolve(known[path] ?? { kind: 'ok', body: { items: [] } }),
  );
}
const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSession.mockResolvedValue({
    kind: 'ok',
    session: { sellerAccessState: 'pending', permissionKeys: [], csrfToken: 'csrf' },
  });
});
afterEach(cleanup);

/** A file with step 1 done, as the store page needs it. */
const file = (phone: string | null) => ({
  kind: 'ok',
  body: {
    status: 'details-incomplete',
    version: 3,
    general: { storeName: null, businessName: 'Al Noor', phone, contactEmail: null },
    missing: ['storeName', 'activity', 'address', 'timezone', 'slug'],
    slug: null,
  },
});

const NO_FILE = {
  'sellers/my-file': { kind: 'not-found', code: 'file.not-found' },
  'sellers/my-file/activities': { kind: 'not-found', code: 'file.not-found' },
} as const;

const NO_FIX = { searchParams: Promise.resolve({}) };

describe('a setup page before the seller file exists', () => {
  it('shows that the account is being prepared on the first page, not an error', async () => {
    answers(NO_FILE);

    show(await HubPage());

    expect(screen.getByText(PREPARING)).toBeTruthy();
    expect(screen.queryByText(ERROR)).toBeNull();
  });

  it('shows the same on the review page', async () => {
    answers(NO_FILE);

    show(await ReviewPage());

    expect(screen.getByText(PREPARING)).toBeTruthy();
    expect(screen.queryByText(ERROR)).toBeNull();
  });

  it('shows the same on a step page, without the step', async () => {
    answers(NO_FILE);

    show(await SetupStepPage({ step: 'business', children: () => <p>the form</p> }));

    expect(screen.getByText(PREPARING)).toBeTruthy();
    expect(screen.queryByText('the form')).toBeNull();
    // The real step pages all use this frame.
    expect(((await DetailsPage(NO_FIX)) as { type: unknown }).type).toBe(SetupStepPage);
  });

  it('opens What you sell with nothing chosen when only its own read came too early', async () => {
    answers({
      'sellers/my-file': file('+61730000000'),
      'sellers/my-file/activities': { kind: 'not-found', code: 'file.not-found' },
      'catalog/own/business-activities': {
        kind: 'ok',
        body: { items: [{ id: 'a1', names: { en: 'Grocery' } }], defaultLocale: 'en' },
      },
    });

    const page = (await StorePage(NO_FIX)) as { props: Parameters<typeof SetupStepPage>[0] };
    show(await SetupStepPage(page.props));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(PREPARING)).toBeNull();
    expect(screen.getByText(messages.sellers.activity.main.label)).toBeTruthy();
  });
});

describe('What you sell', () => {
  it('keeps a 404 that is not about the file an error', async () => {
    answers({
      'sellers/my-file': file('+61730000000'),
      'sellers/my-file/activities': { kind: 'not-found' },
    });

    const page = (await StorePage(NO_FIX)) as { props: Parameters<typeof SetupStepPage>[0] };
    show(await SetupStepPage(page.props));

    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('the steps beside a page', () => {
  const steps = async (page: Promise<ReactNode>) => {
    show(await page);
    return screen.getByRole('main').dataset['steps'];
  };

  it('are there while the application is filled in and sent, not once it waits', async () => {
    const open = file('+61730000000');
    answers({ 'sellers/my-file': open });
    expect(await steps(SetupStepPage({ step: 'address', children: () => null }))).toBe('address');
    cleanup();
    const review = {
      'sellers/my-file/form-descriptors': {
        kind: 'ok',
        body: { identifier: { labelKey: 'x' }, address: { fields: [] } },
      },
      'sellers/my-file/activities': { kind: 'ok', body: { requested: null } },
    };
    const body = { ...open.body, address: null, registeredAddress: null, timezone: null };
    answers({ ...review, 'sellers/my-file': { kind: 'ok', body: { ...body, identifier: null } } });
    expect(await steps(ReviewPage())).toBe('review');
    cleanup();
    answers({
      ...review,
      'sellers/my-file': {
        kind: 'ok',
        body: { ...body, identifier: null, status: 'awaiting-review' },
      },
    });
    expect(await steps(ReviewPage())).toBe('none');
  });
});

describe('where a step opens', () => {
  it('sends the store step back to step 1 while there is no phone', async () => {
    answers({ 'sellers/my-file': file(null) });

    const page = (await StorePage(NO_FIX)) as { props: Parameters<typeof SetupStepPage>[0] };

    await expect(SetupStepPage(page.props)).rejects.toThrow(
      'REDIRECT:/account-setup/business-details',
    );
  });

  it('continues at the first unfinished step', async () => {
    answers({ 'sellers/my-file': file('+61730000000') });

    await expect(ContinuePage()).rejects.toThrow('REDIRECT:/account-setup/store');
  });

  it('waits on the continue page while the file is being created', async () => {
    answers(NO_FILE);

    show(await ContinuePage());

    expect(screen.getByText(PREPARING)).toBeTruthy();
  });
});

describe('the reason of a rejection', () => {
  const REASON = 'The licence is <b>out of date</b>.\nSend a new one.';
  const rejected = (reason: string | null, status = 'changes-needed') => {
    mocks.requireSession.mockResolvedValue({
      kind: 'ok',
      session: { sellerAccessState: 'rejected', permissionKeys: [], csrfToken: 'csrf' },
    });
    answers({
      'sellers/my-file': {
        kind: 'ok',
        body: { status, missing: [], latestWithdrawal: null, submission: null, general: {} },
      },
      'identity/seller/status': { kind: 'ok', body: { state: 'rejected', reason } },
    });
  };

  it('is on the first page as the reviewer wrote it, as plain text', async () => {
    rejected(REASON);

    show(await HubPage());

    expect(screen.getByText(messages.sellers.account.rejection.title)).toBeTruthy();
    const text = screen.getByText(/out of date/);
    expect(text.textContent).toBe(REASON);
    expect(text.querySelector('b')).toBeNull();
  });

  it('is not there for a member the API sends none, nor once the application waits again', async () => {
    rejected(null);
    show(await HubPage());
    expect(screen.queryByText(messages.sellers.account.rejection.title)).toBeNull();
    cleanup();

    rejected(REASON, 'awaiting-review');
    show(await HubPage());
    expect(screen.queryByText(/out of date/)).toBeNull();
  });

  it('costs only itself when it cannot be read, and is asked for only after a rejection', async () => {
    rejected(REASON);
    const answer = mocks.serverGet.getMockImplementation()!;
    mocks.serverGet.mockImplementation((path: string) =>
      path === 'identity/seller/status'
        ? Promise.resolve({ kind: 'unavailable' })
        : (answer(path) as unknown),
    );
    show(await HubPage());
    expect(screen.getByText(messages.sellers.account.title)).toBeTruthy();
    expect(screen.queryByText(ERROR)).toBeNull();
    cleanup();

    mocks.serverGet.mockClear();
    mocks.requireSession.mockResolvedValue({
      kind: 'ok',
      session: { sellerAccessState: 'pending', permissionKeys: [], csrfToken: 'csrf' },
    });
    await HubPage();
    expect(mocks.serverGet).not.toHaveBeenCalledWith('identity/seller/status');
  });
});

describe('PreparingPage', () => {
  it('has the page of the steps around the wait, with no way to a page that waits too, and the support address for a slow one', async () => {
    const { PreparingPage } = await vi.importActual<typeof PreparingModule>('./preparing-page.tsx');

    const page = await PreparingPage({ session: { csrfToken: 'csrf' } as SellerSession });

    expect(page).toMatchObject({
      props: { back: false, children: { props: { supportEmail: 'support@example.com' } } },
    });
    show(page);
    expect(screen.getByRole('main').textContent).toContain(PREPARING);
  });
});

describe('loadSetupPage', () => {
  it.each(['unavailable', 'forbidden'])('keeps a real failure an error (%s)', async (kind) => {
    answers({ 'sellers/my-file': { kind } });

    expect((await loadSetupPage()).kind).toBe('unavailable');
    show(await HubPage());
    expect(screen.getByText(ERROR)).toBeTruthy();
    expect(screen.queryByText(PREPARING)).toBeNull();
  });

  it('does not wait on a 404 that is not about the file', async () => {
    answers({ 'sellers/my-file': { kind: 'not-found' } });

    expect((await loadSetupPage()).kind).toBe('unavailable');
  });

  it('never makes an approved seller wait: they go to Home', async () => {
    mocks.requireSession.mockResolvedValue({
      kind: 'ok',
      session: { sellerAccessState: 'approved', permissionKeys: [], csrfToken: 'csrf' },
    });
    answers(NO_FILE);

    await expect(loadSetupPage()).rejects.toThrow('REDIRECT:/');
  });

  it('does not call a missing Market format a wait', async () => {
    answers({ 'sellers/my-file/form-descriptors': { kind: 'not-found' } });

    expect((await loadSetupPage()).kind).toBe('unavailable');
  });

  it('sends a rejected session away before anything else', async () => {
    answers({
      'sellers/my-file': { kind: 'not-found', code: 'file.not-found' },
      'sellers/my-file/form-descriptors': { kind: 'signed-out' },
    });

    await expect(loadSetupPage()).rejects.toThrow('REDIRECT:/session-ended');
  });
});
