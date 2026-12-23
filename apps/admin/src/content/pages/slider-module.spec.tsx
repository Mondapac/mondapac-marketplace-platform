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
import type { PageDetail } from './page-types.ts';
import { PublishDialog } from './publish-dialog.tsx';
import { sliderInfoOf, type SliderListItem } from './slider-info.ts';
import { ID, page, placement } from './test-data.ts';

// The slider module in the page editor (slider design v5 section 5, PR 1.2): picking one of the
// library, and what its row says. Making and editing a slider comes with its editor (PR 1.3).

const call = vi.mocked(callApi);
const sid = (n: number) => `0190a000-0000-7000-8000-0000000000e${n}`;
const PLACED = '0190a000-0000-7000-8000-0000000000f1';

const item = (n: number, over: Partial<SliderListItem> = {}): SliderListItem => ({
  id: sid(n),
  name: `Slider ${n}`,
  view: 'hero',
  status: 'published',
  slides: { total: 6, live: 4 },
  ...over,
});
const LIBRARY = [
  item(1, { name: 'Home top' }),
  item(2, { name: 'Eid', status: 'draft', slides: { total: 1, live: 0 } }),
  item(3, { name: 'Summer', status: 'paused', slides: { total: 3, live: 0 } }),
];

/** The page with Slider allowed in the main area; `held` sits there, on the site when `onSite`. */
const withSlider = (
  held: string | null = null,
  { enabled = true, onSite = false } = {},
): PageDetail => {
  const base = page();
  const entry = (on: boolean) =>
    held === null
      ? []
      : [placement({ id: PLACED, module: 'slider', enabled: on, config: { sliderId: held } })];
  return {
    ...base,
    slots: base.slots.map((slot) =>
      slot.key === 'main' ? { ...slot, modules: [...slot.modules, 'slider'] } : slot,
    ),
    draft: { ...base.draft, placements: { ...base.draft.placements, main: entry(enabled) } },
    published: { versionNo: 2, placements: { main: onSite ? entry(true) : [] } },
  };
};
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const mount = (detail: PageDetail, read = true) =>
  render(
    wrap(
      <PageContent
        page={detail}
        canEdit
        canReadSlides={read}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />,
    ),
  );
const main = () => screen.getByRole('region', { name: 'Main' });
const openPicker = async () => {
  fireEvent.click(within(main()).getByRole('button', { name: 'Add module' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Slider' }));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockResolvedValue(ok({ items: LIBRARY }));
});
afterEach(cleanup);

describe('why buyers see nothing of a slider', () => {
  it.each([
    [item(1), null],
    [item(1, { status: 'changed' }), null],
    [item(1, { status: 'draft' }), 'draft'],
    [item(1, { status: 'paused' }), 'paused'],
    [item(1, { slides: { total: 3, live: 0 } }), 'empty'],
  ])('%#', (row, reason) => {
    expect(sliderInfoOf(row).reason).toBe(reason);
  });
});

describe('Add module › Slider', () => {
  it('is offered with the slide read key, where the template takes a slider', () => {
    mount(withSlider(), false);
    fireEvent.click(within(main()).getByRole('button', { name: 'Add module' }));
    expect(screen.queryByRole('menuitem', { name: 'Slider' })).toBeNull();
    cleanup();
    mount(page());
    fireEvent.click(within(main()).getByRole('button', { name: 'Add module' }));
    expect(screen.queryByRole('menuitem', { name: 'Slider' })).toBeNull();
  });

  it('lists the library with its state and places the chosen one', async () => {
    mount(withSlider());
    const dialog = await openPicker();
    await within(dialog).findByLabelText(/^Home top · Published/u);
    expect(dialog.textContent).toContain('Hero, 6 slides, 4 live now');
    expect(dialog.textContent).toContain('Hero, 1 slide, 0 live now · Not shown: draft');
    const add = within(dialog).getByRole('button', { name: 'Add slider' });
    expect(add).toHaveProperty('disabled', true);
    fireEvent.click(within(dialog).getByLabelText(/^Home top/u));
    call.mockResolvedValueOnce(ok(withSlider(sid(1))));
    fireEvent.click(add);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `storefront/admin/pages/${ID}/slots/main/modules`,
        { module: 'slider', config: { sliderId: sid(1) } },
        'csrf-1',
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await within(main()).findByText('Home top')).toBeTruthy();
  });

  it('does not offer a slider that is on the page already', async () => {
    mount(withSlider(sid(1)));
    const dialog = await openPicker();
    expect(await within(dialog).findByLabelText(/^Home top/u)).toHaveProperty('disabled', true);
    expect(dialog.textContent).toContain('On this page already');
  });

  it('says why the API refused, and a failed read can be tried again', async () => {
    mount(withSlider());
    call.mockResolvedValueOnce({ ok: false, failure: { status: 503, code: 'network' } });
    const dialog = await openPicker();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Try again' }));
    fireEvent.click(await within(dialog).findByLabelText(/^Eid/u));
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'storefront.page-sliders-full' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add slider' }));
    expect(await within(dialog).findByText(/holds at most 6/u)).toBeTruthy();
  });
});

describe('the row of a slider', () => {
  it('says its name, slides and state, and opens its editor from More', async () => {
    mount(withSlider(sid(1)));
    expect(await within(main()).findByText('Home top')).toBeTruthy();
    expect(main().textContent).toContain('Hero, 6 slides, 4 live now');
    expect(within(main()).getByText('Published')).toBeTruthy();
    expect(within(main()).getByRole('switch', { name: 'Shown on this page' })).toBeTruthy();
    fireEvent.click(within(main()).getByRole('button', { name: /^More/u }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit slides' }));
    expect(router.push).toHaveBeenCalledWith(`/content/sliders/${sid(1)}`);
    expect(within(main()).queryByRole('button', { name: /^Edit/u })).toBeNull();
  });

  it('says why buyers see nothing', async () => {
    mount(withSlider(sid(2)));
    expect(await within(main()).findByText('Not shown: draft, not published yet')).toBeTruthy();
    cleanup();
    mount(withSlider(sid(9)));
    expect(await within(main()).findByText('Not shown: this slider no longer exists')).toBeTruthy();
  });

  it('says a switched-off slider buyers still have goes with the next publish', async () => {
    mount(withSlider(sid(1), { enabled: false, onSite: true }));
    expect(await within(main()).findByText('Hidden after you publish')).toBeTruthy();
    cleanup();
    mount(withSlider(sid(1), { enabled: false }));
    await within(main()).findByText('Home top');
    expect(within(main()).queryByText('Hidden after you publish')).toBeNull();
  });
});

describe('Publish', () => {
  it('names the sliders and says which show nothing', async () => {
    render(
      wrap(
        <PublishDialog
          page={withSlider(sid(2))}
          csrfToken="csrf-1"
          showcases={{ read: false, publish: false, sliders: true }}
          zone="Australia/Brisbane"
          onClose={() => undefined}
        />,
      ),
    );
    expect(
      await screen.findByText(/Slider “Eid”: buyers will see nothing there. It is a draft/u),
    ).toBeTruthy();
  });
});
