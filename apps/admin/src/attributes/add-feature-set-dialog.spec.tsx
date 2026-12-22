// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { expectNoToast, expectToast } from '../../test/toast-spy.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { AddFeatureSetDialog } from './add-feature-set-dialog.tsx';
import type { FeatureSetDetail, MarketLocales } from './types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-000000000001';
const MARKETS: readonly { readonly name: string; readonly locales: MarketLocales }[] = [
  { name: 'AU', locales: { default: 'en-AU', supported: ['en-AU'] } },
  { name: 'ZZ', locales: { default: 'ja-JP', supported: ['ja-JP', 'fa-IR'] } },
];

describe.each(MARKETS)('add an attribute set in market $name', ({ locales }) => {
  const at = locales.default;
  const entry = (code: string, level: 'required' | 'optional', status = 'active') => ({
    code,
    required: level === 'required',
    level,
    isVariantOption: false,
    attributeId: null,
    names: { [at]: code.toUpperCase() },
    dataType: 'text' as const,
    status,
    material: false,
  });
  const source: FeatureSetDetail = {
    id: ID,
    code: 'bakery',
    status: 'active',
    revisionNo: 1,
    names: { [at]: 'Bakery' },
    createdAt: '2026-11-01T00:00:00Z',
    productCount: 2,
    locales,
    groups: [
      {
        groupCode: 'core',
        names: { [at]: 'Basics' },
        attributes: [entry('brand', 'required'), entry('country-of-origin', 'required')],
      },
      // An older group with no name of its own.
      {
        groupCode: 'storage',
        attributes: [entry('shelf', 'required'), entry('old-seal', 'optional', 'archived')],
      },
    ],
  };
  let created: ApiResult<unknown>;
  let read: ApiResult<unknown>;
  const onClose = vi.fn();
  const onCreated = vi.fn();

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    window.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList;
    vi.clearAllMocks();
    created = { ok: true, status: 201, body: { featureSet: { id: ID, code: 'poultry' } } };
    read = { ok: true, status: 200, body: source };
    call.mockImplementation((method) =>
      Promise.resolve((method === 'GET' ? read : created) as ApiResult<never>),
    );
  });
  afterEach(cleanup);

  const show = (reviewed = false) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <AddFeatureSetDialog
          locales={locales}
          sources={[{ id: ID, code: 'bakery', name: 'Bakery' }]}
          reviewed={reviewed}
          csrfToken="csrf"
          onClose={onClose}
          onCreated={onCreated}
        />
      </NextIntlClientProvider>,
    );
  const type = (label: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const submit = (name = 'Add attribute set') =>
    fireEvent.click(screen.getByRole('button', { name }));
  const posted = () => call.mock.calls.filter(([method]) => method === 'POST');
  const pickSource = async () => {
    fireEvent.click(screen.getByRole('radio', { name: /A copy of another set/ }));
    fireEvent.click(screen.getByRole('combobox', { name: /Attribute set to copy/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Bakery/ }));
  };

  it('starts from scratch with only the core group, and opens the new set', async () => {
    show();
    // Nothing on the screen speaks of approval where the Market does not review the catalogue.
    expect(screen.queryByText(/approv/i)).toBeNull();
    expect(screen.queryByLabelText(/Note/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull();
    type(/Name in/, ' Poultry ');
    submit();
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('poultry'));
    expectNoToast('info');
    expect(posted()).toEqual([
      [
        'POST',
        'catalog/admin/feature-sets',
        {
          names: { [at]: 'Poultry' },
          groups: [
            {
              groupCode: 'core',
              names: { [at]: 'Core' },
              attributes: [
                { code: 'brand', level: 'required' },
                { code: 'country-of-origin', level: 'recommended' },
                { code: 'manufacturer', level: 'optional' },
              ],
            },
          ],
        },
        'csrf',
      ],
    ]);
  });

  it('copies the groups, order and levels of a set, and names what it leaves out', async () => {
    show();
    type(/Name in/, 'Poultry');
    type(/^Code/, 'fresh-poultry');
    await pickSource();
    expect(await screen.findByText('Copies 2 groups and 3 attributes.')).toBeTruthy();
    expect(screen.getByText('Adds 1 Core attribute that every new set needs.')).toBeTruthy();
    expect(screen.getByText(/no longer in use: OLD-SEAL/)).toBeTruthy();
    submit();
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(posted()[0]?.[2]).toEqual({
      names: { [at]: 'Poultry' },
      code: 'fresh-poultry',
      groups: [
        {
          groupCode: 'core',
          names: { [at]: 'Basics' },
          attributes: [
            { code: 'brand', level: 'required' },
            { code: 'country-of-origin', level: 'required' },
            // The older core group did not hold it; the API asks for it.
            { code: 'manufacturer', level: 'optional' },
          ],
        },
        {
          groupCode: 'storage',
          names: { [at]: 'storage' },
          attributes: [{ code: 'shelf', level: 'required' }],
        },
      ],
    });
  });

  it('sends nothing without a name, a readable code or a set to copy', () => {
    show();
    fireEvent.click(screen.getByRole('radio', { name: /A copy of another set/ }));
    submit();
    expect(screen.getAllByText('Fill this in.')).toHaveLength(2);
    // A name with no Latin letters makes no code.
    type(/Name in/, '鶏肉');
    submit();
    expect(screen.getAllByText('Fill this in.')).toHaveLength(2);
    type(/^Code/, 'Bad Code');
    submit();
    expect(screen.getByText(/Use lower-case letters/)).toBeTruthy();
    expect(posted()).toEqual([]);
  });

  it('asks for a note where the create waits for approval, and closes on the request', async () => {
    created = { ok: true, status: 202, body: { request: { id: ID, number: 12 } } };
    show(true);
    expect(screen.queryByRole('button', { name: 'Add attribute set' })).toBeNull();
    expect(screen.getByText(/Nothing changes until another admin approves it/)).toBeTruthy();
    type(/Name in/, 'Poultry');
    submit('Send for approval');
    expect(screen.getByText(/Write a note for the reviewers/)).toBeTruthy();
    // It is the last field, out of view on a phone: focus brings it into view.
    expect(document.activeElement).toBe(screen.getByLabelText(/Note for reviewers/));
    expect(posted()).toEqual([]);
    type(/Note for reviewers/, 'New category');
    submit('Send for approval');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posted()[0]?.[2]).toMatchObject({ note: 'New category' });
    expect(onCreated).not.toHaveBeenCalled();
    await expectToast(/^Sent for approval \(SR-12\)/, 'info');
  });

  it.each([
    [409, 'feature-set.code-taken', undefined, 'Another attribute set has this code.'],
    [
      409,
      'system-requests.already-pending',
      { pendingNumber: 7 },
      'This is already waiting for approval (SR-7).',
    ],
    [
      400,
      'validation.failed',
      { fields: [{ path: 'groups', code: 'too-large-for-review' }] },
      /too large to send for approval/,
    ],
    [422, 'feature-set.attribute-not-active', undefined, /could not be added/],
    [503, 'access.unavailable', undefined, /could not reach the server/],
  ])('shows a refused create (%s %s) and keeps the form', async (status, code, details, text) => {
    created = {
      ok: false,
      failure: { status, code, ...(details === undefined ? {} : { details }) },
    };
    show();
    type(/Name in/, 'Poultry');
    submit();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByDisplayValue('Poultry')).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows a claim word on the name', async () => {
    created = {
      ok: false,
      failure: {
        status: 422,
        code: 'attribute.claim-word',
        details: { fields: [{ path: `names.${at}`, code: 'claim-word' }] },
      },
    };
    show();
    type(/Name in/, 'Halal meat');
    submit();
    expect(await screen.findByText(/This text names a certification/)).toBeTruthy();
  });

  it('retries a set it could not read, and will not create until it is read', async () => {
    read = { ok: false, failure: { status: 503, code: 'access.unavailable' } };
    show();
    type(/Name in/, 'Poultry');
    await pickSource();
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Add attribute set' }).disabled,
    ).toBe(true);
    read = { ok: true, status: 200, body: source };
    fireEvent.click(again);
    expect(await screen.findByText(/^Copies/)).toBeTruthy();
  });
});
