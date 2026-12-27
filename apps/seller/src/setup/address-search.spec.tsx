// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AddressForm } from './address-form.tsx';
import { canFill, filled, type FoundAddress } from './address-lookup.ts';
import type { FormDescriptors, MyFile } from './types.ts';

const call = vi.mocked(callApi);
const field = (key: string, required = true) => ({
  key,
  labelKey: `sellers.address.${key}`,
  required,
  maxLength: 120,
});
const descriptors = {
  address: {
    fields: [
      field('line1'),
      field('line2', false),
      field('suburb'),
      field('state'),
      field('postcode'),
    ],
    postcodeField: 'postcode',
    regionField: 'state',
    postcodePattern: '^[0-9]{4}$',
    regions: ['QLD', 'NSW'],
  },
  timezones: { QLD: ['Australia/Brisbane'], NSW: ['Australia/Sydney'] },
} as unknown as FormDescriptors;
const file = {
  version: 3,
  status: 'details-incomplete',
  address: null,
  registeredAddress: null,
  timezone: null,
  zoneOptions: [],
} as unknown as MyFile;
const EXAMPLE: FoundAddress = {
  street: '12 Example Street',
  suburb: 'Underwood',
  region: 'QLD',
  postcode: '4119',
};
const KEPT = {
  line1: '12 Example Street',
  line2: '',
  suburb: 'Underwood',
  state: 'QLD',
  postcode: '4119',
};

/** What the API's search routes answer; `asked` keeps every question. */
const asked: string[] = [];
let search: () => Response | Promise<Response>;
let keep: () => Response | Promise<Response>;
let area: string;

beforeEach(() => {
  vi.clearAllMocks();
  asked.length = 0;
  search = () => Response.json({ places: [EXAMPLE, { ...EXAMPLE, suburb: 'Slacks Creek' }] });
  keep = () => Response.json({ place: EXAMPLE });
  area = 'open';
  call.mockImplementation(async (method, path, body) => {
    if (path.startsWith('shipping/seller-address-search/')) {
      const { q } = body as { q: string };
      asked.push(`${path.split('/').at(-1)} ${q}`);
      const answer = await (path.endsWith('/keep') ? keep() : search());
      return (
        answer.ok
          ? { ok: true, status: 200, body: (await answer.json()) as unknown }
          : { ok: false, failure: { status: answer.status, code: 'x' } }
      ) as never;
    }
    return (
      method === 'GET'
        ? { ok: true, status: 200, body: { answer: area } }
        : {
            ok: true,
            status: 200,
            body: {
              version: 4,
              outsideServiceArea: false,
              timezone: { operatingTimezone: 'Australia/Brisbane', timezoneSource: 'default' },
              zoneOptions: ['Australia/Brisbane'],
            },
          }
    ) as never;
  });
});
afterEach(() => {
  cleanup();
});

const show = (of: MyFile = file, searchOn = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <AddressForm file={of} descriptors={descriptors} csrfToken="t" searchOn={searchOn} />
    </NextIntlClientProvider>,
  );
const box = () => screen.getByRole('combobox', { name: 'Search for your address' });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const pickFirst = async () => {
  type('12 exam');
  fireEvent.click((await screen.findAllByRole('option', { name: /^12 Example Street/ }))[0]!);
};
const value = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label).value;
const UNIT = /^Apartment, suite or unit/;
const typeIn = (label: string | RegExp, text: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
const puts = () => call.mock.calls.filter(([method]) => method === 'PUT');

describe('the address search of the setup', () => {
  it('fills the fields from the picked address, says it in words and saves it', async () => {
    show();
    expect(screen.queryByLabelText('Street address')).toBeNull();
    await pickFirst();
    expect(
      await screen.findByText(/^Filled in: 12 Example Street, Underwood QLD 4119\./),
    ).toBeTruthy();
    expect(asked).toEqual(['streets 12 exam', 'keep 12 Example Street, Underwood QLD 4119']);
    expect(value('Street address')).toBe('12 Example Street');
    expect(value('State or territory')).toBe('QLD');
    expect(await screen.findByText('We take new stores in your area.')).toBeTruthy();
    expect(screen.getByText('Your store time is Brisbane time.')).toBeTruthy();
    save();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/review'));
    expect(puts()[0]![2]).toMatchObject({ address: KEPT, expectedVersion: 3 });
  });

  it('says before the save that we are not in the area yet', async () => {
    area = 'not-yet';
    show();
    await pickFirst();
    expect(await screen.findByText("We're not in your area yet.")).toBeTruthy();
    expect(screen.getByText(/You can still save your details/)).toBeTruthy();
  });

  it('opens the fields for typing by hand, with the focus in the first', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Enter the address myself' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Street address'));
    expect(screen.queryByRole('button', { name: 'Enter the address myself' })).toBeNull();
    expect(asked).toEqual([]);
  });

  it('shows the fields, and so what is missing, when a save is tried first', () => {
    show();
    save();
    expect(screen.getByLabelText('Street address')).toBeTruthy();
  });

  it('shows a saved address in its fields, and no search without one in the panel', () => {
    show({ ...file, address: { ...KEPT, line2: 'Shop 3' } });
    expect(value('Street address')).toBe('12 Example Street');
    cleanup();
    show(file, false);
    expect(screen.queryByRole('combobox', { name: 'Search for your address' })).toBeNull();
    expect(screen.getByLabelText('Street address')).toBeTruthy();
  });

  it('searches once typing stops, from three characters, and not again for the same text', async () => {
    show();
    type('12');
    type('12 e');
    type('12 ex');
    await screen.findAllByRole('option');
    fireEvent.blur(box());
    fireEvent.focus(box());
    await act(() => new Promise((done) => setTimeout(done, 400)));
    expect(asked).toEqual(['streets 12 ex']);
  });

  it('never saves the step on Enter in the search box', () => {
    show();
    type('12 exam');
    expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(false);
    expect(puts()).toEqual([]);
  });

  it('says when nothing is found, when it cannot search and when there were too many', async () => {
    show();
    search = () => Response.json({ places: [] });
    type('nowhere');
    expect(await screen.findByText(/No address found/)).toBeTruthy();
    search = () => new Response('{}', { status: 503 });
    type('nowhere 1');
    expect(await screen.findByText(/can't search addresses right now/)).toBeTruthy();
    search = () => new Response('{}', { status: 429 });
    type('nowhere 2');
    expect(await screen.findByText(/can't search again yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enter the address myself' })).toBeTruthy();
  });

  it('leaves the fields to the seller when the picked address cannot be kept', async () => {
    // Another street came back: not what was picked.
    keep = () => Response.json({ place: { ...EXAMPLE, street: '21 Example Street' } });
    show();
    await pickFirst();
    expect(await screen.findByText(/couldn't fill in this address/)).toBeTruthy();
    expect(value('Street address')).toBe('');
  });

  it('holds a save until the picked address is in the fields', async () => {
    let answer: (response: Response) => void = () => undefined;
    keep = () => new Promise<Response>((done) => (answer = done));
    show();
    await pickFirst();
    await screen.findByText('Filling in the address…');
    fireEvent.submit(document.querySelector('form')!);
    expect(puts()).toEqual([]);
    act(() => answer(Response.json({ place: EXAMPLE })));
    await screen.findByText(/^Filled in/);
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
  });

  it('keeps a unit typed while the picked address is on its way, and asks to check it', async () => {
    let answer: (response: Response) => void = () => undefined;
    keep = () => new Promise<Response>((done) => (answer = done));
    show({ ...file, address: { ...KEPT, line1: '1 Queen Street' } });
    await pickFirst();
    typeIn(UNIT, 'Shop 3');
    act(() => answer(Response.json({ place: EXAMPLE })));
    expect(await screen.findByText(/Check that "Shop 3" is still right/)).toBeTruthy();
    expect(value(UNIT)).toBe('Shop 3');
    expect(value('Street address')).toBe('12 Example Street');
  });

  it('drops a pick that is still on its way when the address is typed by hand', async () => {
    let answer: (response: Response) => void = () => undefined;
    keep = () => new Promise<Response>((done) => (answer = done));
    show({ ...file, address: { ...KEPT, line1: '1 Queen Street' } });
    await pickFirst();
    typeIn('Street address', '7 King Street');
    expect(screen.queryByText('Filling in the address…')).toBeNull();
    await act(async () => {
      answer(Response.json({ place: EXAMPLE }));
      await new Promise((done) => setTimeout(done, 20));
    });
    expect(value('Street address')).toBe('7 King Street');
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
  });

  it('holds the first save when the box has a text nobody picked', async () => {
    show({ ...file, address: { ...KEPT, line1: '1 Queen Street' } });
    type('12 exam');
    save();
    expect(await screen.findByText(/This search didn't fill in an address/)).toBeTruthy();
    expect(document.activeElement).toBe(box());
    expect(router.push).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });

  it('still holds it when only the unit was typed in', async () => {
    show({ ...file, address: { ...KEPT, line1: '1 Queen Street' } });
    type('12 exam');
    typeIn(UNIT, 'Shop 3');
    save();
    expect(await screen.findByText(/This search didn't fill in an address/)).toBeTruthy();
    expect(puts()).toEqual([]);
  });

  it('holds it when the picked address could not be filled in', async () => {
    keep = () => new Response('{}', { status: 503 });
    show({ ...file, address: { ...KEPT, line1: '1 Queen Street' } });
    await pickFirst();
    await screen.findByText(/couldn't fill in this address/);
    save();
    expect(await screen.findByText(/This search didn't fill in an address/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('does not hold a save after the fields were typed in', async () => {
    show({ ...file, address: { ...KEPT, line1: '1 Queen Street' } });
    type('nowhere');
    typeIn('Street address', '7 King Street');
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
  });

  it('searches for the registered address too, apart from the pickup address', async () => {
    show({ ...file, address: { ...KEPT, line1: '1 Queen Street' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Search for your registered address' }), {
      target: { value: '12 exam' },
    });
    fireEvent.click((await screen.findAllByRole('option', { name: /^12 Example Street/ }))[0]!);
    await screen.findByText(/^Filled in/);
    expect(
      screen.getAllByLabelText<HTMLInputElement>('Street address').map((input) => input.value),
    ).toEqual(['1 Queen Street', '12 Example Street']);
  });
});

describe('a found address in the fields of a Market', () => {
  const format = descriptors.address;

  it('keeps the unit line and leaves out a region the Market does not have', () => {
    expect(filled(format, { line2: 'Shop 3' }, { ...EXAMPLE, region: 'WLG' })).toEqual({
      ...KEPT,
      line2: 'Shop 3',
      state: '',
    });
  });

  it('offers no search where the format has no place for the street, suburb or postcode', () => {
    expect(canFill(format)).toBe(true);
    for (const key of ['line1', 'suburb', 'postcode']) {
      const fields = format.fields.filter((one) => one.key !== key);
      expect(canFill({ ...format, fields }), key).toBe(false);
    }
  });
});
