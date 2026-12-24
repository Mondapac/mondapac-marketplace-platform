// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/content/sliders',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { SliderGates, SliderList } from './slider-types.ts';
import { SlidersList } from './sliders-list.tsx';
import { DOCUMENT, LIST, uuid, viewOf } from '../../../test/sliders-data.ts';
import { sliderFileText } from './slider-file.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body }) as never;
const ALL: SliderGates = {
  canEdit: true,
  canPause: true,
  canPublish: true,
  canPickStores: true,
  canPickBrands: true,
  canPickPromotions: true,
  canPreviewPage: true,
};

function mount(list: SliderList = LIST, gates: Partial<SliderGates> = {}) {
  page = list;
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SlidersList
        list={list}
        gates={{ ...ALL, ...gates }}
        csrfToken="c1"
        zone="Australia/Brisbane"
        paging="pages"
        accountId="acc-1"
        marketId="AU"
      />
    </NextIntlClientProvider>,
  );
}
const dialog = () => within(screen.getByRole('dialog'));
const menuOf = async (slider: string) =>
  fireEvent.click((await screen.findAllByRole('button', { name: `Actions for ${slider}` }))[0]!);
const act = async (slider: string, item: string) => {
  await menuOf(slider);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const STATS = {
  from: '2026-12-17',
  to: '2026-12-23',
  truncated: false,
  sliders: [
    {
      sliderId: uuid(700),
      impressions: 18420,
      clicks: 571,
      phone: { impressions: 12000, clicks: 400 },
      desktop: { impressions: 6420, clicks: 171 },
      slides: [],
      days: [],
    },
  ],
};
const items = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  stats = ok({ ...STATS, sliders: [] });
  page = LIST;
  call.mockImplementation((method, path) => {
    const at = String(path);
    if (method === 'GET' && at.startsWith('storefront/admin/sliders/list')) {
      return Promise.resolve(
        ok({
          items: page.items,
          total: page.items.length,
          page: 1,
          pageSize: 25,
          paging: 'pages',
          hasNext: false,
          view: 'all',
        }),
      );
    }
    if (method === 'GET' && at.startsWith('storefront/admin/sliders/counts')) {
      return Promise.resolve(ok({ counts: { all: page.items.length, live: 2 } }));
    }
    if (method === 'GET' && at.startsWith('engagement/admin/slider-stats')) {
      return Promise.resolve(stats);
    }
    if (method === 'GET' && !at.startsWith('storefront/admin/sliders/')) {
      return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } } as never);
    }
    return Promise.resolve(ok(viewOf({ id: uuid(9) })));
  });
});
/** The rows the list route answers; `mount` sets it. */
let page: SliderList = LIST;
/** The answer of the list's read of its numbers (stats 4.1). */
let stats: Awaited<ReturnType<typeof callApi>>;
/** The calls of the actions, without the reads of the list itself. */
const commands = () =>
  call.mock.calls.filter(
    ([method, path]) =>
      !(method === 'GET' && !/^storefront\/admin\/sliders\/[0-9a-f-]{36}$/u.test(String(path))),
  );
afterEach(cleanup);

describe('the sliders list (super list, PR 3.1)', () => {
  it('shows each slider with its live slides, state and last change, from the list route', async () => {
    mount();
    const link = (await screen.findAllByRole('link', { name: 'Home top' }))[0]!;
    expect(link.getAttribute('href')).toBe(`/content/sliders/${uuid(700)}`);
    expect(screen.getAllByText('1 of 4 live').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unpublished changes').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/23 Dec.*, John$/u).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Waiting for approval').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2 need attention').length).toBeGreaterThan(0);
    const paths = call.mock.calls.map(([, path]) => String(path));
    expect(paths.some((path) => path.startsWith('storefront/admin/sliders/list?'))).toBe(true);
    expect(paths.some((path) => path.startsWith('storefront/admin/sliders/counts'))).toBe(true);
  });

  it('opens the Schedule from the title row', async () => {
    mount();
    await screen.findAllByRole('link', { name: 'Home top' });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(router.push).toHaveBeenCalledWith('/content/sliders/schedule');
  });

  it('shows the views and click rate of the last 7 days, read once for the whole list', async () => {
    stats = ok(STATS);
    mount();
    await waitFor(() => expect(screen.getAllByText('18,420').length).toBeGreaterThan(0));
    expect(screen.getAllByText('3.1%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Times shown, 7 days').length).toBeGreaterThan(0);
    const reads = call.mock.calls.filter(([, path]) =>
      String(path).startsWith('engagement/admin/slider-stats'),
    );
    expect(reads).toHaveLength(1);
    expect(reads[0]![0]).toBe('GET');
    expect(reads[0]![1]).toMatch(
      new RegExp(
        `^engagement/admin/slider-stats\\?ids=${uuid(700)}%2C.*&from=\\d{4}-\\d{2}-\\d{2}&to=`,
      ),
    );
  });

  it('says so in each row when the numbers could not be read', async () => {
    stats = { ok: false, status: 503, body: {} } as never;
    mount();
    await waitFor(() =>
      expect(screen.getAllByText('Not loaded').length).toBeGreaterThanOrEqual(
        LIST.items.length * 2,
      ),
    );
  });

  it('makes a slider and opens it, once however often the button is pressed', async () => {
    mount();
    await screen.findAllByRole('link', { name: 'Home top' });
    fireEvent.click(screen.getByRole('button', { name: 'Create slider' }));
    const confirm = dialog().getByRole('button', { name: 'Create slider' });
    fireEvent.click(confirm);
    expect(dialog().getByText('This field is required.')).toBeTruthy();
    fireEvent.change(dialog().getByLabelText('Name'), { target: { value: ' Eid ' } });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/sliders/${uuid(9)}`));
    expect(commands()).toEqual([
      ['POST', 'storefront/admin/sliders', { name: 'Eid', start: { kind: 'empty' } }, 'c1'],
    ]);
  });

  it('saves a slider as a file for another Market, from its latest draft', async () => {
    const saved: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      saved.push(blob);
      return 'blob:slider';
    });
    URL.revokeObjectURL = vi.fn();
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mount(LIST, { canEdit: false, canPause: false, canPublish: false });
    await act('Home top', 'Copy to another Market…');
    expect(dialog().getByText(/one Market at a time/u)).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Save slider file' }));
    await waitFor(() => expect(clicked).toHaveBeenCalled());
    expect(commands()).toEqual([['GET', `storefront/admin/sliders/${uuid(700)}`]]);
    expect(JSON.parse(await saved[0]!.text())).toMatchObject({
      format: 'mondapac-slider',
      name: 'Home top',
      document: DOCUMENT,
    });
    clicked.mockRestore();
  });

  it('makes a slider from a slider file, and refuses a file that is not one', async () => {
    mount();
    await screen.findAllByRole('link', { name: 'Home top' });
    fireEvent.click(screen.getByRole('button', { name: 'Create slider' }));
    fireEvent.click(dialog().getByRole('radio', { name: /From a slider file/u }));
    const input = () => dialog().getByLabelText(/Choose (a|another) slider file/u);
    const choose = (text: string) =>
      fireEvent.change(input(), {
        target: { files: [new File([text], 'home.slider.json', { type: 'application/json' })] },
      });
    choose('{"format":"other"}');
    await waitFor(() => expect(dialog().getByText(/This is not a slider file/u)).toBeTruthy());
    choose(sliderFileText({ name: 'Home top', document: DOCUMENT }));
    await waitFor(() => expect(dialog().getByText(/^Home top: 4 slides/u)).toBeTruthy());
    expect(dialog().getByLabelText<HTMLInputElement>('Name').value).toBe('Home top');
    fireEvent.click(dialog().getByRole('button', { name: 'Create slider' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/sliders/${uuid(9)}`));
    expect(commands()).toEqual([
      [
        'POST',
        'storefront/admin/sliders',
        { name: 'Home top', start: { kind: 'file', document: DOCUMENT } },
        'c1',
      ],
    ]);
  });

  it('asks for a file first, and shows a refusal of the file under the file, not the name', async () => {
    mount();
    await screen.findAllByRole('link', { name: 'Home top' });
    fireEvent.click(screen.getByRole('button', { name: 'Create slider' }));
    fireEvent.click(dialog().getByRole('radio', { name: /From a slider file/u }));
    fireEvent.change(dialog().getByLabelText('Name'), { target: { value: 'Eid' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Create slider' }));
    expect(dialog().getByRole('alert').textContent).toBe('Choose a slider file.');
    expect(commands()).toEqual([]);

    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'start.document.slides[0].style', code: 'format' }] },
      },
    } as never);
    fireEvent.change(dialog().getByLabelText(/Choose a slider file/u), {
      target: {
        files: [new File([sliderFileText({ name: 'X', document: DOCUMENT })], 'x.slider.json')],
      },
    });
    await waitFor(() => expect(dialog().getByText(/^X: 4 slides/u)).toBeTruthy());
    fireEvent.click(dialog().getByRole('button', { name: 'Create slider' }));
    await waitFor(() =>
      expect(dialog().getByRole('alert').textContent).toMatch(
        /This slider file cannot be used here/u,
      ),
    );
    expect(dialog().getByLabelText('Name').getAttribute('aria-invalid')).not.toBe('true');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('copies a slider under a name that fits', async () => {
    const [first] = LIST.items;
    mount({ ...LIST, items: [{ ...first!, name: 'x'.repeat(80) }] });
    await act('x'.repeat(80), 'Make a copy…');
    fireEvent.click(dialog().getByRole('button', { name: 'Make a copy' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(commands()[0]![2]).toEqual({
      name: `Copy of ${'x'.repeat(72)}`,
      start: { kind: 'copy', sliderId: uuid(700) },
    });
  });

  it('pauses a slider on the site and only then lets it be archived; the list is read again', async () => {
    mount();
    await menuOf('Home top');
    expect(screen.getByRole('menuitem', { name: /Archive/u }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause…' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Pause slider' }));
    await expectToast('Slider paused.');
    await act('Ramadan 2026', 'Archive…');
    fireEvent.click(dialog().getByRole('button', { name: 'Archive slider' }));
    await expectToast('Slider archived.');
    expect(commands().map(([, path, body]) => [path, body])).toEqual([
      [`storefront/admin/sliders/${uuid(700)}/pause`, {}],
      [`storefront/admin/sliders/${uuid(703)}/archive`, { expectedVersion: 4 }],
    ]);
    expect(router.refresh).toHaveBeenCalledTimes(2);
    const reads = call.mock.calls.filter(([, path]) =>
      String(path).startsWith('storefront/admin/sliders/list?'),
    );
    expect(reads.length).toBeGreaterThan(1);
  });

  it('offers each action only with its own key', async () => {
    mount(LIST, { canEdit: false, canPublish: false });
    await menuOf('Home top');
    expect(screen.queryByRole('button', { name: 'Create slider' })).toBeNull();
    expect(items()).toEqual(['View', 'Copy to another Market…', 'Pause…']);
    cleanup();
    mount(LIST, { canPause: false, canPublish: false });
    await menuOf('Ramadan 2026');
    expect(items()).toEqual([
      'Edit',
      'Make a copy…',
      'Rename…',
      'Copy to another Market…',
      'Archive…',
    ]);
  });

  it('says why no other slider can be added', async () => {
    mount({ ...LIST, limits: { sliders: 4 } });
    await screen.findAllByRole('link', { name: 'Home top' });
    expect(screen.getByText(/You have 4 sliders, the most allowed/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create slider' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('pauses the ticked live sliders one by one, and archives only those not live', async () => {
    mount();
    await screen.findAllByRole('link', { name: 'Home top' });
    for (const name of ['Home top', 'Dairy stores', 'Ramadan 2026']) {
      fireEvent.click(screen.getAllByRole('checkbox', { name: `Select ${name}` })[0]!);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause…' }));
    expect(dialog().getByText('Pause 1 slider?')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Pause now' }));
    await waitFor(() => expect(dialog().getByText('1 slider was changed.')).toBeTruthy());
    fireEvent.click(dialog().getByRole('button', { name: 'Close' }));
    // The list is read again after a change, and the ticks go with it.
    cleanup();
    mount();
    await screen.findAllByRole('link', { name: 'Home top' });
    for (const name of ['Home top', 'Dairy stores', 'Ramadan 2026']) {
      fireEvent.click(screen.getAllByRole('checkbox', { name: `Select ${name}` })[0]!);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    expect(dialog().getByText('Archive 2 sliders?')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Archive now' }));
    await waitFor(() => expect(dialog().getByText('2 sliders were changed.')).toBeTruthy());
    expect(commands().map(([, path, body]) => [path, body])).toEqual([
      [`storefront/admin/sliders/${uuid(700)}/pause`, {}],
      [`storefront/admin/sliders/${uuid(702)}/archive`, { expectedVersion: 5 }],
      [`storefront/admin/sliders/${uuid(703)}/archive`, { expectedVersion: 4 }],
    ]);
  });
});
