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
  NO_SELLER_MOVES,
  problemsOf,
  sellerMovesOf,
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
  sellers: NO_SELLER_MOVES,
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

const mountEditor = (initial: AreaForm, areaNames?: Readonly<Record<string, string>>) =>
  render(
    wrap(
      <AreaEditor
        initial={initial}
        csrfToken="csrf"
        {...(areaNames === undefined ? {} : { areaNames })}
      />,
    ),
  );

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
    // With refused entries no outline is drawn and no seller list is shown.
    expect(screen.queryByRole('img', { name: `Outline of ${m.name}` })).toBeNull();
    expect(screen.queryByText(/changes area/)).toBeNull();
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

  it('lists the sellers a Check moves and asks for a reason before saving (phase 4)', async () => {
    mountEditor(formOf(market), { harbour: 'Harbour City' });
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    expect(screen.queryByLabelText('Reason')).toBeNull();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: checkBody({
        sellerCount: 3,
        shrinks: true,
        movesSellers: true,
        sellers: {
          moveCount: 3,
          moves: [
            { sellerId: 's1', storeName: 'Al Noor Grocer', direction: 'out', otherArea: 'harbour' },
            { sellerId: 's2', storeName: null, direction: 'out', otherArea: null },
          ],
          unplacedCount: 1,
          unplaced: [{ sellerId: 's3', storeName: 'Corner Store' }],
        },
        outline: null,
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check postcodes' }));
    await waitFor(() => expect(screen.getByText(/Saving moves 3 sellers/)).toBeTruthy());
    const moved = screen.getByRole('list', { name: 'Sellers who change area' });
    expect(
      within(moved)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Al Noor Grocer moves to Harbour City.',
      'Unnamed store leaves every area: no area holds their postcode.',
    ]);
    expect(screen.getByText(/^And 1 more\. Each moved seller/)).toBeTruthy();
    const unplaced = screen.getByRole('list', { name: 'Sellers whose postcode is not known yet' });
    expect(within(unplaced).getByText('Corner Store')).toBeTruthy();
    expect(screen.getByText(/No outline/)).toBeTruthy();
    expect(call.mock.calls[0]?.[2]).toMatchObject({ code: m.code });

    // Moves do not block Save; a missing reason does, with a message on the field.
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    expect(screen.getByText('Give a reason: this change moves sellers.')).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: '  Harbour takes the inner suburbs.  ' },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: m.code, version: 5, changed: true },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/service-areas'));
    expect(call.mock.calls[1]?.[2]).toMatchObject({
      postcodes: m.addedEntries,
      note: 'Harbour takes the inner suburbs.',
      expectedVersion: 4,
    });
  });

  it('asks for a reason when a save without a Check is refused for moving sellers', async () => {
    mountEditor(formOf(market));
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.addedEntries[1] },
    });
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 409,
        code: 'service-area.reason-required',
        details: { moveCount: 2 } as never,
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    // The Reason row shows with its message and takes the focus; no red banner over the page.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Reason')));
    expect(screen.getByText('Give a reason: this change moves sellers.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(call.mock.calls[0]?.[2]).toMatchObject({ note: null });
    expect(push).not.toHaveBeenCalled();
  });

  it('says no seller changes area after a clean Check', async () => {
    mountEditor(formOf(market));
    fireEvent.change(screen.getByLabelText('Postcodes and ranges'), {
      target: { value: m.added },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: checkBody() });
    fireEvent.click(screen.getByRole('button', { name: 'Check postcodes' }));
    await waitFor(() => expect(screen.getByText('No seller changes area.')).toBeTruthy());
    expect(screen.queryByLabelText('Reason')).toBeNull();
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

  const archiveCheck = (sellers: unknown, version = 3) => ({
    ok: true as const,
    status: 200,
    body: { code: 'brisbane', version, sellers },
  });

  it('archives an area that moves no seller with the version read and drops its row', async () => {
    mountList(0);
    call.mockResolvedValueOnce(archiveCheck(NO_SELLER_MOVES));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('No seller changes area.')).toBeTruthy());
    expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/service-areas/brisbane/archive-check');
    expect(within(dialog).getByText(/180 postcodes/)).toBeTruthy();
    expect(within(dialog).queryByLabelText('Reason')).toBeNull();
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

  it('lists the sellers an archive moves and needs a reason (phase 4)', async () => {
    mountList(12);
    call.mockResolvedValueOnce(
      archiveCheck({
        moveCount: 12,
        moves: [{ sellerId: 's1', storeName: 'Al Noor Grocer', direction: 'out', otherArea: null }],
        unplacedCount: 0,
        unplaced: [],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    const dialog = screen.getByRole('dialog');
    await waitFor(() =>
      expect(within(dialog).getByText(/Archiving moves 12 sellers/)).toBeTruthy(),
    );
    expect(within(dialog).getByText(/Al Noor Grocer leaves every area/)).toBeTruthy();
    expect(within(dialog).getByText(/^And 11 more\./)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive area' }));
    expect(within(dialog).getByText('Give a reason: archiving moves sellers.')).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'Brisbane split into north and south.' },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: 'brisbane', version: 4, changed: true },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive area' }));
    await waitFor(() => expect(screen.queryByText('Greater Brisbane')).toBeNull());
    expect(call).toHaveBeenLastCalledWith(
      'POST',
      'sellers/admin/service-areas/brisbane/archive',
      { expectedVersion: 3, note: 'Brisbane split into north and south.' },
      'csrf',
    );
  });

  it('offers no confirm when the archive check fails or the area changed', async () => {
    mountList(0);
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 503, code: 'sellers.unavailable' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText(/not available right now/)).toBeTruthy());
    expect(within(dialog).queryByRole('button', { name: 'Archive area' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

    call.mockResolvedValueOnce(archiveCheck(NO_SELLER_MOVES, 9));
    // The changed area makes the list read again.
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { canManage: true, areas: [{ ...sw(0), version: 9 }], regions: ['QLD'] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByText(/Someone else changed/)).toBeTruthy(),
    );
    expect(
      within(screen.getByRole('dialog')).queryByRole('button', { name: 'Archive area' }),
    ).toBeNull();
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

  it('reads the sellers of a Check, keeping only well-formed rows', () => {
    expect(sellerMovesOf(null)).toEqual(NO_SELLER_MOVES);
    expect(
      sellerMovesOf({
        moveCount: 5,
        moves: [
          { sellerId: 'a', storeName: 'A', direction: 'in', otherArea: 'north' },
          { sellerId: 'b', storeName: 'B', direction: 'sideways', otherArea: null },
          { storeName: 'no id', direction: 'out' },
        ],
        unplacedCount: 0,
        unplaced: [{ sellerId: 'c', storeName: 7 }],
      }),
    ).toEqual({
      moveCount: 5,
      moves: [{ sellerId: 'a', storeName: 'A', direction: 'in', otherArea: 'north' }],
      // A count below the rows listed is raised to them.
      unplacedCount: 1,
      unplaced: [{ sellerId: 'c', storeName: null }],
    });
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
