// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { AreaEditor } from './area-editor.tsx';
import { outlinePath } from './area-outline-preview.tsx';
import { ServiceAreaNamesPanel } from './service-area-names-panel.tsx';
import {
  entriesOf,
  outlineOf,
  problemsOf,
  type AreaCheck,
  type AreaForm,
  type AreaNames,
  type AreaSwitchRow,
} from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

// Two Market fixtures: AU (QLD, four-digit postcodes) and a synthetic one (ZA, seven digits).
const MARKETS = {
  AU: {
    code: 'brisbane',
    name: 'Greater Brisbane',
    region: 'QLD',
    regions: ['NSW', 'QLD'],
    held: ['4000-4009'],
    added: '4000–4009, 4210 - 4215',
    addedEntries: ['4000-4009', '4210-4215'],
    taken: '4005',
  },
  ZZ: {
    code: 'zeta',
    name: 'Zeta City',
    region: 'ZA',
    regions: ['ZA', 'ZB'],
    held: ['1000001-1000002'],
    added: '1000001-1000002\n3000001',
    addedEntries: ['1000001-1000002', '3000001'],
    taken: '1000002',
  },
} as const;

const SQUARE = {
  type: 'MultiPolygon',
  coordinates: [
    [
      [
        [153, -27.5],
        [153.1, -27.5],
        [153.1, -27.4],
        [153, -27.4],
        [153, -27.5],
      ],
    ],
  ],
};

const checkBody = (patch: Partial<AreaCheck> = {}) => ({
  entries: ['4000-4009'],
  postcodeCount: 10,
  problems: [],
  sellerCount: 0,
  shrinks: false,
  movesSellers: false,
  outline: {
    boundary: SQUARE,
    source: { name: 'ABS POA 2021', licence: 'CC BY 4.0', attribution: 'ABS' },
    postalAreas: 3,
    points: 5,
    tooLarge: false,
  },
  ...patch,
});

const formOf = (market: keyof typeof MARKETS, patch: Partial<AreaForm> = {}): AreaForm => {
  const m = MARKETS[market];
  return {
    code: m.code,
    name: m.name,
    region: m.region,
    postcodes: m.held,
    version: 4,
    sellerCount: 2,
    regions: m.regions,
    ...patch,
  };
};
const blank = (market: keyof typeof MARKETS): AreaForm =>
  formOf(market, { code: '', name: '', region: null, postcodes: [], version: 0, sellerCount: 0 });

const mountEditor = (initial: AreaForm) =>
  render(wrap(<AreaEditor initial={initial} csrfToken="csrf" />));

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  call.mockReset();
  push.mockReset();
  refresh.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe.each(['AU', 'ZZ'] as const)('AreaEditor in Market %s', (market) => {
  const m = MARKETS[market];

  it('checks the fields before any call, then Check sends the entries and shows the answer', async () => {
    mountEditor(blank(market));
    expect(screen.getByRole('heading', { name: 'Add area' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check postcodes' }));
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a name.')).toBeTruthy();
    expect(screen.getByText('Choose a region.')).toBeTruthy();
    expect(screen.getByText('Enter at least one postcode or range.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: m.name } });
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: m.region } });
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: checkBody({ problems: [{ entry: m.taken, code: 'taken', area: 'harbour' }] }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check postcodes' }));
    await waitFor(() => expect(screen.getByText(`${m.taken}: already in harbour.`)).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/admin/service-areas/check',
      { name: m.name, region: m.region, postcodes: m.addedEntries, note: null },
      'csrf',
    );
    // With refused entries no outline is drawn; nothing about sellers for a new area.
    expect(screen.queryByRole('img', { name: `Outline of ${m.name}` })).toBeNull();
    expect(screen.queryByText(/Sellers whose area changes/)).toBeNull();
    // A clean answer draws the outline with its source.
    call.mockResolvedValueOnce({ ok: true, status: 200, body: checkBody() });
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.held[0] },
    });
    expect(screen.getByText(/changed since the last check/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check postcodes' }));
    await waitFor(() =>
      expect(screen.getByRole('img', { name: `Outline of ${m.name}` })).toBeTruthy(),
    );
    expect(screen.getByText('Source: ABS POA 2021 (CC BY 4.0).')).toBeTruthy();
    // A change after the check says the answer is out of date and hides it.
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    expect(screen.getByText(/changed since the last check/)).toBeTruthy();
    expect(screen.queryByRole('img', { name: `Outline of ${m.name}` })).toBeNull();
  });

  it('creates the area with its code and goes back to the list', async () => {
    mountEditor(blank(market));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: m.name } });
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: m.code.toUpperCase() } });
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: m.region } });
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 201,
      body: { code: m.code, version: 1, changed: true },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create area' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/service-areas'));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/admin/service-areas',
      { code: m.code, name: m.name, region: m.region, postcodes: m.addedEntries, note: null },
      'csrf',
    );
  });

  it('marks a taken code on its field and keeps the form', async () => {
    mountEditor(blank(market));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: m.name } });
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: m.code } });
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: m.region } });
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'service-area.code-taken' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create area' }));
    await waitFor(() => expect(screen.getByText(/already uses this code/)).toBeTruthy());
    expect(push).not.toHaveBeenCalled();
  });

  it('saves an edit with the version read, the code fixed', async () => {
    mountEditor(formOf(market));
    expect(screen.getByRole('heading', { name: `Edit ${m.name}` })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Code').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: `${m.name} North` } });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: m.code, version: 5, changed: true },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/service-areas'));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `sellers/admin/service-areas/${m.code}`,
      {
        name: `${m.name} North`,
        region: m.region,
        postcodes: [...m.held],
        note: null,
        expectedVersion: 4,
      },
      'csrf',
    );
  });

  it('chooses the fleets of the area and saves them with it (phase 5)', async () => {
    const fleetOptions = [
      { code: 'mondapac_drive', name: 'Mondapac Drive', enabled: true },
      { code: 'uber_direct', name: 'Uber Direct', enabled: false },
    ];
    mountEditor(formOf(market, { fleets: ['mondapac_drive'], fleetOptions }));
    expect(screen.getByRole('heading', { name: 'Fleets serving this area' })).toBeTruthy();
    const drive = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Mondapac Drive' });
    const uber = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Uber Direct (off)' });
    expect(drive.checked).toBe(true);
    expect(uber.checked).toBe(false);
    // An off fleet is marked and says why, but can still be chosen.
    expect(uber.disabled).toBe(false);
    expect(screen.getByText(/Off in the fleet settings/)).toBeTruthy();
    expect(screen.getByText(/Australia Post serves addresses outside/)).toBeTruthy();
    // Clearing every fleet warns that nothing will be booked here, in a live region.
    fireEvent.click(drive);
    expect(screen.getByText(/No fleet is chosen/).closest('[aria-live="polite"]')).toBeTruthy();
    fireEvent.click(uber);
    expect(screen.queryByText(/No fleet is chosen/)).toBeNull();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: m.code, version: 5, changed: true },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/service-areas'));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `sellers/admin/service-areas/${m.code}`,
      {
        name: m.name,
        region: m.region,
        postcodes: [...m.held],
        fleets: ['uber_direct'],
        note: null,
        expectedVersion: 4,
      },
      'csrf',
    );
  });

  it('gives a new area without fleets a plain note, not a warning (phase 5)', () => {
    const fleetOptions = [{ code: 'mondapac_drive', name: 'Mondapac Drive', enabled: true }];
    mountEditor(
      formOf(market, { code: '', name: '', version: 0, postcodes: [], fleets: [], fleetOptions }),
    );
    expect(screen.getByText(/No fleet chosen yet/)).toBeTruthy();
    expect(screen.queryByText(/No fleet is chosen/)).toBeNull();
  });

  it('discards a fleet change with the rest of the form', () => {
    const fleetOptions = [{ code: 'mondapac_drive', name: 'Mondapac Drive', enabled: true }];
    mountEditor(formOf(market, { fleets: [], fleetOptions }));
    const drive = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Mondapac Drive' });
    fireEvent.click(drive);
    expect(drive.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Mondapac Drive' }).checked).toBe(
      false,
    );
  });

  it('says sellers would move after a Check that drops postcodes, and on a refused save', async () => {
    mountEditor(formOf(market));
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: checkBody({ sellerCount: 2, shrinks: true, movesSellers: true, outline: null }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check postcodes' }));
    await waitFor(() => expect(screen.getByText(/up to 2 sellers/)).toBeTruthy());
    expect(screen.getByText(/can't be removed from an area that has sellers yet/)).toBeTruthy();
    // While that answer stands, Save is off.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save area' }).disabled).toBe(
      true,
    );
    expect(screen.getByText(/No outline/)).toBeTruthy();
    expect(call.mock.calls[0]?.[2]).toMatchObject({ code: m.code });

    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.addedEntries[1] },
    });
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 409,
        code: 'service-area.sellers-would-move',
        details: { sellerCount: 2 } as never,
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await waitFor(() =>
      expect(screen.getByText(/removes postcodes from an area with 2 sellers/)).toBeTruthy(),
    );
    expect(push).not.toHaveBeenCalled();
  });

  it('lists the entries a save refused under the postcodes', async () => {
    mountEditor(formOf(market));
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 409,
        code: 'service-area.postcodes-refused',
        details: { problems: [{ entry: m.taken, code: 'region' }] } as never,
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await waitFor(() => expect(screen.getByText(`${m.taken}: outside ${m.region}.`)).toBeTruthy());
    expect(screen.getByText(/Fix the entries listed under Postcodes/)).toBeTruthy();
  });

  it('offers a reload when someone else changed the area', async () => {
    mountEditor(formOf(market));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Other' } });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await waitFor(() => expect(screen.getByText(/changed this area while you were/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('keeps the form when the code step is cancelled', async () => {
    mountEditor(formOf(market));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Other' } });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'step-up.cancelled' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Other');
  });
});

describe('Service areas list with the manage key', () => {
  const names = (): AreaNames => ({
    defaultLanguage: 'en',
    languages: ['en'],
    areas: [
      {
        code: 'brisbane',
        region: 'QLD',
        sellerOnboardingEnabled: true,
        deliveryEnabled: true,
        actions: ['edit-names'],
        names: {
          en: { name: 'Greater Brisbane', configuredName: 'Greater Brisbane', edited: false },
        },
      },
    ],
  });
  const sw = (sellers: number): AreaSwitchRow => ({
    code: 'brisbane',
    region: 'QLD',
    sellerOnboardingEnabled: true,
    deliveryEnabled: true,
    version: 3,
    postcodes: ['4000-4179'],
    postcodeCount: 180,
    sellerCount: sellers,
  });
  const mountList = (sellers: number, canManage = true) =>
    render(
      wrap(
        <ServiceAreaNamesPanel
          initial={names()}
          switches={{ canManage, areas: [sw(sellers)], regions: ['QLD'] }}
          csrfToken="csrf"
        />,
      ),
    );

  it('offers Add area and, per row, Edit area, Edit names and Archive', () => {
    mountList(0);
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));
    expect(push).toHaveBeenCalledWith('/settings/service-areas/new');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Edit area',
      'Edit names…',
      'Archive…',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit area' }));
    expect(push).toHaveBeenCalledWith('/settings/service-areas/brisbane/edit');
  });

  it('shows neither Add area nor the area actions without the manage key', () => {
    mountList(0, false);
    expect(screen.queryByRole('button', { name: 'Add area' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Edit names…',
    ]);
  });

  it('archives an area without sellers with the version read and drops its row', async () => {
    mountList(0);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/180 postcodes and no sellers/)).toBeTruthy();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: 'brisbane', version: 4, changed: true },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive area' }));
    await waitFor(() => expect(screen.queryByText('Greater Brisbane')).toBeNull());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/admin/service-areas/brisbane/archive',
      { expectedVersion: 3, note: null },
      'csrf',
    );
  });

  it('says an area with sellers cannot be archived yet and offers no confirm', () => {
    mountList(12);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/This area has 12 sellers/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Archive area' })).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('area form helpers', () => {
  it('reads the postcode box: commas, new lines, en dashes and spaced hyphens', () => {
    expect(entriesOf(' 4000–4179,4205;\n4210 - 4215  4300 ')).toEqual([
      '4000-4179',
      '4205',
      '4210-4215',
      '4300',
    ]);
    expect(entriesOf(' , \n')).toEqual([]);
  });

  it('keeps only well-formed problems and outlines', () => {
    expect(
      problemsOf([
        { entry: '4005', code: 'taken', area: 'harbour' },
        { entry: '4006', code: 'unknown' },
        { entry: 7, code: 'invalid' },
        null,
      ]),
    ).toEqual([{ entry: '4005', code: 'taken', area: 'harbour' }]);
    expect(problemsOf('nope')).toEqual([]);
    expect(outlineOf(checkBody().outline)?.postalAreas).toBe(3);
    expect(outlineOf({ ...checkBody().outline, boundary: { type: 'Polygon' } })).toBeNull();
    expect(
      outlineOf({
        ...checkBody().outline,
        boundary: { type: 'MultiPolygon', coordinates: [[[['x', 1]]]] },
      }),
    ).toBeNull();
  });

  it('fits the outline into the drawing and closes every ring', () => {
    const path = outlinePath(SQUARE as never, 100, 100);
    expect(path).toMatch(/^M[\d. L]+Z$/);
    const numbers = (path ?? '').match(/[\d.]+/g)!.map(Number);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(100);
    expect(outlinePath({ type: 'MultiPolygon', coordinates: [] })).toBeNull();
  });
});
