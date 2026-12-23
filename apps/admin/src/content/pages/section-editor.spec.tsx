// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PageContent } from './page-content.tsx';
import type { Layout } from './layout-types.ts';
import type { PageDetail } from './page-types.ts';
import { BANNER, ID, SEC_A, SEC_B, SEC_HERO, SHELF_A, SHELF_B, layoutPage } from './test-data.ts';

const call = vi.mocked(callApi);
const LAYOUT_PATH = `storefront/admin/pages/${ID}/draft/layout`;

function mount(detail: PageDetail = layoutPage()) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageContent page={detail} canEdit csrfToken="csrf-1" zone="Australia/Brisbane" />
    </NextIntlClientProvider>,
  );
}
const ok = (body: PageDetail) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409) => ({
  ok: false as const,
  failure: { status, code },
});
/** The page as the API answers after a layout command. */
const withLayout = (layout: Layout, revision = 5): PageDetail => {
  const base = layoutPage();
  return { ...base, draft: { ...base.draft, layout, layoutRevision: revision } };
};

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

const section = (name: string, slot = 'Main') =>
  within(screen.getByRole('region', { name: slot })).getByRole('listitem', { name });
// The open one: the module panel also holds its closed "Discard changes?" question.
const dialog = () => document.querySelector<HTMLElement>('dialog[open]')!;

describe('the section editor', () => {
  it('shows the sections of each slot with their layout and columns', () => {
    mount();
    const main = screen.getByRole('region', { name: 'Main' });
    expect(within(main).getByRole('heading', { name: 'Section 1' })).toBeTruthy();
    expect(within(main).getByText(/Two columns, two thirds and one third/u)).toBeTruthy();
    expect(within(main).getByText('Column 2')).toBeTruthy();
    expect(within(main).getByText('Dates')).toBeTruthy();
    expect(within(main).getByText('Bestsellers, up to 12')).toBeTruthy();
  });

  it('keeps the old slot list for a page that takes no layout', () => {
    const base = layoutPage();
    mount({ ...base, layoutRules: null, draft: { ...base.draft, layout: null } });
    expect(screen.queryByText('Section 1')).toBeNull();
    expect(screen.getByRole('region', { name: 'Main' })).toBeTruthy();
  });

  it('moves a module with Move to…, sending the whole layout and its revision', async () => {
    const next: Layout = {
      hero: [{ ...layoutPage().draft.layout!.hero![0]! }],
      main: [
        {
          ...layoutPage().draft.layout!.main![0]!,
          columns: [{ modules: [SHELF_A, SHELF_B] }, { modules: [] }],
        },
        { ...layoutPage().draft.layout!.main![1]!, columns: [{ modules: [] }] },
      ],
      bottom: [],
    };
    call.mockResolvedValueOnce(ok(withLayout(next)));
    mount();
    const row = section('Section 2');
    fireEvent.click(within(row).getByRole('button', { name: /^More actions for Product shelf/u }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }));
    const target = within(dialog()).getByRole('button', { name: /Main · Section 1 · Column 1/u });
    fireEvent.click(target);
    await waitFor(() => expect(call).toHaveBeenCalled());
    const [method, path, body] = call.mock.calls[0]!;
    expect([method, path]).toEqual(['PUT', LAYOUT_PATH]);
    const sent = body as { layoutRevision: number; layout: Layout };
    expect(sent.layoutRevision).toBe(4);
    expect(sent.layout.main![0]!.columns[0]!.modules).toEqual([SHELF_A, SHELF_B]);
    expect(sent.layout.main![1]!.columns[0]!.modules).toEqual([]);
    expect(
      await screen.findByRole('button', { name: 'Undo', description: /^Undo: Moving/u }),
    ).toBeTruthy();
  });

  it('closes a column the module does not fit, and says why', () => {
    mount();
    const row = section('Section 2');
    fireEvent.click(within(row).getByRole('button', { name: /^More actions for Product shelf/u }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }));
    const narrow = within(dialog()).getByRole('button', { name: /Column 2/u });
    expect((narrow as HTMLButtonElement).disabled).toBe(true);
    expect(narrow.textContent).toContain('Product grids need at least two thirds');
  });

  it('puts a new module into the column it was added to', async () => {
    call.mockResolvedValueOnce(ok(withLayout(layoutPage().draft.layout!)));
    mount();
    const second = within(section('Section 1')).getAllByRole('button', { name: 'Add module' })[1]!;
    fireEvent.click(second);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Banner' }));
    fireEvent.change(within(dialog()).getByLabelText(/^Title/u), { target: { value: 'Eid' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: /^Save|Add/u }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const [method, path, body] = call.mock.calls[0]!;
    expect([method, path]).toEqual(['POST', `storefront/admin/pages/${ID}/slots/main/modules`]);
    expect(body).toMatchObject({
      module: 'banner',
      layoutRevision: 4,
      target: { sectionId: SEC_A, column: 1, index: 0 },
    });
  });

  it('sends the module revision with an edit and the layout revision with a removal', async () => {
    call.mockResolvedValue(ok(withLayout(layoutPage().draft.layout!, 4)));
    mount();
    const row = within(section('Section 2'));
    fireEvent.click(row.getByRole('switch', { name: /^Show Product shelf to buyers/u }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]![2]).toMatchObject({ enabled: false, revision: 1 });
    fireEvent.click(row.getByRole('button', { name: /^More actions for Product shelf/u }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls[1]![1]).toBe(
      `storefront/admin/pages/${ID}/slots/main/modules/${SHELF_B}?layoutRevision=4`,
    );
  });

  it('saves a section setting at once', async () => {
    call.mockResolvedValueOnce(ok(withLayout(layoutPage().draft.layout!)));
    mount();
    const card = within(section('Section 2'));
    fireEvent.click(card.getByRole('button', { name: /^Settings/u }));
    fireEvent.click(within(dialog()).getByRole('radio', { name: 'Tint' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const sent = call.mock.calls[0]![2] as { layout: Layout };
    expect(sent.layout.main![1]!.background).toBe('tint');
    expect(sent.layout.main![1]!.id).toBe(SEC_B);
  });

  it('keeps a section with modules from being removed', () => {
    mount();
    fireEvent.click(
      within(section('Section 2')).getByRole('button', { name: /^Section actions for/u }),
    );
    const item = screen.getByRole('menuitem', { name: /^Remove section/u });
    expect(
      item.getAttribute('aria-disabled') === 'true' || (item as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('takes the last layout change back with Undo, with the layout it had', async () => {
    const original = layoutPage().draft.layout!;
    const changed: Layout = { ...original, main: [original.main![1]!, original.main![0]!] };
    call
      .mockResolvedValueOnce(ok(withLayout(changed)))
      .mockResolvedValueOnce(ok(withLayout(original, 6)));
    mount();
    fireEvent.click(
      within(section('Section 1')).getByRole('button', { name: /^Section actions for/u }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Undo', description: /^Undo: Section change/u }),
    );
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls[1]![2]).toMatchObject({ layoutRevision: 5, layout: original });
  });

  it('offers a reload when another editor changed the layout first', async () => {
    call.mockResolvedValueOnce(refused('storefront.layout-changed'));
    mount();
    fireEvent.click(
      within(section('Section 1')).getByRole('button', { name: /^Section actions for/u }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    expect(await screen.findByText(/layout changed since you opened it/u)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Reload/u })).toBeTruthy();
  });

  it('adds an empty section by layout name', async () => {
    call.mockResolvedValueOnce(ok(withLayout(layoutPage().draft.layout!)));
    mount();
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Main' })).getByRole('button', {
        name: 'Add section',
      }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Three columns' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    const sent = call.mock.calls[0]![2] as { layout: Layout };
    expect(sent.layout.main).toHaveLength(3);
    expect(sent.layout.main![2]!.columns).toHaveLength(3);
    void SEC_HERO;
    void BANNER;
  });

  it('names the Offers main part by where it sits: below the list', () => {
    mount({ ...layoutPage(), templateKey: 'system.offers' });
    expect(screen.getByRole('region', { name: 'Below the list' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Main' })).toBeNull();
  });
});
