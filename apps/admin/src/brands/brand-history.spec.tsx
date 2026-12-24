// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { BrandHistory, parseBrandHistory, type BrandHistoryEntry } from './brand-history.tsx';

const call = vi.mocked(callApi);
const BRAND = '0190a000-0000-7000-8000-000000000001';
const rowId = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });

const entry = (n: number, over: Partial<BrandHistoryEntry>): BrandHistoryEntry => ({
  id: rowId(n),
  action: 'edited',
  at: `2026-12-${String(10 + n).padStart(2, '0')}T01:00:00Z`,
  by: { kind: 'member', displayName: 'Sara K.' },
  status: null,
  changed: [],
  counts: {},
  reasonGiven: null,
  proposedBySeller: null,
  ...over,
});

function mount(reloadKey = '3:a') {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BrandHistory
        brandId={BRAND}
        proposedBySellerName="Bondi Pantry"
        reloadKey={reloadKey}
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}

describe('the brand History card', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('words each change, names who made it and opens the newest', async () => {
    call.mockResolvedValueOnce(
      ok({
        items: [
          entry(6, {
            action: 'edited',
            changed: ['name', 'pictures', 'headerFocus', 'seo', 'translations'],
            status: { before: 'active', after: 'active' },
          }),
          entry(5, {
            action: 'merged',
            counts: { sourceCount: 2, productsMoved: 14, aliasesAdded: 2 },
            by: { kind: 'member', displayName: null },
          }),
          entry(4, {
            action: 'aliases-changed',
            counts: { added: 2, removed: 1, productsLinked: 7 },
          }),
          entry(3, {
            action: 'approved',
            proposedBySeller: true,
            status: { before: 'draft', after: 'active' },
          }),
          entry(2, { action: 'proposed', by: { kind: 'seller', displayName: null } }),
          entry(1, {
            action: 'archived',
            status: { before: 'draft', after: 'archived' },
            reasonGiven: true,
            by: { kind: 'system', displayName: null },
          }),
        ],
        next: null,
      }),
    );
    mount();
    const list = await screen.findByRole('list', { name: 'Changes to this brand' });
    expect(call).toHaveBeenCalledWith('GET', `catalog/admin/brands/${BRAND}/history?limit=10`);
    const text = list.textContent ?? '';
    expect(text).toContain(
      'Name · Logo or header · Header focus point · Search text · Translations changed',
    );
    // An unchanged status is not a fact of an edit.
    expect(text).not.toContain('Status');
    expect(text).toContain('2 brands merged into this one');
    expect(text).toContain('Former admin');
    expect(text).toContain('2 added · 1 removed');
    expect(text).toContain("Seller's proposal approved");
    expect(text).toContain('Bondi Pantry');
    expect(text).toContain('Turned down');
    expect(text).toContain('Proposal turned down');
    expect(text).toContain('Platform');
    expect(screen.queryByText('Older changes could not be loaded. Try again.')).toBeNull();
    // A status that changed is a fact inside the card; an unchanged one is not.
    const approved = within(list).getByText('Approved').closest('li');
    fireEvent.click(within(approved as HTMLElement).getByRole('button'));
    expect(within(approved as HTMLElement).getByText('Proposed → Active')).toBeTruthy();
  });

  it('words a merge on the merged brand, its Undo, an archive with products and a Restore', async () => {
    call.mockResolvedValueOnce(
      ok({
        items: [
          entry(6, {
            action: 'restored',
            status: { before: 'archived', after: 'draft' },
            counts: { spellingsBack: 2 },
          }),
          entry(5, {
            action: 'restored',
            status: { before: 'archived', after: 'active' },
            counts: { spellingsBack: 0 },
          }),
          entry(4, {
            action: 'archived',
            status: { before: 'active', after: 'archived' },
            counts: { productsUnlinked: 14, spellingsFreed: 2 },
            reasonGiven: false,
          }),
          entry(3, {
            action: 'merge-undone',
            counts: { productsBack: 9, productsKept: 2 },
            undo: { side: 'source', brandBack: true },
          }),
          entry(2, {
            action: 'merge-undone',
            counts: { productsBack: 1, productsKept: 0 },
            undo: { side: 'target', brandBack: true },
          }),
          entry(1, {
            action: 'merged-into',
            status: { before: 'active', after: 'archived' },
            counts: { productsMoved: 11 },
          }),
        ],
        next: null,
      }),
    );
    mount();
    const list = await screen.findByRole('list', { name: 'Changes to this brand' });
    const text = list.textContent ?? '';
    for (const words of [
      'Back under review',
      'Back from the archive',
      'Taken off the site',
      'The merge that archived this brand was undone',
      'A brand merged into this one was taken out again',
      'Merged into another brand and archived',
    ]) {
      expect(text).toContain(words);
    }
    const archived = within(list).getByText('Archived').closest('li') as HTMLElement;
    fireEvent.click(within(archived).getByRole('button'));
    expect(archived.textContent).toContain('Products left without a brand14');
    expect(archived.textContent).toContain('Spellings set free2');
    const merged = within(list).getByText('Merged into another brand').closest('li') as HTMLElement;
    fireEvent.click(within(merged).getByRole('button'));
    expect(merged.textContent).toContain('Products moved11');
  });

  it('reads the history again when the brand is saved', async () => {
    call.mockResolvedValue(ok({ items: [entry(1, { action: 'created' })], next: null }));
    const view = mount('3:a');
    await screen.findByText('Created');
    view.rerender(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <BrandHistory
          brandId={BRAND}
          proposedBySellerName={null}
          reloadKey="4:b"
          zone="Australia/Brisbane"
        />
      </NextIntlClientProvider>,
    );
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call).toHaveBeenLastCalledWith('GET', `catalog/admin/brands/${BRAND}/history?limit=10`);
  });

  it('reads older changes with the last id, and says when there are none', async () => {
    call
      .mockResolvedValueOnce(ok({ items: [entry(2, {})], next: rowId(2) }))
      .mockResolvedValueOnce(ok({ items: [entry(1, { action: 'created' })], next: null }));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Show older' }));
    expect(await screen.findByText('Created')).toBeTruthy();
    expect(call).toHaveBeenLastCalledWith(
      'GET',
      `catalog/admin/brands/${BRAND}/history?limit=10&after=${rowId(2)}`,
    );
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
    cleanup();
    call.mockResolvedValueOnce(ok({ items: [], next: null }));
    mount();
    expect(await screen.findByText('No changes recorded yet.')).toBeTruthy();
  });

  it('offers Try again when the answer fails or is malformed', async () => {
    call.mockResolvedValueOnce(ok({ items: [{ id: 1 }], next: null }));
    mount();
    expect(await screen.findByText('The history could not be loaded.')).toBeTruthy();
    call.mockResolvedValueOnce(ok({ items: [entry(1, { action: 'created' })], next: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Created')).toBeTruthy();
  });

  it('checks the answer', () => {
    expect(parseBrandHistory({ items: [entry(1, {})], next: null })).not.toBeNull();
    expect(
      parseBrandHistory({ items: [entry(1, { action: 'x' as never })], next: null }),
    ).toBeNull();
    expect(
      parseBrandHistory({ items: [entry(1, { changed: ['secret'] })], next: null }),
    ).toBeNull();
    expect(parseBrandHistory({ items: [], next: 5 })).toBeNull();
  });
});
