// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { CertificateSummary } from '../certificates/types.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { badgeChoicesOf, badgeErrorOf, badgesToEarnOf } from './offer-badges-logic.ts';
import { OfferBadges } from './offer-badges.tsx';
import type { OfferTag } from './types.ts';
import { agree } from '../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const NAMES = { halal: 'Halal', kosher: 'Kosher' };

function mount(
  props: Partial<{
    tags: readonly OfferTag[];
    choices: readonly { typeCode: string; name: string }[];
    toEarn: readonly { typeCode: string; name: string; selfDeclared: boolean }[];
    canEdit: boolean;
    unavailable: boolean;
    names: Record<string, string>;
    waitingTypes: readonly string[] | null;
  }> = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <OfferBadges
        offerId="o1"
        csrfToken="csrf"
        tags={props.tags ?? []}
        choices={props.choices ?? [{ typeCode: 'halal', name: 'Halal' }]}
        toEarn={props.toEarn ?? []}
        names={props.names ?? NAMES}
        unavailable={props.unavailable ?? false}
        waitingTypes={props.waitingTypes ?? null}
        canEdit={props.canEdit ?? true}
      />
    </NextIntlClientProvider>,
  );
}

const tag = (status: string, typeCode = 'halal'): OfferTag => ({
  typeCode,
  status,
  basis: null,
  reasonCode: null,
});

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('OfferBadges', () => {
  it('shows a badge waiting for our check up front and holds the buttons', () => {
    mount({ waitingTypes: ['halal'] });
    expect(screen.getByText(/waiting for our check\. You can add or remove/)).toBeTruthy();
    expect(screen.getByText('Halal')).toBeTruthy();
    expect(screen.getAllByText('Waiting for our check').length).toBe(1);
    expect(screen.queryByText('This offer carries no badge.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add the Halal badge' })).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('says a change waits even when it asks for no badge', () => {
    mount({ waitingTypes: [], tags: [tag('active')] });
    expect(screen.getByText(/waiting for our check\. You can add or remove/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove the Halal badge' })).toBeNull();
  });

  it('says the certificates could not be loaded, not that one is needed, and offers a retry', () => {
    mount({ unavailable: true, choices: [] });
    expect(screen.getByText(/couldn't load your certificates/)).toBeTruthy();
    expect(screen.queryByText(/you need an approved certificate/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe('/offers/o1');
  });

  it('names a carried badge with a capital when the type names did not load', () => {
    mount({ tags: [tag('active')], choices: [], names: {}, unavailable: true });
    expect(screen.getByText('Halal')).toBeTruthy();
    expect(screen.queryByText('halal')).toBeNull();
  });

  it('adds the Halal badge a seller with an approved certificate asks for', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: { applied: true, status: 'active' } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add the Halal badge' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'catalog/seller/offers/o1/tags',
        { typeCode: 'halal' },
        'csrf',
      ),
    );
    expect(await screen.findByText('The badge is on the offer.')).toBeTruthy();
  });

  it('says a held badge waits for our check', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: { applied: false, status: 'held' } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add the Halal badge' }));
    expect(await screen.findByText(/waiting for our check/)).toBeTruthy();
  });

  it('shows a refusal in words', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 422, code: 'claim.tag-not-allowed' },
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add the Halal badge' }));
    expect(await screen.findByText(/no approved certificate of this type/)).toBeTruthy();
  });

  it('removes an active badge and sells a suspended one without it', async () => {
    call.mockResolvedValue({ ok: true, status: 204, body: null });
    mount({ tags: [tag('active'), tag('suspended', 'kosher')], choices: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Remove the Halal badge' }));
    await agree('Remove badge');
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'DELETE',
        'catalog/seller/offers/o1/tags/halal',
        undefined,
        'csrf',
      ),
    );
    await screen.findByText('The badge is off the offer.');
    fireEvent.click(screen.getByRole('button', { name: 'Sell without the Kosher badge' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'catalog/seller/offers/o1/tags/kosher/sell-without-badge',
        { confirmSellWithoutBadge: true },
        'csrf',
      ),
    );
  });

  it('offers no buttons without the edit permission, and nothing when there is nothing to say', () => {
    mount({ tags: [tag('active')], canEdit: false });
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    const { container } = mount({ canEdit: false, choices: [] });
    expect(container.textContent).toBe('');
  });

  it('points to the certificates when none is approved', () => {
    mount({ choices: [] });
    expect(screen.getByRole('link', { name: 'Go to your certificates' })).toBeTruthy();
  });

  it('links each badge that needs a certificate first to what its type asks for', () => {
    const toEarn = [{ typeCode: 'kosher', name: 'Kosher', selfDeclared: false }];
    mount({ toEarn });
    expect(
      screen
        .getByRole('link', { name: 'Requirements for the Kosher certificate' })
        .getAttribute('href'),
    ).toBe('/settings/certificates/requirements/kosher');
    cleanup();
    // Not while a change waits, not when the certificates could not be read, not without the key.
    for (const props of [{ waitingTypes: [] }, { unavailable: true }, { canEdit: false }]) {
      mount({ toEarn, ...props });
      expect(screen.queryByRole('link', { name: /^Requirements for/ })).toBeNull();
      cleanup();
    }
  });

  it('does not say a badge the seller declares themselves needs an approved certificate', () => {
    const vegan = { typeCode: 'vegan', name: 'Vegan', selfDeclared: true };
    mount({ toEarn: [vegan] });
    expect(screen.queryByText(/need an approved certificate/i)).toBeNull();
    const link = screen.getByRole('link', { name: 'Requirements for the Vegan certificate' });
    expect(link.closest('div')?.textContent).toContain('You can declare these yourself.');
  });
});

describe('badgeChoicesOf', () => {
  const cert = (typeCode: string, status: string): CertificateSummary => ({
    certificateId: typeCode + status,
    typeCode,
    status,
    recordStatus: 'x',
    submitBy: null,
    editable: false,
    deletable: false,
    withdrawable: false,
    createdAt: '',
    lastChangedAt: '',
  });
  it('lists approved types the offer does not carry, once each', () => {
    const names = new Map([['halal', 'Halal']]);
    const list = [
      cert('halal', 'approved'),
      cert('halal', 'approved-expiring'),
      cert('kosher', 'awaiting-review'),
      cert('organic', 'approved'),
      cert('vegan', 'expired'),
    ];
    expect(badgeChoicesOf(list, ['organic'], names)).toEqual([
      { typeCode: 'halal', name: 'Halal' },
    ]);
  });
  it('lists the open types without a certificate in force, unless carried or not for the seller', () => {
    const type = (
      code: string,
      eligibility?: string,
      verificationMode = 'THIRD_PARTY_DOCUMENT',
    ) => ({
      code,
      names: { en: code.toUpperCase() },
      verificationMode,
      requiresIssuerRegistry: true,
      requiresDocument: true,
      requiresExpiry: true,
      issuers: [],
      ...(eligibility === undefined ? {} : { eligibility }),
    });
    const types = [
      type('a'),
      type('b'),
      type('c'),
      type('d', 'not-eligible'),
      type('e', 'unknown', 'SELF_DECLARATION'),
    ];
    expect(
      badgesToEarnOf(types, [cert('a', 'approved'), cert('b', 'expired')], ['c'], 'en-AU'),
    ).toEqual([
      { typeCode: 'b', name: 'B', selfDeclared: false },
      { typeCode: 'e', name: 'E', selfDeclared: true },
    ]);
  });
  it('maps refusals to message keys', () => {
    expect(badgeErrorOf({ status: 422, code: 'claim.tag-not-allowed' })).toBe(
      'catalog.badges.error.not-allowed',
    );
    expect(badgeErrorOf({ status: 503, code: 'x' })).toBe('catalog.badges.error.unavailable');
    expect(badgeErrorOf({ status: 418, code: 'x' })).toBe('catalog.badges.error.unknown');
  });
});
