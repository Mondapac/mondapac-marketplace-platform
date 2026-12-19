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
import type { LanguageGate, MarketLanguage, MarketLanguages } from './types.ts';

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
const gateOf = (over: Partial<LanguageGate> = {}): LanguageGate => ({
  language: 'fa',
  state: 'draft',
  version: 3,
  ready: false,
  checksLeft: 4,
  checks: [
    { id: 'site-text', done: false, progress: { done: 1512, total: 1728 } },
    { id: 'buyer-emails', done: true, progress: { done: 139, total: 139 } },
    { id: 'fixed-lists', done: false, progress: { done: 32, total: 50 } },
    { id: 'claim-words', done: true, progress: null },
    { id: 'legal-pages', done: false, progress: { done: 1, total: 3 } },
    { id: 'native-review', done: false, progress: null },
  ],
  fixedLists: [{ list: 'categories', total: 50, translated: 32 }],
  legalPages: [
    {
      page: 'terms',
      status: 'signed',
      signOff: {
        id: '01990000-0000-7000-8000-000000000001',
        lawyerName: 'Sara Ahmadi',
        signedOn: '2026-12-01',
        createdAt: '2026-12-02T01:00:00Z',
        fileSize: 2048,
      },
    },
    { page: 'privacy', status: 'not-signed', signOff: null },
    { page: 'cookies', status: 'english-missing', signOff: null },
  ],
  nativeReview: null,
  ...over,
});
const readyGate = gateOf({
  ready: true,
  checksLeft: 0,
  checks: gateOf().checks.map((check) => ({ ...check, done: true })),
});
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
    // The time as every history in the panels shows it: no "UTC", kept on one line, how long ago
    // on hover.
    const time = document.querySelector('time[datetime="2026-12-06T01:00:00Z"]');
    // The reader's own clock: the day depends on where the test runs.
    expect(time?.textContent).toMatch(/^\d{1,2} Dec 2026, /);
    expect(time?.textContent).not.toContain('UTC');
    expect(time?.className).toContain('whitespace-nowrap');
    expect(time?.getAttribute('title')).toBeTruthy();
  });
});

describe('LanguagePanel', () => {
  it('says the checks could not be read, with Publish unavailable and the reason beside it', () => {
    render(wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage />));
    expect(screen.getByText(/could not be loaded/)).toBeTruthy();
    const publish = screen.getByRole('button', { name: 'Publish' });
    expect(publish.getAttribute('aria-disabled')).toBe('true');
    expect(publish.getAttribute('aria-describedby')).toBe('language-checks-left');
  });

  it('reads the checks again on Try again', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: gateOf() });
    render(wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage />));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('GET', 'languages/admin/languages/fa/gate'),
    );
    expect(await screen.findByText('4 checks left.')).toBeTruthy();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('lists the six checks with their progress, and keeps Publish off until all are done', () => {
    render(
      wrap(
        <LanguagePanel
          initial={persian}
          initialGate={gateOf()}
          history={[]}
          csrfToken="csrf"
          canManage
          canSignNative
        />,
      ),
    );
    expect(screen.getByText('4 checks left.')).toBeTruthy();
    expect(screen.getByText('1,512 of 1,728 · 216 left')).toBeTruthy();
    expect(screen.getByText('64%')).toBeTruthy();
    expect(screen.getAllByText('Not done')).toHaveLength(4);
    expect(screen.getAllByText('Done')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Open in Translations' }).getAttribute('href')).toBe(
      '/content/translations?language=fa',
    );
    // Only the page that has English and no valid sign-off offers one.
    expect(screen.getAllByRole('button', { name: 'Add sign-off' })).toHaveLength(1);
    expect(screen.getByText('No English yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign off' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Publish' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('publishes a ready language with the version it saw, after the summary', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { language: null } });
    render(
      wrap(
        <LanguagePanel
          initial={persian}
          initialGate={readyGate}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/two-step code/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/languages/fa/publish',
        { expectedVersion: 3 },
        'csrf',
      ),
    );
  });

  it('shows why the server refused a publish, in the dialog', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'languages.gate-not-ready' },
    });
    render(
      wrap(
        <LanguagePanel
          initial={persian}
          initialGate={readyGate}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText(/Some checks are not done yet/)).toBeTruthy();
  });

  it('keeps Publish off for the admin who signed the native review', () => {
    render(
      wrap(
        <LanguagePanel
          initial={persian}
          initialGate={{
            ...readyGate,
            nativeReview: { signedAt: '2026-12-05T01:00:00Z', byYou: true },
          }}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    expect(screen.getByRole('button', { name: 'Publish' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(screen.getAllByText(/someone else must publish/i).length).toBeGreaterThan(0);
  });

  it('turns a published language off with a reason, saying how many buyers see English', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { language: 'fa', buyers: 312 } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { language: null } });
    render(
      wrap(
        <LanguagePanel
          initial={{ ...persian, state: 'published', everPublished: true }}
          initialGate={{ ...readyGate, state: 'published' }}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Turn off' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('312 buyers will see English.')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', 'languages/admin/languages/fa/turn-off-impact');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: ' Wrong prices in translated text ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/languages/fa/turn-off',
        { expectedVersion: 3, reason: 'Wrong prices in translated text' },
        'csrf',
      ),
    );
  });

  it('adds a lawyer sign-off with the PDF as base64, then reads the gate again', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 201,
      body: {
        id: '01990000-0000-7000-8000-000000000002',
        lawyerName: 'Sara Ahmadi',
        signedOn: '2026-12-01',
        createdAt: '2026-12-06T01:00:00Z',
        fileSize: 9,
      },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: readyGate });
    render(
      wrap(
        <LanguagePanel
          initial={persian}
          initialGate={gateOf()}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add sign-off' }));
    const dialog = screen.getByRole('dialog');
    // Nothing filled: the dialog says what is missing and sends nothing.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add sign-off' }));
    expect(await within(dialog).findByText('Choose the approval file.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Lawyer's name"), {
      target: { value: ' Sara Ahmadi ' },
    });
    fireEvent.change(within(dialog).getByLabelText('Date on the approval'), {
      target: { value: '2026-12-01' },
    });
    const pdf = new File(['%PDF-1.7\n'], 'approval.pdf', { type: 'application/pdf' });
    fireEvent.change(dialog.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [pdf] },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add sign-off' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/languages/fa/legal-sign-offs',
        {
          page: 'privacy',
          lawyerName: 'Sara Ahmadi',
          signedOn: '2026-12-01',
          file: btoa('%PDF-1.7\n'),
        },
        'csrf',
      ),
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('GET', 'languages/admin/languages/fa/gate'),
    );
    await waitFor(() => expect(screen.getByText('Every check is done.')).toBeTruthy());
  });

  it('signs the native review once and reads the gate again', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { signedAt: '2026-12-06T01:00:00Z' },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: gateOf({ nativeReview: { signedAt: '2026-12-06T01:00:00Z', byYou: true } }),
    });
    render(
      wrap(
        <LanguagePanel
          initial={persian}
          initialGate={gateOf()}
          history={[]}
          csrfToken="csrf"
          canManage
          canSignNative
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign off' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign off' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/languages/fa/native-review',
        {},
        'csrf',
      ),
    );
    expect(await screen.findByText(/You signed on/)).toBeTruthy();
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
