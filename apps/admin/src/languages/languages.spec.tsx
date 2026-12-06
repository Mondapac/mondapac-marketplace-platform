// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

import { callApi } from '../api/client.ts';
import { languageProblemOf } from './errors.ts';
import { LanguagePanel } from './language-panel.tsx';
import { LanguagesPanel } from './languages-panel.tsx';
import type { MarketLanguage, MarketLanguages } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const english: MarketLanguage = {
  code: 'en',
  nativeName: 'English',
  englishName: 'English',
  direction: 'ltr',
  state: 'published',
  isDefault: true,
  version: 0,
  everPublished: true,
  addedAt: null,
  updatedAt: null,
};
const persian: MarketLanguage = {
  code: 'fa',
  nativeName: 'فارسی',
  englishName: 'Persian',
  direction: 'rtl',
  state: 'draft',
  isDefault: false,
  version: 3,
  everPublished: false,
  addedAt: '2026-12-06T01:00:00Z',
  updatedAt: '2026-12-06T01:00:00Z',
};
const arabic = {
  code: 'ar',
  nativeName: 'العربية',
  englishName: 'Arabic',
  direction: 'rtl',
} as const;
const data = (languages: readonly MarketLanguage[] = [english]): MarketLanguages => ({
  defaultLanguage: 'en',
  languages,
  addable: [
    arabic,
    ...(languages.some((l) => l.code === 'fa')
      ? []
      : [{ ...arabic, code: 'fa', nativeName: 'فارسی', englishName: 'Persian' }]),
  ],
});

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  call.mockReset();
  push.mockReset();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('LanguagesPanel', () => {
  it('says only English is published when nothing is added, and offers Add language', () => {
    render(wrap(<LanguagesPanel initial={data()} csrfToken="csrf" canManage />));
    expect(
      screen.getByText('Only English is published. Add a language to start translating.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add language' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /English/ }).getAttribute('href')).toBe(
      '/settings/languages/en',
    );
  });

  it('shows one Coverage column, with dashes while the coverage is unknown', () => {
    const coverage = {
      languages: [{ language: 'fa', total: 1797, counts: { reviewed: 359 }, percent: 20 }],
    };
    const { unmount } = render(
      wrap(
        <LanguagesPanel
          initial={data([english, persian])}
          initialCoverage={coverage}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    expect(screen.getAllByRole('columnheader', { name: 'Coverage' })).toHaveLength(1);
    expect(screen.getByText('20% of 1,797 texts reviewed')).toBeTruthy();
    unmount();
    render(wrap(<LanguagesPanel initial={data([english, persian])} csrfToken="csrf" canManage />));
    expect(screen.getAllByLabelText('Not available yet').length).toBeGreaterThan(0);
  });

  it('hides Add language from a viewer', () => {
    render(
      wrap(
        <LanguagesPanel initial={data([english, persian])} csrfToken="csrf" canManage={false} />,
      ),
    );
    expect(screen.queryByRole('button', { name: 'Add language' })).toBeNull();
    expect(screen.getByText('Draft')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Persian' }).getAttribute('href')).toBe(
      '/settings/languages/fa',
    );
  });

  it('adds a language as a Draft and shows it in the table', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { language: persian } });
    render(wrap(<LanguagesPanel initial={data()} csrfToken="csrf" canManage />));
    fireEvent.click(screen.getByRole('button', { name: 'Add language' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('combobox', { name: /Language/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Persian/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add language' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/languages',
        { language: 'fa' },
        'csrf',
      ),
    );
    expect(await screen.findByRole('link', { name: 'Persian' })).toBeTruthy();
  });

  it('shows the refusal in the dialog and reads the list again', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'languages.conflict' } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: data([english, persian]) });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { languages: [] } });
    render(wrap(<LanguagesPanel initial={data()} csrfToken="csrf" canManage />));
    fireEvent.click(screen.getByRole('button', { name: 'Add language' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('combobox', { name: /Language/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Persian/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add language' }));
    expect(
      await screen.findByText('Someone changed this language. Reload to see the latest.'),
    ).toBeTruthy();
    await waitFor(() => expect(call).toHaveBeenCalledWith('GET', 'languages/admin/languages'));
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith('GET', 'languages/admin/translations/coverage'),
    );
  });

  it('merges the history of the added languages, newest first', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        entries: [
          {
            id: 'h1',
            language: 'fa',
            version: 3,
            fromState: null,
            toState: 'draft',
            reason: null,
            changedAt: '2026-12-06T01:00:00Z',
          },
        ],
      },
    });
    render(wrap(<LanguagesPanel initial={data([english, persian])} csrfToken="csrf" canManage />));
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(await screen.findByText('Persian: Added as Draft')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', 'languages/admin/languages/fa/history');
  });
});

describe('LanguagePanel', () => {
  it('shows the six checks as not done, with Publish unavailable and the reason beside it', () => {
    render(wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage />));
    expect(screen.getByText('6 checks left.')).toBeTruthy();
    expect(screen.getAllByText('Not done')).toHaveLength(6);
    const publish = screen.getByRole('button', { name: 'Publish' });
    expect(publish.getAttribute('aria-disabled')).toBe('true');
    expect(publish.getAttribute('aria-describedby')).toBe('language-checks-left');
    expect(screen.getByText('Persian · فارسی')).toBeTruthy();
  });

  it('opens the buyer site in a new tab with a one-time preview address', async () => {
    const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        url: 'https://storefront.test/language-preview?token=mlp1_x',
        expiresAt: '2026-12-06T09:00:00Z',
      },
    });
    render(
      wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage={false} />),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview on site' }));
    // Opened inside the click (no pop-up blocker), with no opener.
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    await waitFor(() =>
      expect(tab.location.replace).toHaveBeenCalledWith(
        'https://storefront.test/language-preview?token=mlp1_x',
      ),
    );
    expect(call).toHaveBeenCalledWith(
      'POST',
      'languages/admin/preview',
      { language: 'fa' },
      'csrf',
    );
    expect(screen.queryByText(/mlp1_x/)).toBeNull();
    open.mockRestore();
  });

  it('closes the tab and says why when the preview cannot start', async () => {
    const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 503, code: 'languages.preview-unavailable' },
    });
    render(wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage />));
    fireEvent.click(screen.getByRole('button', { name: 'Preview on site' }));
    expect(
      await screen.findByText("Preview is not set up for this Market's site yet."),
    ).toBeTruthy();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.replace).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('offers no preview of the default language or a turned-off one', () => {
    const { unmount } = render(
      wrap(<LanguagePanel initial={english} history={[]} csrfToken="csrf" canManage />),
    );
    expect(screen.queryByRole('button', { name: 'Preview on site' })).toBeNull();
    unmount();
    render(
      wrap(
        <LanguagePanel
          initial={{ ...persian, state: 'turned-off', everPublished: true }}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    expect(screen.queryByRole('button', { name: 'Preview on site' })).toBeNull();
  });

  it('shows English as the fixed default, with no checks and no actions', () => {
    render(wrap(<LanguagePanel initial={english} history={[]} csrfToken="csrf" canManage />));
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByText(/checks left/)).toBeNull();
    expect(screen.getByText(/always published/)).toBeTruthy();
  });

  it('removes a never-published Draft with the version it saw and goes back to the list', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { language: null } });
    render(wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage />));
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove draft' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove draft' }),
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/languages/fa/remove',
        { expectedVersion: 3 },
        'csrf',
      ),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/languages'));
  });

  it('offers no remove to a viewer or for a language that was published once', () => {
    const { unmount } = render(
      wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage={false} />),
    );
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    unmount();
    render(
      wrap(
        <LanguagePanel
          initial={{ ...persian, state: 'turned-off', everPublished: true }}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.getByText('Turned off')).toBeTruthy();
  });
});

describe('languageProblemOf', () => {
  it('names the API codes and falls back by status', () => {
    expect(languageProblemOf({ status: 409, code: 'languages.state-invalid' })).toBe('state');
    expect(languageProblemOf({ status: 403, code: 'x' })).toBe('denied');
    expect(languageProblemOf({ status: 0, code: 'network' })).toBe('unavailable');
    expect(languageProblemOf({ status: 500, code: 'x' })).toBe('unknown');
  });
});
