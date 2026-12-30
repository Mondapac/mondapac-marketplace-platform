// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { callApi } from '../api/client.ts';
import { PanelZoneProvider } from '../shared/panel-zone.tsx';
import { PanelLanguagePanel } from './panel-language-panel.tsx';
import { TranslatorsSection } from './translators-section.tsx';
import {
  PANEL_PREVIEW_READY,
  type MarketLanguage,
  type PanelLanguageGate,
  type TranslatorPerson,
  type TranslatorScope,
} from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <PanelZoneProvider zone="Australia/Brisbane">{node}</PanelZoneProvider>
  </NextIntlClientProvider>
);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409) => ({ ok: false as const, failure: { status, code } });

const persian: MarketLanguage = {
  code: 'fa',
  nativeName: 'فارسی',
  englishName: 'Persian',
  direction: 'rtl',
  state: 'published',
  isDefault: false,
  version: 3,
  everPublished: true,
  addedAt: '2026-12-06T01:00:00Z',
  updatedAt: '2026-12-06T01:00:00Z',
};
// The next day in Brisbane: the zone of the machine that renders must not show.
const SEEN = { at: '2026-12-24T22:03:00Z', byAccountId: 'a' };
const gateOf = (over: Partial<PanelLanguageGate> = {}): PanelLanguageGate => ({
  language: 'fa',
  surface: 'seller-panel',
  state: 'draft',
  version: 2,
  everPublished: false,
  pagesSeen: null,
  ready: false,
  checksLeft: 2,
  checks: [
    { id: 'panel-texts', done: false, progress: { done: 11_000, total: 12_345 } },
    { id: 'sensitive-texts', done: true, progress: { done: 420, total: 420 } },
    { id: 'pages-seen', done: false, progress: null },
  ],
  ...over,
});
const ready = gateOf({
  ready: true,
  checksLeft: 0,
  pagesSeen: SEEN,
  checks: gateOf().checks.map((check) => ({ ...check, done: true })),
});
const PATH = 'languages/admin/languages/fa/panels/seller-panel';

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  call.mockReset();
  refresh.mockReset();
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

function show(gate: PanelLanguageGate | null, props: { ready?: boolean; manage?: boolean } = {}) {
  return render(
    wrap(
      <PanelLanguagePanel
        language={persian}
        surface="seller-panel"
        initialGate={gate}
        history={[]}
        csrfToken="csrf"
        canManage={props.manage ?? true}
        {...(props.ready === undefined ? {} : { previewReady: props.ready })}
      />,
    ),
  );
}
const publish = () => screen.getByRole('button', { name: 'Publish' });

describe('PanelLanguagePanel', () => {
  it('keeps Publish and "pages seen" off while nobody can preview the panel, even with a green gate', () => {
    expect(PANEL_PREVIEW_READY).toEqual({ 'seller-panel': true, 'admin-panel': true });
    const { unmount } = show(ready, { ready: false });
    expect(screen.getByText('Do not publish this yet')).toBeTruthy();
    expect(screen.getByText(/Nobody can open the Seller panel in Persian/)).toBeTruthy();
    expect(publish().getAttribute('aria-disabled')).toBe('true');
    // The reason is read out with the button.
    const note = document.getElementById(publish().getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toContain('Do not publish this yet');
    fireEvent.click(publish());
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    show(gateOf(), { ready: false });
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'I saw the pages' })).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('opens the panel in the language in a new tab with a one-time address', async () => {
    const tab = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const url = 'https://seller.test/language-preview?token=mlp1_x';
    call.mockResolvedValueOnce(ok({ url, expiresAt: '2026-12-25T02:00:00Z' }));
    show(gateOf());
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith(url));
    expect(tab.opener).toBeNull();
    expect(call.mock.calls).toEqual([
      ['POST', 'languages/admin/preview', { language: 'fa', surface: 'seller-panel' }, 'csrf'],
    ]);
    // Refused: the tab is closed and the page says why, by the code.
    call.mockResolvedValueOnce(refused('languages.preview-unavailable', 503));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(
      await screen.findByText('Preview is not set up for the Seller panel of this Market yet.'),
    ).toBeTruthy();
    expect(tab.close).toHaveBeenCalledOnce();
    open.mockRestore();
  });

  it('offers no preview of a published language', () => {
    show(gateOf({ state: 'published' }));
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });

  it('lists the three checks of the panel with their progress', () => {
    show(gateOf(), { ready: true });
    expect(screen.queryByText('Do not publish this yet')).toBeNull();
    expect(screen.getByText('11,000 of 12,345 · 1,345 left')).toBeTruthy();
    expect(screen.getByText('420 of 420')).toBeTruthy();
    expect(screen.getByText('2 checks left.')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Open in Translations' })).toHaveLength(1);
    expect(publish().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('link', { name: 'Seller panel' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('marks the pages as seen after a question, with the version it saw, and takes it back', async () => {
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok(gateOf({ version: 3, pagesSeen: SEEN })));
    show(gateOf({ version: 0 }), { ready: true });
    fireEvent.click(screen.getByRole('button', { name: 'I saw the pages' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'I saw the pages' }));
    expect(await screen.findByText('Seen on 25 Dec 2026, 8:03 am AEST')).toBeTruthy();
    expect(call.mock.calls).toEqual([
      ['POST', `${PATH}/pages-seen`, { seen: true, expectedVersion: 0 }, 'csrf'],
      ['GET', `${PATH}/gate`],
    ]);
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok(gateOf({ version: 4 })));
    fireEvent.click(await screen.findByRole('button', { name: 'Take back' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `${PATH}/pages-seen`,
        { seen: false, expectedVersion: 3 },
        'csrf',
      ),
    );
    await waitFor(() => expect(screen.queryByText('Seen on 25 Dec 2026, 8:03 am AEST')).toBeNull());
  });

  it('says that a check of the release looked at the pages, and not that somebody saw them', () => {
    show(
      gateOf({ pagesSeen: { at: SEEN.at, byAccountId: null, byReleaseCheck: 'release-check-x' } }),
    );
    expect(screen.getByText(/^Checked before the release, on /)).toBeDefined();
    expect(screen.queryByText(/^Seen on /)).toBeNull();
  });

  it('keeps the focus on the page when a change takes its button away', async () => {
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok(gateOf({ version: 3 })));
    show(gateOf({ pagesSeen: SEEN }), { ready: false });
    const back = screen.getByRole('button', { name: 'Take back' });
    back.focus();
    fireEvent.click(back);
    await waitFor(() => expect(document.activeElement?.id).toBe('panel-language-note'));
  });

  it('publishes a ready language on this panel only, and shows a refusal in the dialog', async () => {
    call.mockResolvedValueOnce(refused('languages.gate-not-ready'));
    show(ready, { ready: true });
    fireEvent.click(publish());
    const dialog = screen.getByRole('dialog', { name: 'Publish Persian in the Seller panel?' });
    const confirm = within(dialog).getByRole('button', { name: 'Publish' });
    fireEvent.click(confirm);
    expect(
      await within(dialog).findByText(
        'Some checks are not done yet. Reload the page to see which.',
      ),
    ).toBeTruthy();
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok({ ...ready, state: 'published', version: 3 }));
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(call.mock.calls[1]?.slice(0, 3)).toEqual([
      'POST',
      `${PATH}/publish`,
      { expectedVersion: 2 },
    ]);
    expect(await screen.findByText('Published')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it('turns a published language off with a reason, whether or not a preview exists', async () => {
    call.mockResolvedValueOnce(ok({}));
    call.mockResolvedValueOnce(ok(gateOf({ state: 'turned-off', version: 3 })));
    show({ ...ready, state: 'published' });
    expect(screen.queryByText('Do not publish this yet')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take back' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Turn off' }));
    const dialog = screen.getByRole('dialog', { name: 'Turn off Persian in the Seller panel?' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Reason/ }), {
      target: { value: ' Wrong amounts ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `${PATH}/turn-off`,
        { reason: 'Wrong amounts', expectedVersion: 2 },
        'csrf',
      ),
    );
    expect(await screen.findByText('Turned off')).toBeTruthy();
  });

  it('gives a viewer no change, and says when the checks could not be read', () => {
    const { unmount } = show({ ...ready, state: 'published' }, { ready: true, manage: false });
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    unmount();
    const viewer = show(ready, { ready: true, manage: false });
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    viewer.unmount();
    show(null, { ready: true });
    expect(screen.getByText(/publish checks could not be loaded/)).toBeTruthy();
    expect(publish().getAttribute('aria-disabled')).toBe('true');
  });
});

const ME = '0190a000-0000-7000-8000-0000000000a1';
const SARA = '0190a000-0000-7000-8000-0000000000a2';
const OMID = '0190a000-0000-7000-8000-0000000000a3';
const GONE = '0190a000-0000-7000-8000-0000000000a4';
const person = (accountId: string, name: string, active = true): TranslatorPerson => ({
  accountId,
  name,
  email: `${name.toLowerCase()}@example.test`,
  role: 'Translator',
  active,
});
const people = [
  person(ME, 'Me'),
  person(SARA, 'Sara'),
  person(OMID, 'Omid'),
  person(GONE, 'Gone', false),
];
const scopeOf = (accountId: string, version = 1): TranslatorScope => ({
  accountId,
  languages: ['fa'],
  surfaces: ['site'],
  version,
});
const card = (props: Partial<Parameters<typeof TranslatorsSection>[0]> = {}) =>
  render(
    wrap(
      <TranslatorsSection
        initial={{ scopes: [scopeOf(SARA, 4)] }}
        people={people}
        ownAccountId={ME}
        languages={[persian]}
        csrfToken="csrf"
        {...props}
      />,
    ),
  );

describe('TranslatorsSection', () => {
  it('adds a person picked from the active accounts without a limit, never the reader', async () => {
    call.mockResolvedValueOnce(ok({ ...scopeOf(OMID), surfaces: ['seller-panel'] }));
    card();
    fireEvent.click(screen.getByRole('button', { name: 'Add translator' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a translator' });
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(within(dialog).getByRole('combobox', { name: /Person/ }));
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain('omid@example.test · Translator');
    fireEvent.click(options[0]!);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Persian' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seller panel' }));
    fireEvent.click(save);
    expect(await screen.findByText('Omid')).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `languages/admin/translator-scopes/${OMID}`,
      { languages: ['fa'], surfaces: ['seller-panel'], expectedVersion: 0 },
      'csrf',
    );
  });

  it('changes a limit with the version it saw, and says why a save was refused', async () => {
    call.mockResolvedValueOnce(refused('languages.conflict'));
    call.mockResolvedValueOnce(ok({ scopes: [scopeOf(SARA, 5)] }));
    card();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Sara' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change' }));
    const dialog = screen.getByRole('dialog', { name: 'What Sara may translate' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Admin panel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/Someone changed this just now/)).toBeTruthy();
    expect(call.mock.calls[0]).toEqual([
      'POST',
      `languages/admin/translator-scopes/${SARA}`,
      { languages: ['fa'], surfaces: ['site', 'admin-panel'], expectedVersion: 4 },
      'csrf',
    ]);
    expect(call).toHaveBeenLastCalledWith('GET', 'languages/admin/translator-scopes');
  });

  it('keeps a changed person at the same place in the list', async () => {
    call.mockResolvedValueOnce(ok({ ...scopeOf(SARA, 5), surfaces: ['site', 'admin-panel'] }));
    card({ initial: { scopes: [scopeOf(SARA, 4), scopeOf(OMID)] } });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Sara' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change' }));
    const dialog = screen.getByRole('dialog', { name: 'What Sara may translate' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Admin panel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Website and emails, Admin panel')).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: /^Actions for/ }).map((each) => each.ariaLabel),
    ).toEqual(['Actions for Sara', 'Actions for Omid']);
  });

  it('says what follows before it removes a limit', async () => {
    call.mockResolvedValueOnce(ok({ removed: true }));
    card();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Sara' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove limit' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove the limit of Sara?' });
    expect(within(dialog).getByText(/can no longer see or change any translation/)).toBeTruthy();
    expect(within(dialog).getByText(/are no longer limited/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove limit' }));
    expect(await screen.findByText('Nobody is limited yet.')).toBeTruthy();
    // The menu that opened the dialog is gone with its row.
    const add = screen.getByRole('button', { name: 'Add translator' });
    await waitFor(() => expect(document.activeElement).toBe(add));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `languages/admin/translator-scopes/${SARA}/remove`,
      { expectedVersion: 4 },
      'csrf',
    );
  });

  it("offers no action on the reader's own limit", () => {
    card({ initial: { scopes: [scopeOf(ME)] } });
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });

  it('keeps the rows, without Add, when the accounts cannot be read', () => {
    card({ people: null });
    expect(screen.getByText('Account ending in 0000a2')).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Add translator' });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
