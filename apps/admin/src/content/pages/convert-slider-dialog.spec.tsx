// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ConvertToSliderDialog } from './convert-slider-dialog.tsx';
import { isTilesRow, lostLinks, sliderNameOf } from './convert-tiles.ts';
import type { PageDetail, Placement } from './page-types.ts';

// One body for both sides: the API spec creates a slider from this same file (test/fixtures).
const createBody = JSON.parse(
  readFileSync(join(process.cwd(), '../../test/fixtures/tiles-slider-create-body.json'), 'utf8'),
) as { name: string; start: { tiles: Record<string, unknown> } };

const call = vi.mocked(callApi);
const SLIDER = '0190a000-0000-7000-8000-0000000000b1';
const tiles: Placement = {
  id: 'tiles-1',
  module: 'tiles',
  enabled: true,
  config: createBody.start.tiles,
};
const other: Placement = { id: 'other-1', module: 'banner', enabled: true, config: {} };
const sliderModule = (n: number): Placement => ({
  id: `slider-${n}`,
  module: 'slider',
  enabled: true,
  config: { sliderId: `0190a000-0000-7000-8000-00000000000${n}` },
});
const pageWith = (main: readonly Placement[]) =>
  ({
    id: 'p1',
    title: 'Home',
    slots: [],
    draft: { versionNo: 1, placements: { main }, settings: null, updatedAt: null },
  }) as unknown as PageDetail;
const NEW_PLACEMENT: Placement = {
  id: 'new-1',
  module: 'slider',
  enabled: true,
  config: { sliderId: SLIDER },
};
const made = (targets: readonly unknown[]) => ({
  ok: true as const,
  status: 201,
  body: {
    id: SLIDER,
    draft: { document: { slides: targets.map((target, n) => ({ id: `s${n}`, target })) } },
  },
});

function Harness({
  run,
  start = [tiles, other],
  placement = tiles,
}: {
  readonly run: ReturnType<typeof vi.fn>;
  readonly start?: readonly Placement[];
  readonly placement?: Placement;
}) {
  const [page, setPage] = useState(pageWith(start));
  return (
    <ConvertToSliderDialog
      page={page}
      pageRef="p1"
      slot="main"
      placement={placement}
      moduleName="Tiles"
      csrfToken="t"
      command={{ run, pending: false, problem: null, reset: vi.fn() } as never}
      onPage={setPage}
      onClose={vi.fn()}
    />
  );
}

function mount(run: ReturnType<typeof vi.fn>, start?: readonly Placement[], placement?: Placement) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Harness
        run={run}
        {...(start === undefined ? {} : { start })}
        {...(placement === undefined ? {} : { placement })}
      />
    </NextIntlClientProvider>,
  );
}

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

describe('convert a Tiles row to a slider', () => {
  it('makes the slider from the tiles, puts it in their place, removes them and opens it', async () => {
    call.mockResolvedValueOnce(
      made([
        { kind: 'seller', id: 'x' },
        { kind: 'site-page', key: 'deals' },
      ]),
    );
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([tiles, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, tiles]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/sliders/${SLIDER}`));
    // The body is the fixture the API spec takes.
    expect(call).toHaveBeenCalledWith('POST', 'storefront/admin/sliders', createBody, 't');
    expect(run.mock.calls).toEqual([
      [
        'POST',
        'storefront/admin/pages/p1/slots/main/modules',
        { module: 'slider', config: { sliderId: SLIDER }, enabled: true },
      ],
      [
        'PUT',
        'storefront/admin/pages/p1/slots/main/order',
        { placementIds: ['new-1', 'other-1', 'tiles-1'] },
      ],
      ['DELETE', 'storefront/admin/pages/p1/slots/main/modules/tiles-1'],
    ]);
  });

  it('keeps a row the admin turned off switched off as a slider', async () => {
    call.mockResolvedValueOnce(
      made([
        { kind: 'seller', id: 'x' },
        { kind: 'brand', id: 'y' },
      ]),
    );
    const off = { ...tiles, enabled: false };
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([off, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, off]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run, [off, other], off);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(run.mock.calls[0]?.[2]).toEqual({
      module: 'slider',
      config: { sliderId: SLIDER },
      enabled: false,
    });
  });

  it('says how many cards lost their link before it opens the slider', async () => {
    call.mockResolvedValueOnce(made([{ kind: 'seller', id: 'x' }, null]));
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([tiles, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, tiles]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText(/1 card opens nothing/u)).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Slider added' })).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open the slider' }));
    expect(router.push).toHaveBeenCalledWith(`/content/sliders/${SLIDER}`);
  });

  it('carries on from the step that failed and never makes a second slider', async () => {
    call.mockResolvedValueOnce(
      made([
        { kind: 'seller', id: 'x' },
        { kind: 'brand', id: 'y' },
      ]),
    );
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, problem: { code: 'storefront.conflict' } })
      .mockResolvedValueOnce({ ok: true, page: pageWith([tiles, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, tiles]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText(/could not be added to the page/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('says nothing changed when the slider could not be made', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 422, code: 'validation.failed' },
    } as never);
    const run = vi.fn();
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText('The slider could not be made. Nothing changed.')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
  });

  it('says a row of two tiles needs one more card before the slider is published', () => {
    mount(vi.fn());
    expect(screen.getByText(/These tiles make 2 cards/u)).toBeTruthy();
  });

  it('keeps the tiles on a page that holds six sliders already', () => {
    mount(vi.fn(), [tiles, ...[1, 2, 3, 4, 5, 6].map(sliderModule)]);
    expect(screen.getByText(/already holds 6 sliders/u)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Convert' }).disabled).toBe(true);
  });
});

describe('what converts', () => {
  it('takes a Tiles row only, never the grid or another module', () => {
    expect(isTilesRow(tiles)).toBe(true);
    expect(isTilesRow({ module: 'tiles', config: { items: [] } })).toBe(true);
    expect(isTilesRow({ module: 'tiles', config: { view: 'grid', items: [] } })).toBe(false);
    expect(isTilesRow({ module: 'banner', config: {} })).toBe(false);
  });

  it('counts the tiles with a link whose card opens nothing', () => {
    expect(lostLinks(tiles, [{ target: null }, { target: null }])).toBe(2);
    expect(lostLinks(tiles, [{ target: { kind: 'seller' } }, { target: null }])).toBe(1);
  });

  it('names the slider after the page and the module, at most 80 characters', () => {
    expect(sliderNameOf('Home', 'Tiles')).toBe('Home: Tiles');
    expect([...sliderNameOf('x'.repeat(90), 'Tiles')]).toHaveLength(80);
  });
});
