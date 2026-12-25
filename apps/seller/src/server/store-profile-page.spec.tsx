import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The loader of the Store profile page and the page itself: who is sent where, and what each state
// shows. The session and the API read are doubles; redirect throws as Next's does.

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  serverGet: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

vi.mock('./session.ts', () => ({ requireSession: mocks.requireSession }));
vi.mock('./server-fetch.ts', () => ({ serverGet: mocks.serverGet }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('./settings-shell.tsx', () => ({
  SettingsShell: ({ children, title }: { children: React.ReactNode; title: string }) => (
    <main data-title={title}>{children}</main>
  ),
}));
vi.mock('../store-profile/store-profile.tsx', () => ({
  StoreProfile: ({ canEdit, requestChange }: { canEdit: boolean; requestChange: boolean }) => (
    <section data-can-edit={String(canEdit)} data-request-change={String(requestChange)} />
  ),
}));

import StoreProfilePage from '../../app/(shell)/settings/store-profile/page.tsx';
import { loadStoreProfilePage } from './store-profile-page.ts';

const VIEW = { version: 1 };
const session = (over: Record<string, unknown> = {}) => ({
  sellerAccessState: 'approved',
  permissionKeys: ['sellers.store-profile.view', 'sellers.store-profile.edit'],
  csrfToken: 'csrf',
  ...over,
});
const signedIn = (over: Record<string, unknown> = {}) =>
  mocks.requireSession.mockResolvedValue({ kind: 'ok', session: session(over) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.serverGet.mockResolvedValue({ kind: 'ok', body: VIEW });
});

describe('loadStoreProfilePage', () => {
  it('reads the profile for an approved seller who may view it', async () => {
    signedIn();

    const page = await loadStoreProfilePage();

    expect(page).toMatchObject({ kind: 'ok', view: VIEW });
    expect(mocks.serverGet).toHaveBeenCalledWith('sellers/store-profile');
  });

  it('also reads the Market claim terms for the live warning', async () => {
    signedIn();
    mocks.serverGet.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('claim-terms')
          ? { kind: 'ok', body: { terms: ['halal certified'] } }
          : { kind: 'ok', body: VIEW },
      ),
    );

    const page = await loadStoreProfilePage();

    expect(page).toMatchObject({ kind: 'ok', claimTerms: ['halal certified'] });
    expect(mocks.serverGet).toHaveBeenCalledWith('sellers/store-profile/claim-terms');
  });

  it.each(['unavailable', 'forbidden', 'not-found'])(
    'still shows the page, with no live claim warning, when the terms read answers %s',
    async (kind) => {
      signedIn();
      mocks.serverGet.mockImplementation((path: string) =>
        Promise.resolve(path.endsWith('claim-terms') ? { kind } : { kind: 'ok', body: VIEW }),
      );

      expect(await loadStoreProfilePage()).toMatchObject({ kind: 'ok', claimTerms: [] });
    },
  );

  describe('the Business activities card', () => {
    const ACTIVITY_KEYS = [
      'sellers.store-profile.view',
      'sellers.business-identity.edit',
      'catalog.own-product.edit',
    ];
    const REQUESTS = {
      assigned: { mainActivityId: null, extraActivityIds: [] },
      open: null,
      latest: [],
    };
    const CATALOGUE = { items: [], defaultLocale: 'en' };

    it('reads the requests and the activities for a member who may ask for a change', async () => {
      signedIn({ permissionKeys: ACTIVITY_KEYS });
      mocks.serverGet.mockImplementation((path: string) =>
        Promise.resolve(
          path === 'sellers/own-activity-requests'
            ? { kind: 'ok', body: REQUESTS }
            : path === 'catalog/own/business-activities'
              ? { kind: 'ok', body: CATALOGUE }
              : { kind: 'ok', body: VIEW },
        ),
      );

      expect(await loadStoreProfilePage()).toMatchObject({
        kind: 'ok',
        activities: { requests: REQUESTS, catalogue: CATALOGUE },
      });
    });

    it('is hidden, with no read, without the permission to ask', async () => {
      signedIn();

      expect(await loadStoreProfilePage()).toMatchObject({ kind: 'ok', activities: 'hidden' });
      expect(mocks.serverGet).not.toHaveBeenCalledWith('sellers/own-activity-requests');
    });

    it('is unavailable, while the rest of the page still shows, when a read fails', async () => {
      signedIn({ permissionKeys: ACTIVITY_KEYS });
      mocks.serverGet.mockImplementation((path: string) =>
        Promise.resolve(
          path === 'catalog/own/business-activities'
            ? { kind: 'unavailable' }
            : { kind: 'ok', body: VIEW },
        ),
      );

      expect(await loadStoreProfilePage()).toMatchObject({
        kind: 'ok',
        view: VIEW,
        activities: 'unavailable',
      });
    });
  });

  it('opens for a waiting seller when the API says so, and reads nothing else', async () => {
    signedIn({
      sellerAccessState: 'pending',
      permissionKeys: [
        'sellers.store-profile.view',
        'sellers.store-settings.edit',
        'sellers.business-identity.edit',
        'catalog.own-product.edit',
      ],
    });

    expect(await loadStoreProfilePage()).toMatchObject({
      kind: 'ok',
      view: VIEW,
      settings: null,
      allergens: null,
      activities: 'hidden',
      beforeApproval: true,
    });
    expect(mocks.serverGet.mock.calls).toEqual([['sellers/store-profile']]);

    mocks.serverGet.mockResolvedValue({ kind: 'forbidden' });
    await expect(loadStoreProfilePage()).rejects.toThrow(/^REDIRECT:\/account-setup/);
  });

  it('sends a rejected seller to the setup, before any read', async () => {
    signedIn({ sellerAccessState: 'rejected' });

    await expect(loadStoreProfilePage()).rejects.toThrow(/^REDIRECT:\/account-setup/);
    expect(mocks.serverGet).not.toHaveBeenCalled();
  });

  it('answers no-access, with no read, when the seller lacks the view permission', async () => {
    signedIn({ permissionKeys: ['sellers.store-settings.view'] });

    expect(await loadStoreProfilePage()).toMatchObject({ kind: 'no-access' });
    expect(mocks.serverGet).not.toHaveBeenCalled();
  });

  it('sends a signed-out answer of the read to /session-ended', async () => {
    signedIn();
    mocks.serverGet.mockResolvedValue({ kind: 'signed-out' });

    await expect(loadStoreProfilePage()).rejects.toThrow('REDIRECT:/session-ended');
  });

  it.each(['unavailable', 'forbidden', 'not-found'])(
    'is unavailable when the read answers %s',
    async (kind) => {
      signedIn();
      mocks.serverGet.mockResolvedValue({ kind });

      // The session is known, so the page keeps its settings shell around the error.
      expect(await loadStoreProfilePage()).toEqual({
        kind: 'unavailable',
        session: expect.objectContaining({ csrfToken: 'csrf' }) as unknown,
      });
    },
  );

  it('is unavailable when the session itself is', async () => {
    mocks.requireSession.mockResolvedValue({ kind: 'unavailable' });

    expect(await loadStoreProfilePage()).toEqual({ kind: 'unavailable' });
    expect(mocks.serverGet).not.toHaveBeenCalled();
  });
});

describe('the Store profile page', () => {
  const render = async (query: Record<string, string> = {}) =>
    renderToStaticMarkup(await StoreProfilePage({ searchParams: Promise.resolve(query) }));

  it('opens the activity request at once when asked by the link of a "no activity" message', async () => {
    signedIn();

    expect(await render({ request: 'business-activity' })).toContain('data-request-change="true"');
    expect(await render()).toContain('data-request-change="false"');
  });

  it('renders the editable profile for an owner', async () => {
    signedIn();

    const html = await render();

    expect(html).toContain('data-can-edit="true"');
    // The page heading is drawn by the settings template inside the profile, not by this page.
    expect(html).not.toContain('<h1');
    expect(html).toContain('data-title="store-profile.title"');
  });

  it('renders the profile read-only without the edit permission', async () => {
    signedIn({ permissionKeys: ['sellers.store-profile.view'] });

    expect(await render()).toContain('data-can-edit="false"');
  });

  it('renders the no-access message inside the shell', async () => {
    signedIn({ permissionKeys: [] });

    const html = await render();

    expect(html).not.toContain('catalog.no-access');
    expect(html).toContain('store-profile.no-access.title');
    expect(html).toContain('store-profile.no-access.body');
    expect(html).toContain('href="/"');
    expect(html).not.toContain('data-can-edit');
  });

  it('renders the unavailable state with Try again', async () => {
    mocks.requireSession.mockResolvedValue({ kind: 'unavailable' });

    const html = await render();

    expect(html).toContain('identity.error.unknown');
    expect(html).toContain('load.retry');
    expect(html).not.toContain('data-title');
  });

  it('keeps the settings shell and shows a titled critical banner when only the read fails', async () => {
    signedIn();
    mocks.serverGet.mockResolvedValue({ kind: 'unavailable' });

    const html = await render();

    expect(html).toContain('data-title="store-profile.title"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('<p class="font-semibold">store-profile.error.unavailable</p>');
    expect(html).toContain('settings.load-error.body');
    expect(html).toContain('load.retry');
  });
});
