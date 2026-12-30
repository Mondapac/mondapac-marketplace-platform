// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

import { callApi } from '../api/client.ts';
import { PanelZoneProvider } from '../shared/panel-zone.tsx';
import { languageProblemOf } from './errors.ts';
import { LanguagePanel } from './language-panel.tsx';
import { LanguagesPanel } from './languages-panel.tsx';
import {
  LANGUAGE_SURFACES,
  type FixedTextFlags,
  type LanguageGate,
  type LanguageSurface,
  type LanguageSurfaces,
  type MarketLanguage,
  type MarketLanguages,
  type SurfaceState,
} from './types.ts';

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
    { id: 'site-text', done: false, required: true, progress: { done: 1512, total: 1728 } },
    { id: 'buyer-emails', done: true, required: true, progress: { done: 139, total: 139 } },
    { id: 'fixed-lists', done: false, required: true, progress: { done: 32, total: 50 } },
    { id: 'claim-words', done: true, required: true, progress: null },
    { id: 'legal-pages', done: false, required: true, progress: { done: 3, total: 4 } },
    { id: 'native-review', done: false, required: false, progress: null },
  ],
  fixedLists: [{ list: 'categories', total: 50, translated: 32 }],
  legalPages: [
    { page: 'terms', status: 'signed', versionNo: 3, publishedAt: '2026-11-20T01:00:00Z' },
    {
      page: 'privacy',
      status: 'english-changed',
      versionNo: 3,
      publishedAt: '2026-11-20T01:00:00Z',
    },
    { page: 'cookies', status: 'signed', versionNo: 3, publishedAt: '2026-11-20T01:00:00Z' },
    { page: 'seller-terms', status: 'signed', versionNo: 3, publishedAt: '2026-11-20T01:00:00Z' },
  ],
  legalSignOff: {
    id: '01990000-0000-7000-8000-000000000001',
    lawyerName: 'Sara Ahmadi',
    signedOn: '2026-12-01',
    createdAt: '2026-12-02T01:00:00Z',
    fileSize: 2048,
  },
  legalVersion: '0123456789ab',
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

const surfacesOf = (
  code: string,
  over: Partial<Record<LanguageSurface, Partial<SurfaceState>>> = {},
): LanguageSurfaces => ({
  defaults: { site: 'en', panels: 'en' },
  languages: [
    {
      code,
      surfaces: LANGUAGE_SURFACES.map((surface) => ({
        surface,
        state: 'draft',
        version: 0,
        everPublished: false,
        updatedAt: null,
        ready: false,
        checksLeft: 3,
        ...over[surface],
      })),
    },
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

  it('shows the state of each language on the site and both panels, each opening that place', () => {
    render(
      wrap(
        <LanguagesPanel
          initial={data([english, persian])}
          initialSurfaces={surfacesOf('fa', {
            'seller-panel': { state: 'published' },
            'admin-panel': { state: 'draft', ready: true, checksLeft: 0 },
          })}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    for (const name of ['Website and emails', 'Seller panel', 'Admin panel']) {
      expect(screen.getByRole('columnheader', { name })).toBeTruthy();
    }
    const link = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(link('3 checks left: Persian, Website and emails')).toBe('/settings/languages/fa');
    expect(link('Open: Persian, Seller panel')).toBe('/settings/languages/fa?surface=seller-panel');
    expect(link('Ready to publish: Persian, Admin panel')).toBe(
      '/settings/languages/fa?surface=admin-panel',
    );
    expect(screen.getByText('Right to left')).toBeTruthy();
    // English is the default of all three places.
    const row = screen.getByRole('link', { name: 'English' }).closest('tr')!;
    expect(within(row).getAllByText('Default')).toHaveLength(3);
  });

  it('says the states could not be loaded, and reads them again on Try again', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: surfacesOf('fa') });
    render(wrap(<LanguagesPanel initial={data([english, persian])} csrfToken="csrf" canManage />));
    expect(screen.getAllByText('Not known')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Not known')).toBeNull());
    expect(call).toHaveBeenCalledWith('GET', 'languages/admin/language-surfaces');
  });

  it('gives the panels no state for a default language that is not English', () => {
    render(
      wrap(
        <LanguagesPanel
          initial={data([
            { ...persian, isDefault: true, state: 'published' },
            { ...english, isDefault: false },
          ])}
          initialSurfaces={surfacesOf('en')}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    const fa = screen.getByRole('link', { name: 'Persian' }).closest('tr')!;
    expect(within(fa).getAllByText('Not available in the panels yet')).toHaveLength(2);
    const en = screen.getByRole('link', { name: 'English' }).closest('tr')!;
    expect(within(en).getAllByText('Default')).toHaveLength(2);
  });

  it('hides Add language from a viewer', () => {
    render(
      wrap(
        <LanguagesPanel initial={data([english, persian])} csrfToken="csrf" canManage={false} />,
      ),
    );
    expect(screen.queryByRole('button', { name: 'Add language' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Persian' }).getAttribute('href')).toBe(
      '/settings/languages/fa',
    );
  });

  it('adds a language as a Draft and shows it in the table', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { language: persian } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: surfacesOf('fa') });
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
    // Its state in the three places comes from the API.
    expect(await screen.findAllByRole('link', { name: /^3 checks left/ })).toHaveLength(3);
  });

  it('shows the refusal in the dialog and reads the list again', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'languages.conflict' } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: data([english, persian]) });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: surfacesOf('fa') });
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
      expect(call).toHaveBeenLastCalledWith('GET', 'languages/admin/language-surfaces'),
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
    expect(call).toHaveBeenCalledWith('GET', 'languages/admin/languages/fa/history?surface=site');
    // The time on the UTC clock, as the server renders it too (no hydration mismatch), kept on
    // one line, how long ago on hover.
    const time = document.querySelector('time[datetime="2026-12-06T01:00:00Z"]');
    expect(time?.textContent).toBe('6 Dec 2026, 1:00 am UTC');
    expect(time?.className).toContain('whitespace-nowrap');
    expect(time?.getAttribute('title')).toBeTruthy();

    // The other places have a history of their own.
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { entries: [] } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Where' }), {
      target: { value: 'seller-panel' },
    });
    expect(await screen.findByText('No changes yet.')).toBeTruthy();
    expect(call).toHaveBeenLastCalledWith(
      'GET',
      'languages/admin/languages/fa/history?surface=seller-panel',
    );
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
    expect(screen.getAllByText('Not done')).toHaveLength(3);
    expect(screen.getAllByText('Done')).toHaveLength(2);
    // The native review stops nothing, and the page says plainly that nobody signed it.
    expect(screen.getByText('Not reviewed by a native reader')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in Translations' }).getAttribute('href')).toBe(
      '/content/translations?language=fa',
    );
    expect(screen.getByRole('button', { name: 'Sign off' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Publish' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('publishes a language without a native review only when the admin says so', async () => {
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
    expect(within(dialog).getByText(/No native reader has signed this language/)).toBeTruthy();
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Publish' });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Publish without a native review' }),
    );
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/languages/fa/publish',
        { expectedVersion: 3, withoutNativeReview: true },
        'csrf',
      ),
    );
  });

  it('asks nothing more when a native reader signed the language', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { language: null } });
    const nativeReview = { signedAt: '2026-12-05T01:00:00Z', byYou: false };
    render(
      wrap(
        <LanguagePanel
          initial={persian}
          initialGate={{ ...readyGate, nativeReview }}
          history={[]}
          csrfToken="csrf"
          canManage
        />,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(call.mock.calls[0]?.[2]).toEqual({ expectedVersion: 3 }));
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
    fireEvent.click(screen.getByRole('checkbox', { name: 'Publish without a native review' }));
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
        'languages/admin/legal-sign-offs',
        {
          legalVersion: '0123456789ab',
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
    await waitFor(() => expect(screen.getByText('Every required check is done.')).toBeTruthy());
  });

  it("writes the times of the checks in the admin's zone, on the server as in the browser", () => {
    // The zone of the machine that renders must not show: a day that differs breaks the hydration.
    const late = '2026-11-20T22:03:00Z';
    const html = renderToString(
      wrap(
        <PanelZoneProvider zone="Australia/Brisbane">
          <LanguagePanel
            initial={persian}
            initialGate={gateOf({
              legalPages: [
                { page: 'terms', status: 'not-signed', versionNo: 1, publishedAt: late },
              ],
              nativeReview: { signedAt: late, byYou: false },
            })}
            history={[]}
            csrfToken="csrf"
            canManage
          />
        </PanelZoneProvider>,
      ),
    );
    expect(html).toContain('Version 1, 21 Nov 2026, 8:03 am AEST');
    expect(html.match(/21 Nov 2026, 8:03 am AEST/gu)).toHaveLength(2);
  });

  it('lists the four legal pages with one sign-off for the site', () => {
    const show = (over: Partial<LanguageGate>, canManage = true) =>
      render(
        wrap(
          <LanguagePanel
            initial={persian}
            initialGate={gateOf(over)}
            history={[]}
            csrfToken="csrf"
            canManage={canManage}
          />,
        ),
      );
    show({});
    for (const page of ['Terms of service', 'Privacy policy', 'Cookie policy', 'Seller terms']) {
      expect(screen.getByText(page)).toBeTruthy();
    }
    expect(screen.getByText('English changed')).toBeTruthy();
    expect(screen.getAllByText('Version 3, 20 Nov 2026, 1:00 am UTC')).toHaveLength(4);
    expect(screen.getByText(/^Signed by Sara Ahmadi, .*2026$/u)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Download approval' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Add sign-off' })).toHaveLength(1);
    cleanup();

    // Without the key nobody is offered a sign-off; with a page unpublished nobody can add one.
    show({}, false);
    expect(screen.queryByRole('button', { name: 'Add sign-off' })).toBeNull();
    cleanup();
    show({
      legalVersion: null,
      legalSignOff: null,
      legalPages: [
        { page: 'cookies', status: 'english-missing', versionNo: null, publishedAt: null },
      ],
    });
    expect(screen.queryByRole('button', { name: 'Add sign-off' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download approval' })).toBeNull();
    expect(screen.getByText('No English yet')).toBeTruthy();
    expect(screen.getByText('Publish every legal page first')).toBeTruthy();
  });

  it('takes no sign-off for English that changed meanwhile, and reads the pages again', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'languages.legal-english-changed' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: gateOf() });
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
    fireEvent.change(within(dialog).getByLabelText("Lawyer's name"), {
      target: { value: 'Sara Ahmadi' },
    });
    fireEvent.change(within(dialog).getByLabelText('Date on the approval'), {
      target: { value: '2026-12-01' },
    });
    fireEvent.change(dialog.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['%PDF-1.7\n'], 'a.pdf', { type: 'application/pdf' })] },
    });
    const send = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Add sign-off' });
    fireEvent.click(send);
    expect(await within(dialog).findByText(/English of a legal page has changed/)).toBeTruthy();
    expect(send.disabled).toBe(true);
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('GET', 'languages/admin/languages/fa/gate'),
    );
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

  it('links the three places of a language, and none for English', () => {
    const { unmount } = render(
      wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage />),
    );
    const places = within(screen.getByRole('navigation', { name: 'Where' })).getAllByRole('link');
    expect(places.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Website and emails', '/settings/languages/fa'],
      ['Seller panel', '/settings/languages/fa?surface=seller-panel'],
      ['Admin panel', '/settings/languages/fa?surface=admin-panel'],
    ]);
    expect(places[0]?.getAttribute('aria-current')).toBe('page');
    unmount();
    render(wrap(<LanguagePanel initial={english} history={[]} csrfToken="csrf" canManage />));
    expect(screen.queryByRole('navigation', { name: 'Where' })).toBeNull();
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

  it('says why a Draft that a panel has published cannot be removed', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'languages.state-invalid' },
    });
    render(wrap(<LanguagePanel initial={persian} history={[]} csrfToken="csrf" canManage />));
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove draft' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove draft' }),
    );
    expect(
      await within(screen.getByRole('dialog')).findByText(
        /is, or was, published on the website or in a panel/,
      ),
    ).toBeTruthy();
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

describe('Names that need human review', () => {
  const EMPTY = { translated: 0, flagged: 0, digest: null };
  const flags: FixedTextFlags = {
    lists: [
      { list: 'categories', translated: 3, flagged: 1, digest: 'aaaaaaaaaaaa' },
      { list: 'attributes', ...EMPTY },
      { list: 'attribute-values', translated: 5, flagged: 0, digest: null },
      { list: 'tags', ...EMPTY },
      { list: 'certificates', ...EMPTY },
    ],
    texts: [{ list: 'categories', ref: 'category:fish', name: 'ماهی', original: 'Fish' }],
  };
  const show = (fixedTexts: FixedTextFlags | null, canSignNative = true, language = persian) =>
    render(
      wrap(
        <LanguagePanel
          initial={language}
          fixedTexts={fixedTexts}
          history={[]}
          csrfToken="csrf"
          canManage
          canSignNative={canSignNative}
        />,
      ),
    );
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

  it('counts per list and marks the names of one list as reviewed after showing them', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { marked: 1 } });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        lists: flags.lists.map((entry) => ({ ...entry, flagged: 0, digest: null })),
        texts: [],
      },
    });
    show(flags);
    expect(screen.getByText('1 to review')).toBeTruthy();
    expect(button('Mark as reviewed: Attribute values').disabled).toBe(true);
    expect(button('Mark all as not reviewed: Tags').disabled).toBe(true);

    fireEvent.click(button('Mark as reviewed: Categories'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Fish')).toBeTruthy();
    expect(within(dialog).getByText('ماهی').getAttribute('lang')).toBe('fa');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as reviewed' }));
    await waitFor(() => expect(screen.queryByText('1 to review')).toBeNull());
    // The button that opened the window is off now.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe('Names that need human review'),
    );
    expect(call).toHaveBeenNthCalledWith(
      1,
      'POST',
      'languages/admin/languages/fa/fixed-texts/human-reviewed',
      { list: 'categories', digest: 'aaaaaaaaaaaa' },
      'csrf',
    );
    expect(button('Download names to review').disabled).toBe(true);
  });

  it('marks all names of a list to review', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { flagged: 5 } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: flags });
    show(flags);
    fireEvent.click(button('Mark all as not reviewed: Attribute values'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/All 5 translated names of this list/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark all as not reviewed' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(call).toHaveBeenNthCalledWith(
      1,
      'POST',
      'languages/admin/languages/fa/fixed-texts/flag',
      { list: 'attribute-values' },
      'csrf',
    );
  });

  it('keeps the window open with the names of now when they changed meanwhile', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'languages.fixed-texts-changed' },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        lists: [{ ...flags.lists[0]!, digest: 'bbbbbbbbbbbb' }, ...flags.lists.slice(1)],
        texts: [{ ...flags.texts[0]!, name: 'ماهی تازه' }],
      },
    });
    show(flags);
    fireEvent.click(button('Mark as reviewed: Categories'));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as reviewed' }));
    expect(await within(dialog).findByText('ماهی تازه')).toBeTruthy();
    expect(within(dialog).getByText(/names have changed since you opened/)).toBeTruthy();
  });

  it('offers only Close when another admin took the last mark off meanwhile', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'languages.fixed-texts-changed' },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { lists: flags.lists.map((e) => ({ ...e, flagged: 0, digest: null })), texts: [] },
    });
    show(flags);
    fireEvent.click(button('Mark as reviewed: Categories'));
    const dialog = screen.getByRole('dialog', { name: 'Mark 1 name as reviewed: Categories' });
    const confirm = within(dialog).getByRole('button', { name: 'Mark as reviewed' });
    confirm.focus();
    fireEvent.click(confirm);
    expect(await within(dialog).findByText(/Nothing in this list needs a review/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
    expect(
      within(dialog).getByRole('heading', { name: 'Nothing to review: Categories' }),
    ).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Close'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says that the newest names could not be read after a mark', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { marked: 1 } });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 503, code: 'x' } });
    show(flags);
    fireEvent.click(button('Mark as reviewed: Categories'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as reviewed' }),
    );
    expect(await screen.findByText(/could not load the newest names/)).toBeTruthy();
  });

  it('has no write for a person who cannot approve, and no section for the default language', () => {
    const view = show(flags, false);
    expect(screen.queryByRole('button', { name: /^Mark/ })).toBeNull();
    expect(button('Download names to review').disabled).toBe(false);
    view.unmount();
    show(flags, true, english);
    expect(screen.queryByText('Names that need human review')).toBeNull();
  });

  it('says that the names could not be read, and reads them again', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: flags });
    show(null);
    // The gate, which is not given here either, has the first one.
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' }).at(-1)!);
    expect(await screen.findByText('1 to review')).toBeTruthy();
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
