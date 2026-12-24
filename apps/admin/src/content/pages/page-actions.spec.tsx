// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PageActions, PublishHint, canPublishPage } from './page-actions.tsx';
import { canArchivePage, canDeletePage, redirectProblem } from './page-remove-dialogs.tsx';
import type { PageDetail } from './page-types.ts';
import { ID, layoutPage, page } from './test-data.ts';

const call = vi.mocked(callApi);
const API = `storefront/admin/pages/${ID}`;

function mount(
  detail: PageDetail = page(),
  canPublish = true,
  canArchive = true,
  showcases = { read: true, publish: true },
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageActions
        page={detail}
        canPublish={canPublish}
        canArchive={canArchive}
        csrfToken="c1"
        zone="Australia/Brisbane"
        showcases={showcases}
        hintId="publish-hint"
      />
      <PublishHint page={detail} canPublish={canPublish} id="publish-hint" />
    </NextIntlClientProvider>,
  );
}
const ok = { ok: true as const, status: 200, body: page() };
const refused = (code: string, status = 409, fields?: { path: string; code: string }[]) => ({
  ok: false as const,
  failure: { status, code, ...(fields === undefined ? {} : { details: { fields } }) },
});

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

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const openArchive = () => {
  press('More');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }));
};
const inDialog = (name: string) => {
  const dialog = screen.getByRole('dialog', { hidden: true });
  const button = Array.from(dialog.querySelectorAll('button')).find(
    (entry) => entry.textContent?.trim() === name,
  );
  if (button === undefined) throw new Error(`no ${name} button`);
  fireEvent.click(button);
};

describe('who sees what', () => {
  it('shows only Preview without the publish and archive keys', () => {
    const { container } = mount(page(), false, false);
    expect(container.textContent).toBe('Preview');
  });

  it('shows nothing to a reader of a page with no preview', () => {
    const { container } = mount(
      page({ kind: 'system', id: null, systemKey: 'search', templateKey: 'system.search' }),
      false,
      false,
    );
    expect(container.textContent).toBe('');
  });

  it('shows Publish to a platform administrator, and Archive in the More menu', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
    press('More');
    expect(screen.getByRole('menuitem', { name: 'Archive' })).toBeTruthy();
  });

  it('does not offer to archive a system page, an archived page, or publish an archived page', () => {
    expect(canArchivePage(page({ kind: 'system', id: null, systemKey: 'home' }))).toBe(false);
    expect(canArchivePage(page({ status: 'archived' }))).toBe(false);
    expect(canPublishPage(page({ status: 'archived' }))).toBe(false);
    expect(canPublishPage(page({ editLevel: 'locked' }))).toBe(false);
  });

  it('explains a disabled Publish when the page has no draft', () => {
    mount(page({ hasDraft: false }));
    expect(screen.getByRole('button', { name: 'Publish' }).matches(':disabled')).toBe(true);
    const hint = screen.getByText('Nothing to publish. Change the draft first.');
    expect(screen.getByRole('button', { name: 'Publish' }).getAttribute('aria-describedby')).toBe(
      hint.id,
    );
  });
});

describe('a legal page (second person)', () => {
  const legal = (editedByYou: boolean) => {
    const base = page({
      kind: 'system',
      id: null,
      systemKey: 'terms',
      path: '/terms',
      legal: true,
    });
    return { ...base, draft: { ...base.draft, editedByYou } };
  };

  it('keeps Publish off for the admin who changed the draft, and says why', () => {
    mount(legal(true));
    expect(screen.getByRole('button', { name: 'Publish' }).matches(':disabled')).toBe(true);
    const hint = screen.getByText(/You changed this draft, so another admin must publish it/);
    expect(screen.getByRole('button', { name: 'Publish' }).getAttribute('aria-describedby')).toBe(
      hint.id,
    );
  });

  it('lets another admin publish, says it needs a second person, and words the refusal', async () => {
    call.mockResolvedValue(refused('storefront.page-own-draft'));
    mount(legal(false));
    press('Publish');
    expect(screen.getByText(/This is a legal page: it needs a second person/)).toBeTruthy();
    inDialog('Publish');
    await screen.findByText(/you cannot publish this legal page/);
  });

  it('says which gaps of a starting text are left before it can be published', async () => {
    call.mockResolvedValue(
      refused('validation.failed', 422, [{ path: 'slots.body[0]', code: 'placeholder' }]),
    );
    mount(legal(false));
    press('Publish');
    inDialog('Publish');
    await screen.findByText(/still has gaps to fill, marked with double curly brackets/);
  });
});

describe('publish', () => {
  it('asks first, then sends the draft version and time it reviewed and reads the page again', async () => {
    call.mockResolvedValue(ok);
    mount();
    press('Publish');
    expect(screen.getByText('Buyers will see this version at /l/ramadan.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    inDialog('Publish');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${API}/publish`,
      { versionNo: 3, updatedAt: '2026-11-02T02:00:00Z' },
      'c1',
    );
    await expectToast('Page published.', 'success');
  });

  it('names the sections without modules that stop the publish', async () => {
    call.mockResolvedValue(
      refused('validation.failed', 400, [
        { path: 'layout.main[0]', code: 'section-empty' },
        { path: 'layout.main[2]', code: 'section-empty' },
      ]),
    );
    mount();
    press('Publish');
    inDialog('Publish');
    await screen.findByText(/cannot be published: Section 1 in Main, Section 3 in Main\. Add a/);
  });

  it('words a draft that changed since it was reviewed and offers the reload', async () => {
    call.mockResolvedValue(refused('storefront.draft-changed'));
    mount();
    press('Publish');
    inDialog('Publish');
    await screen.findByText(/draft changed after you opened this page/);
    inDialog('Reload the page');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('words a slot that holds too few switched-on modules', async () => {
    call.mockResolvedValue(
      refused('validation.failed', 400, [{ path: 'slots.main', code: 'too-few-modules' }]),
    );
    mount();
    press('Publish');
    inDialog('Publish');
    await screen.findByText(/fewer switched-on modules than it needs/);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('words a refusal of the key', async () => {
    call.mockResolvedValue(refused('auth.forbidden', 403));
    mount();
    press('Publish');
    inDialog('Publish');
    await screen.findByText('You don’t have permission to do this.');
  });
});

describe('publish: what changes for buyers', () => {
  it('lists what the draft changes against the published version', () => {
    const base = page();
    const main = base.draft.placements.main!;
    mount({
      ...base,
      published: {
        versionNo: 2,
        placements: {
          hero: base.draft.placements.hero!,
          main: [{ ...main[0]!, config: { ...main[0]!.config, title: 'Old dates' } }],
          bottom: [],
        },
      },
    });
    press('Publish');
    expect(screen.getByText('What changes for buyers')).toBeTruthy();
    expect(screen.getByText(/Product shelf “.*”: Title/)).toBeTruthy();
    expect(screen.getByText('Added')).toBeTruthy();
    // Without showcases on the page the section is not shown.
    expect(screen.queryByText('Showcases on this page')).toBeNull();
  });

  it('lists a section setting changed (2.1)', () => {
    const laid = layoutPage();
    const layout = laid.draft.layout!;
    mount({
      ...laid,
      published: {
        versionNo: 3,
        placements: laid.draft.placements,
        layout: { ...layout, hero: [{ ...layout.hero![0]!, background: 'tint' }] },
      },
    });
    press('Publish');
    expect(screen.getByText('Section 1 in Hero: background')).toBeTruthy();
  });

  it('lists a section new to a page published without a layout (2.1)', () => {
    const laid = layoutPage();
    mount({
      ...laid,
      published: { versionNo: 3, placements: laid.draft.placements, layout: null },
    });
    press('Publish');
    expect(
      screen.getByText('Section 1, Two columns, two thirds and one third, in Main'),
    ).toBeTruthy();
  });

  it('says a page that was never published is new', () => {
    mount(page({ published: null }));
    press('Publish');
    expect(screen.getByText(/buyers will see it for the first time/)).toBeTruthy();
  });
});

describe('publish: the showcases of the page (john’s Q2)', () => {
  const DRAFT_SC = '0190a000-0000-7000-8000-0000000000c1';
  const ENDED_SC = '0190a000-0000-7000-8000-0000000000c2';
  const withShowcases = () => {
    const base = page();
    return {
      ...base,
      draft: {
        ...base.draft,
        placements: {
          ...base.draft.placements,
          main: [
            ...base.draft.placements.main!,
            { id: 'p-sc1', module: 'showcase', enabled: true, config: { showcaseId: DRAFT_SC } },
            { id: 'p-sc2', module: 'showcase', enabled: true, config: { showcaseId: ENDED_SC } },
          ],
        },
      },
    };
  };
  const detail = (id: string, name: string, status: string, endsAt: string | null = null) => ({
    id,
    content: 'product',
    internalName: name,
    status,
    hasDraft: status === 'draft',
    endsAt,
    draft:
      status === 'draft'
        ? { id: `${id}-v`, versionNo: 1, updatedAt: '2026-11-02T01:00:00Z', publishedAt: null }
        : null,
    live: null,
    checks: [],
    usedOn: [],
  });
  const answerShowcases = (publish: unknown = ok) =>
    call.mockImplementation((method: string, path: string) => {
      if (method === 'GET' && path.endsWith(DRAFT_SC)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: detail(DRAFT_SC, 'Iftar favourites', 'draft'),
        } as never);
      }
      if (method === 'GET' && path.endsWith(ENDED_SC)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: detail(ENDED_SC, 'Eid gifts', 'ended', '2026-12-02T03:00:00Z'),
        } as never);
      }
      return Promise.resolve(publish as never);
    });

  it('ticks a draft showcase to go with the page, and says an ended one shows nothing', async () => {
    answerShowcases();
    mount(withShowcases());
    press('Publish');
    const box = await screen.findByLabelText<HTMLInputElement>('Publish together with the page');
    expect(box.checked).toBe(true);
    expect(screen.getByText('Ended 2 Dec. Buyers see nothing here.')).toBeTruthy();
    inDialog('Publish page and 1 showcase');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${API}/publish-with-showcases`,
      {
        versionNo: 3,
        updatedAt: '2026-11-02T02:00:00Z',
        showcases: [
          { id: DRAFT_SC, versionId: `${DRAFT_SC}-v`, updatedAt: '2026-11-02T01:00:00Z' },
        ],
      },
      'c1',
    );
    await expectToast('Page and 1 showcase published.', 'success');
  });

  it('publishes the page alone when the tick is cleared', async () => {
    answerShowcases();
    mount(withShowcases());
    press('Publish');
    fireEvent.click(await screen.findByLabelText('Publish together with the page'));
    inDialog('Publish');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${API}/publish`,
      { versionNo: 3, updatedAt: '2026-11-02T02:00:00Z' },
      'c1',
    );
  });

  it('without the showcase publish key: a note, no ticks, the page alone', async () => {
    answerShowcases();
    mount(withShowcases(), true, true, { read: true, publish: false });
    press('Publish');
    await screen.findByText(/You can’t publish showcases/);
    expect(screen.queryByLabelText('Publish together with the page')).toBeNull();
    inDialog('Publish');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith('POST', `${API}/publish`, expect.anything(), 'c1');
  });

  it('names the showcase that stopped the publish', async () => {
    answerShowcases({
      ok: false,
      failure: {
        status: 409,
        code: 'storefront.page-showcase-refused',
        details: {
          showcase: {
            id: DRAFT_SC,
            name: 'Iftar favourites',
            code: 'storefront.showcase-checks-failed',
          },
        },
      },
    });
    mount(withShowcases());
    press('Publish');
    await screen.findByLabelText('Publish together with the page');
    inDialog('Publish page and 1 showcase');
    await screen.findByText(
      /Nothing was published: the showcase “Iftar favourites” has a problem to fix/,
    );
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('publish: at a set time (page editor 4.1)', () => {
  const live = () => {
    const base = page();
    return { ...base, published: { versionNo: 2, placements: base.draft.placements } };
  };
  const waiting = (state: 'scheduled' | 'live' = 'scheduled') =>
    page({
      ...live(),
      schedule: {
        id: '01990000-0000-7000-8000-0000000000f1',
        state,
        publishAt: '2026-12-24T23:00:00Z',
        revertAt: null,
        timeZone: 'Australia/Brisbane',
        publishAtLocal: '2026-12-25T09:00',
        revertAtLocal: null,
        versionNo: 3,
        draftChangedSince: false,
        showcaseIds: [],
        createdAt: '2026-12-23T00:00:00Z',
      },
    });
  const later = () => fireEvent.click(screen.getByLabelText('At a set time'));
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('schedules the reviewed draft at a local time, in the Market zone', async () => {
    call.mockResolvedValue(ok);
    mount(page({ published: null }));
    press('Publish');
    later();
    expect(
      screen.getByText('On the clock of Australia/Brisbane, like the return time.'),
    ).toBeTruthy();
    // Nothing live yet: there is nothing to go back to.
    expect(
      screen.getByLabelText<HTMLInputElement>('Go back to the current version later').disabled,
    ).toBe(true);
    inDialog('Schedule page');
    expect(await screen.findByText('Choose a date and time.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    type('Publish on', '2026-12-25T09:00');
    inDialog('Schedule page');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${API}/schedule`,
      {
        versionNo: 3,
        updatedAt: '2026-11-02T02:00:00Z',
        publishAt: '2026-12-25T09:00',
        revertAt: null,
      },
      'c1',
    );
    await expectToast('Page scheduled.', 'success');
  });

  it('sends the return time of a published page and words a refused time', async () => {
    call.mockResolvedValue(
      refused('validation.failed', 400, [{ path: 'revertAt', code: 'before-publish' }]),
    );
    mount(live());
    press('Publish');
    later();
    type('Publish on', '2026-12-25T09:00');
    fireEvent.click(screen.getByLabelText('Go back to the current version later'));
    type('Go back on', '2026-12-25T09:05');
    inDialog('Schedule page');
    expect(
      await screen.findByText('Choose a time at least 15 minutes after the publish time.'),
    ).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${API}/schedule`,
      {
        versionNo: 3,
        updatedAt: '2026-11-02T02:00:00Z',
        publishAt: '2026-12-25T09:00',
        revertAt: '2026-12-25T09:05',
      },
      'c1',
    );
  });

  it('asks a publish now to keep or cancel a waiting schedule, and offers no second one', async () => {
    call.mockResolvedValue(ok);
    mount(waiting());
    press('Publish');
    expect(screen.getByLabelText<HTMLInputElement>('At a set time').disabled).toBe(true);
    inDialog('Publish');
    expect(await screen.findByText('Choose what happens to the schedule.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Keep the schedule'));
    inDialog('Publish');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${API}/publish`,
      { versionNo: 3, updatedAt: '2026-11-02T02:00:00Z', schedule: 'keep' },
      'c1',
    );
  });

  it('does not ask about a schedule that has already published', () => {
    mount(waiting('live'));
    press('Publish');
    expect(screen.queryByText('This page has a schedule')).toBeNull();
  });

  it('offers no set time on a legal page, and says why', () => {
    mount(page({ kind: 'system', id: null, systemKey: 'terms', path: '/terms', legal: true }));
    press('Publish');
    expect(screen.queryByLabelText('At a set time')).toBeNull();
    expect(screen.getByText(/Legal pages are published now only/)).toBeTruthy();
  });
});

describe('archive', () => {
  it('sends an empty body when the address is simply gone', async () => {
    call.mockResolvedValue(ok);
    mount();
    openArchive();
    inDialog('Archive page');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith('POST', `${API}/archive`, {}, 'c1');
    await expectToast('Page archived.', 'success');
  });

  it('sends the redirect, trimmed', async () => {
    call.mockResolvedValue(ok);
    mount();
    openArchive();
    fireEvent.change(screen.getByLabelText(/Send buyers to/), { target: { value: ' /offers ' } });
    inDialog('Archive page');
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith('POST', `${API}/archive`, { redirectTo: '/offers' }, 'c1');
  });

  it('refuses a redirect that is not a site path before asking the API', () => {
    call.mockResolvedValue(ok);
    mount();
    openArchive();
    fireEvent.change(screen.getByLabelText(/Send buyers to/), { target: { value: '//evil.test' } });
    inDialog('Archive page');
    expect(screen.getByText(/Use a site path such as \/offers/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('checks a redirect the way the API does', () => {
    for (const bad of ['offers', '//x', '/a/../b', '/a b', `/${'a'.repeat(200)}`]) {
      expect(redirectProblem(bad)).toBe(true);
    }
    for (const good of ['', '/', '/offers', '/l/ramadan-2026', '/a_b.c~d']) {
      expect(redirectProblem(good)).toBe(false);
    }
  });
});

describe('delete', () => {
  const unpublished = (patch: Partial<PageDetail> = {}) =>
    page({
      status: 'draft',
      publishedAt: null,
      publishedVersionNo: null,
      published: null,
      ...patch,
    });
  const openDelete = () => {
    press('More');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
  };
  const typeTitle = (title: string) =>
    fireEvent.change(screen.getByLabelText(/Type the page title/), { target: { value: title } });
  const gone = { ok: true as const, status: 204, body: null };

  it('is offered only for a landing page that was never published, archived or not', () => {
    expect(canDeletePage(unpublished())).toBe(true);
    expect(canDeletePage(unpublished({ status: 'archived' }))).toBe(true);
    expect(canDeletePage(unpublished({ publishedAt: '2026-12-10T00:00:00Z' }))).toBe(false);
    expect(
      canDeletePage(unpublished({ status: 'archived', publishedAt: '2026-12-10T00:00:00Z' })),
    ).toBe(false);
    expect(canDeletePage(unpublished({ kind: 'system', id: null, systemKey: 'home' }))).toBe(false);
    expect(canDeletePage(unpublished({ kind: 'system', systemKey: 'home' }))).toBe(false);
  });

  it('is not in the menu of a published page, nor without the archive key', () => {
    mount(page({ publishedAt: '2026-12-10T00:00:00Z' }));
    press('More');
    expect(screen.getByRole('menuitem', { name: 'Archive' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
    cleanup();
    mount(unpublished(), true, false);
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('asks for the title, then deletes the page and goes back to the list', async () => {
    call.mockResolvedValue(gone);
    const detail = unpublished();
    mount(detail);
    openDelete();
    inDialog('Delete page');
    typeTitle('Something else');
    inDialog('Delete page');
    expect(call).not.toHaveBeenCalled();
    typeTitle(detail.title);
    inDialog('Delete page');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/content'));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('DELETE', API, undefined, 'c1');
    await expectToast('Page deleted.', 'success');
  });

  it('says a page published meanwhile is archived instead, and reads it again on Cancel', async () => {
    call.mockResolvedValue(refused('storefront.page-published'));
    const detail = unpublished();
    mount(detail);
    openDelete();
    typeTitle(detail.title);
    inDialog('Delete page');
    expect(await screen.findByText(/Archive it instead/)).toBeTruthy();
    inDialog('Delete page');
    expect(call).toHaveBeenCalledTimes(1);
    inDialog('Cancel');
    expect(router.refresh).toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('says a waiting schedule must be cancelled first, without asking the API', () => {
    const detail = unpublished({
      schedule: {
        id: 's1',
        state: 'scheduled',
        publishAt: '2027-01-01T00:00:00Z',
        revertAt: null,
        timeZone: 'Australia/Brisbane',
        publishAtLocal: '2027-01-01T10:00',
        revertAtLocal: null,
        versionNo: 1,
        draftChangedSince: false,
        showcaseIds: [],
        createdAt: '2026-12-20T00:00:00Z',
      },
    });
    mount(detail);
    openDelete();
    expect(screen.getByText(/Cancel its schedule first/)).toBeTruthy();
    typeTitle(detail.title);
    inDialog('Delete page');
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the dialog for a second try when the connection failed', async () => {
    call.mockResolvedValueOnce(refused('network', 0)).mockResolvedValueOnce(gone);
    const detail = unpublished();
    mount(detail);
    openDelete();
    typeTitle(detail.title);
    inDialog('Delete page');
    expect(await screen.findByText(/No connection/)).toBeTruthy();
    inDialog('Delete page');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/content'));
  });
});
