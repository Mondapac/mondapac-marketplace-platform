// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { languageName } from '../shared/intl.ts';
import { areaProblemOf, switchProblemOf } from './errors.ts';
import { ServiceAreaNamesPanel } from './service-area-names-panel.tsx';
import {
  entryLabel,
  historyOf,
  type AreaNames,
  type AreaRow,
  type AreaSwitchRow,
  type AreaSwitches,
} from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const row = (patch: Partial<AreaRow> = {}): AreaRow => ({
  code: 'brisbane',
  region: 'QLD',
  sellerOnboardingEnabled: true,
  deliveryEnabled: true,
  actions: ['edit-names'],
  names: { en: { name: 'Greater Brisbane', configuredName: 'Greater Brisbane', edited: false } },
  ...patch,
});
const data = (areas: readonly AreaRow[] = [row()]): AreaNames => ({
  defaultLanguage: 'en',
  languages: ['en', 'fa', 'ar'],
  areas,
});
const switchRow = (patch: Partial<AreaSwitchRow> = {}): AreaSwitchRow => ({
  code: 'brisbane',
  region: 'QLD',
  sellerOnboardingEnabled: true,
  deliveryEnabled: true,
  version: 3,
  postcodes: ['4000-4179', '4205'],
  postcodeCount: 181,
  sellerCount: 12,
  ...patch,
});
const switchData = (
  areas: readonly AreaSwitchRow[] = [switchRow()],
  canManage = true,
): AreaSwitches => ({ canManage, areas });
const mount = (initial: AreaNames, switches: AreaSwitches | null = switchData()) =>
  render(wrap(<ServiceAreaNamesPanel initial={initial} switches={switches} csrfToken="csrf" />));
const openEditor = () => {
  fireEvent.click(screen.getByRole('button', { name: /^Actions for / }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit names…' }));
};

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('ServiceAreaNamesPanel', () => {
  it('lists every area with its names and marks edited ones', () => {
    mount(
      data([
        row({
          names: {
            en: { name: 'Brisbane City', configuredName: 'Greater Brisbane', edited: true },
            fa: { name: 'بریزبین', configuredName: null, edited: true },
          },
        }),
      ]),
    );
    expect(screen.getAllByText('Brisbane City').length).toBeGreaterThan(0);
    expect(screen.getByText('بریزبین')).toBeTruthy();
    expect(screen.getAllByText('Edited')).toHaveLength(2);
    expect(screen.getByText('brisbane · QLD')).toBeTruthy();
  });

  it('shows the free delivery amount of each area, with the link to change it', () => {
    const areas = data([row(), row({ code: 'logan' })]);
    const amounts = {
      active: true,
      perSeller: false,
      currency: 'JPY',
      defaultMinor: '9900',
      own: { logan: '6000' },
    };
    const panel = (freeDelivery?: typeof amounts) => {
      cleanup();
      render(
        wrap(
          <ServiceAreaNamesPanel
            initial={areas}
            switches={null}
            csrfToken="csrf"
            {...(freeDelivery === undefined ? {} : { freeDelivery })}
          />,
        ),
      );
    };
    const inactive = /Buyers do not get free delivery now/;
    panel(amounts);
    const links = screen.getAllByRole('link', { name: /change the free delivery amount of/ });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/settings/free-delivery/areas',
      '/settings/free-delivery/areas',
    ]);
    expect(links.map((link) => link.parentElement?.textContent)).toEqual([
      expect.stringMatching(/9,900Default$/),
      expect.stringMatching(/6,000Own amount$/),
    ]);
    expect(screen.queryByText(inactive)).toBeNull();
    // Off or waiting, and with an amount for each seller.
    panel({ ...amounts, active: false, perSeller: true });
    expect(screen.getByText(inactive)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Amounts by seller' })).toHaveLength(2);
    // Without the promotions key nothing is said of it.
    panel();
    expect(screen.queryByText('Free delivery from')).toBeNull();
  });

  it('offers Edit names… in the Actions menu only, never as an in-row button', () => {
    mount(data(), switchData(undefined, false));
    expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Greater Brisbane' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Edit names…',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit names…' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('says so when the Market has no service areas', () => {
    mount(data([]));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText(/The service areas of this Market/)).toBeTruthy();
    expect(screen.queryByText(/can see the names but not change/)).toBeNull();
    expect(screen.getByText('No service areas are configured for this Market.')).toBeTruthy();
  });

  it('shows no menu to a viewer and says the names are read-only', () => {
    mount(data([row({ actions: [] })]), switchData(undefined, false));
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();
    expect(screen.getByText(/can see the names but not change/)).toBeTruthy();
  });

  it('drops the Actions column when no row has a known action, and keeps it otherwise', () => {
    const { unmount } = mount(data([row({ actions: [] })]), switchData(undefined, false));
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull();
    unmount();
    mount(data());
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeTruthy();
  });

  it('lays each area out as a stacked card below sm with the menu trigger at the top end', () => {
    mount(data());
    expect(screen.getByRole('table').className).toContain('max-sm:block');
    const tr = screen.getAllByRole('row')[1]!;
    expect(tr.className).toContain('max-sm:relative');
    const trigger = screen.getByRole('button', { name: /^Actions for / });
    expect(trigger.closest('td')!.className).toMatch(/max-sm:absolute.*max-sm:end-2.*max-sm:top-2/);
  });

  it('ignores unknown action ids: a row with none known shows no menu', () => {
    mount(data([row({ actions: ['delete-area', 'rename'] })]), switchData(undefined, false));
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();
  });

  it('works for another Market with other languages and a menu per row that offers edit', () => {
    const other: AreaNames = {
      defaultLanguage: 'ms',
      languages: ['ms', 'en'],
      areas: [
        row({
          code: 'kl',
          region: 'WP',
          names: {
            ms: { name: 'Kuala Lumpur', configuredName: 'Kuala Lumpur', edited: false },
            en: { name: 'KL', configuredName: null, edited: true },
          },
        }),
        row({
          code: 'penang',
          region: null,
          actions: [],
          names: { ms: { name: 'Pulau Pinang', configuredName: 'Pulau Pinang', edited: false } },
        }),
      ],
    };
    mount(other);
    expect(screen.getAllByText('Malay:')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Actions for/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Actions for Kuala Lumpur' })).toBeTruthy();
    expect(screen.getByText('penang')).toBeTruthy();
  });

  it('saves a name in another language and shows it without a reload', async () => {
    const saved = row({
      names: {
        en: { name: 'Greater Brisbane', configuredName: 'Greater Brisbane', edited: false },
        fa: { name: 'بریزبین', configuredName: null, edited: true },
      },
    });
    call.mockResolvedValue({ ok: true, status: 200, body: { area: saved, changed: 1 } });
    mount(data());
    openEditor();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Language'), { target: { value: 'fa' } });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: ' بریزبین ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save names' }));
    await waitFor(() => expect(screen.getByText('بریزبین')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/admin/service-areas/names',
      { areaCode: 'brisbane', names: { fa: 'بریزبین' } },
      'csrf',
    );
  });

  it('asks before Cancel throws away a typed name, and closes at once when nothing changed', () => {
    mount(data());
    openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: /Names of/ })).toBeNull();

    openEditor();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Somewhere' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('dialog', { name: 'Discard your input?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('refuses an empty required name before calling the API', () => {
    mount(data());
    openEditor();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: '  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save names' }));
    expect(within(dialog).getByText(/Enter a name, or restore/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('restores the configured name by sending null', async () => {
    const edited = row({
      names: { en: { name: 'Brisbane City', configuredName: 'Greater Brisbane', edited: true } },
    });
    call.mockResolvedValue({ ok: true, status: 200, body: { area: row(), changed: 1 } });
    mount(data([edited]));
    openEditor();
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore configured name' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save names' }));
    await waitFor(() => expect(screen.queryByText('Edited')).toBeNull());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/admin/service-areas/names',
      { areaCode: 'brisbane', names: { en: null } },
      'csrf',
    );
  });

  it('says why a refused save failed, keeps the dialog open and reads the list again', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 403, code: 'access.denied' } });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: data([row({ actions: [] })]),
    });
    mount(data(), switchData(undefined, false));
    openEditor();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Brisbane' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save names' }));
    await waitFor(() =>
      expect(within(dialog).getByText(/cannot change service area/)).toBeTruthy(),
    );
    await waitFor(() => expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/service-areas'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull());
  });
  it('a 409 refusal keeps the dialog with its error and reads the list again', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict' } });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: data([row()]) });
    mount(data());
    openEditor();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Brisbane' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save names' }));
    await waitFor(() =>
      expect(within(dialog).getByText('Something went wrong. Try again.')).toBeTruthy(),
    );
    await waitFor(() => expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/service-areas'));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('keeps the shown rows when the re-read after a refusal fails', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict' } });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'network' } });
    mount(data());
    openEditor();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Brisbane' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save names' }));
    await waitFor(() => expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/service-areas'));
    expect(screen.getByText('brisbane · QLD')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Actions for / })).toBeTruthy();
  });
});

describe('ServiceAreaNamesPanel switches', () => {
  const signUp = () => screen.getByRole('switch', { name: 'Seller sign-up in Greater Brisbane' });
  const delivery = () => screen.getByRole('switch', { name: 'Delivery in Greater Brisbane' });

  it('shows postcodes, the seller count and both switches with their state in words', () => {
    mount(data(), switchData([switchRow({ deliveryEnabled: false })]));
    expect(screen.getByText('4000\u20134179, 4205')).toBeTruthy();
    expect(screen.getByText('(181 postcodes)')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(signUp().getAttribute('aria-checked')).toBe('true');
    expect(delivery().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('On')).toBeTruthy();
    expect(screen.getByText('Off')).toBeTruthy();
  });

  it('asks before turning delivery off, with the counts, and sends the version once', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        code: 'brisbane',
        sellerOnboardingEnabled: true,
        deliveryEnabled: false,
        version: 4,
        changed: true,
      },
    });
    mount(data());
    fireEvent.click(delivery());
    const dialog = screen.getByRole('dialog', { name: 'Turn off delivery in Greater Brisbane?' });
    expect(within(dialog).getByText('This area has 181 postcodes and 12 sellers.')).toBeTruthy();
    expect(within(dialog).getByText(/asked for your authenticator code/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(delivery().getAttribute('aria-checked')).toBe('false'));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'sellers/admin/service-areas/brisbane/switch',
      { switch: 'delivery', on: false, expectedVersion: 3 },
      'csrf',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('changes nothing when the dialog is cancelled', () => {
    mount(data());
    fireEvent.click(signUp());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(signUp().getAttribute('aria-checked')).toBe('true');
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the switch as it was when the code step is cancelled', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 403, code: 'step-up.cancelled' } });
    mount(data());
    fireEvent.click(signUp());
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(signUp().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
  });

  it('says another person changed the area and reads the switches again on a stale version', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: switchData([switchRow({ sellerOnboardingEnabled: false, version: 4 })]),
    });
    mount(data());
    fireEvent.click(signUp());
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(within(dialog).getByText(/Someone else changed/)).toBeTruthy());
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/service-areas/switches'),
    );
    await waitFor(() => expect(signUp().getAttribute('aria-checked')).toBe('false'));
    // A second try from the open dialog sends the version just read.
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'network' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(call).toHaveBeenNthCalledWith(
        3,
        'PUT',
        'sellers/admin/service-areas/brisbane/switch',
        { switch: 'sellerOnboarding', on: false, expectedVersion: 4 },
        'csrf',
      ),
    );
    // The second stale answer reads again; a failed read keeps what is shown.
    await waitFor(() => expect(call).toHaveBeenCalledTimes(4));
    expect(signUp().getAttribute('aria-checked')).toBe('false');
  });

  it('disables the switches without the manage permission and says why', () => {
    mount(data(), switchData([switchRow()], false));
    expect((signUp() as HTMLButtonElement).disabled).toBe(true);
    expect((delivery() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/needs the service area manage permission/)).toBeTruthy();
  });

  it('still shows the names when the switches could not be read', () => {
    mount(data(), null);
    expect(screen.getByText(/The switches could not be loaded/)).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions for Greater Brisbane' })).toBeTruthy();
  });

  it('works for another Market: the switch of the named area is sent', async () => {
    const other: AreaNames = {
      defaultLanguage: 'ms',
      languages: ['ms'],
      areas: [
        row({
          code: 'kl',
          region: 'WP',
          names: { ms: { name: 'Kuala Lumpur', configuredName: 'Kuala Lumpur', edited: false } },
        }),
      ],
    };
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        code: 'kl',
        sellerOnboardingEnabled: true,
        deliveryEnabled: true,
        version: 2,
        changed: true,
      },
    });
    mount(
      other,
      switchData([
        switchRow({
          code: 'kl',
          region: 'WP',
          deliveryEnabled: false,
          version: 1,
          postcodes: ['50000-60000'],
          postcodeCount: 1,
          sellerCount: 1,
        }),
      ]),
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Delivery in Kuala Lumpur' }));
    const dialog = screen.getByRole('dialog', { name: 'Turn on delivery in Kuala Lumpur?' });
    expect(within(dialog).getByText('This area has 1 postcode and 1 seller.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn on' }));
    await waitFor(() =>
      expect(
        screen
          .getByRole('switch', { name: 'Delivery in Kuala Lumpur' })
          .getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'sellers/admin/service-areas/kl/switch',
      { switch: 'delivery', on: true, expectedVersion: 1 },
      'csrf',
    );
  });
});

describe('History dialog', () => {
  const entry = {
    code: 'brisbane',
    version: 4,
    change: 'switched',
    before: { switch: 'delivery', on: true },
    after: { switch: 'delivery', on: false },
    changedAt: '2026-12-19T01:00:00Z',
    changedBy: 'Sara Admin',
    bySystem: false,
    note: null,
  };

  it('lists the changes of every area and of one area', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        entries: [
          entry,
          { ...entry, version: 1, change: 'seeded', before: null, after: {}, bySystem: true },
        ],
      },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { entries: [] } });
    mount(data());
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    const dialog = screen.getByRole('dialog', { name: 'Service area history' });
    await waitFor(() => expect(within(dialog).getByText('Delivery turned off')).toBeTruthy());
    expect(within(dialog).getByText('Added from configuration')).toBeTruthy();
    expect(within(dialog).getByText(/^System, /)).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/service-areas/history');
    fireEvent.change(within(dialog).getByLabelText('Area'), { target: { value: 'brisbane' } });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('GET', 'sellers/admin/service-areas/history?area=brisbane'),
    );
    await waitFor(() => expect(within(dialog).getByText('No changes yet.')).toBeTruthy());
  });

  it('says so when the history cannot be read', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    mount(data());
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    await waitFor(() => expect(screen.getByText(/history could not be loaded/)).toBeTruthy());
  });
});

describe('helpers', () => {
  it('maps failures to message keys', () => {
    expect(areaProblemOf({ status: 400, code: 'validation.failed' })).toBe('invalid');
    expect(areaProblemOf({ status: 404, code: 'service-area.not-found' })).toBe('not-found');
    expect(areaProblemOf({ status: 403, code: 'whatever' })).toBe('denied');
    expect(areaProblemOf({ status: 0, code: 'network' })).toBe('unavailable');
    expect(areaProblemOf({ status: 500, code: 'x' })).toBe('unknown');
  });

  it('maps switch failures to message keys', () => {
    expect(switchProblemOf({ status: 409, code: 'conflict.stale' })).toBe('stale');
    expect(switchProblemOf({ status: 404, code: 'service-area.not-found' })).toBe('not-found');
    expect(switchProblemOf({ status: 403, code: 'whatever' })).toBe('denied');
    expect(switchProblemOf({ status: 0, code: 'network' })).toBe('unavailable');
    expect(switchProblemOf({ status: 500, code: 'x' })).toBe('unknown');
  });

  it('reads only a well-formed history answer and shows ranges with an en dash', () => {
    expect(historyOf({ entries: 'no' })).toBeNull();
    expect(historyOf({ entries: [{ code: 'a' }] })).toBeNull();
    expect(historyOf({ entries: [] })).toEqual([]);
    expect(entryLabel('4000-4179')).toBe('4000\u20134179');
  });

  it('words a language in English, and falls back to the tag', () => {
    expect(languageName('fa', 'en-AU')).toBe('Persian');
    expect(languageName('???', 'en-AU')).toBe('???');
  });
});
