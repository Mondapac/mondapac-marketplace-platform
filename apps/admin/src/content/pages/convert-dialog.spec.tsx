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
import { ConvertToShowcaseDialog } from './convert-dialog.tsx';
import type { PageDetail, Placement } from './page-types.ts';

// One body for both sides: the API spec parses this same file (test/fixtures).
const placementBody: unknown = JSON.parse(
  readFileSync(join(process.cwd(), '../../test/fixtures/showcase-placement-body.json'), 'utf8'),
);

const call = vi.mocked(callApi);
const SHOWCASE = '0190a000-0000-7000-8000-0000000000a1';
const shelf: Placement = {
  id: 'shelf-1',
  module: 'product-shelf',
  enabled: true,
  config: { title: 'Best sellers', source: { kind: 'bestsellers' }, limit: 12 },
};
const other: Placement = { id: 'other-1', module: 'banner', enabled: true, config: {} };
let slotMax: number | null = null;
const pageWith = (main: readonly Placement[]) =>
  ({
    id: 'p1',
    title: 'Home',
    slots:
      slotMax === null
        ? []
        : [
            {
              key: 'main',
              kind: 'free',
              modules: ['showcase'],
              min: 0,
              max: slotMax,
              width: 'full',
            },
          ],
    draft: { versionNo: 1, placements: { main }, settings: null, updatedAt: null },
  }) as unknown as PageDetail;
const NEW_PLACEMENT: Placement = {
  id: 'new-1',
  module: 'showcase',
  enabled: true,
  config: { showcaseId: SHOWCASE },
};

/** The page editor's part: it holds the page and takes each answer's page, as the real one does. */
function Harness({
  run,
  module = shelf,
}: {
  readonly run: ReturnType<typeof vi.fn>;
  readonly module?: Placement;
}) {
  const [page, setPage] = useState(pageWith([module, other]));
  return (
    <ConvertToShowcaseDialog
      page={page}
      pageRef="p1"
      slot="main"
      placement={module}
      shelfName={module.module === 'product-shelf' ? 'Product shelf' : 'Category circles'}
      csrfToken="t"
      command={{ run, pending: false, problem: null, reset: vi.fn() } as never}
      onPage={setPage}
      onClose={vi.fn()}
    />
  );
}

function OnlyStrip({
  run,
  strip,
}: {
  readonly run: ReturnType<typeof vi.fn>;
  readonly strip: Placement;
}) {
  const [page, setPage] = useState(pageWith([strip]));
  return (
    <ConvertToShowcaseDialog
      page={page}
      pageRef="p1"
      slot="main"
      placement={strip}
      shelfName="Category circles"
      csrfToken="t"
      command={{ run, pending: false, problem: null, reset: vi.fn() } as never}
      onPage={setPage}
      onClose={vi.fn()}
    />
  );
}

function mount(run: ReturnType<typeof vi.fn>, module?: Placement) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Harness run={run} {...(module === undefined ? {} : { module })} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  slotMax = null;
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('convert a shelf to a showcase', () => {
  it('makes the showcase, puts it in the shelf place, removes the shelf and opens the showcase', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { id: SHOWCASE, draft: { config: { title: null, limit: 12, minimum: 4 } } },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { id: SHOWCASE } });
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([shelf, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, shelf]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/showcases/${SHOWCASE}`));
    expect(call.mock.calls[0]?.slice(0, 3)).toEqual([
      'POST',
      'storefront/admin/showcases',
      { internalName: 'Home: Best sellers', content: 'product' },
    ]);
    const saved = call.mock.calls[1];
    expect(saved?.[0]).toBe('PUT');
    expect(saved?.[1]).toBe(`storefront/admin/showcases/${SHOWCASE}`);
    expect((saved?.[2] as { config: { title: string; source: unknown } }).config).toMatchObject({
      title: 'Best sellers',
      source: { kind: 'bestsellers', window: '30d' },
    });
    expect(run.mock.calls[0]?.slice(0, 2)).toEqual([
      'POST',
      'storefront/admin/pages/p1/slots/main/modules',
    ]);
    // The new module takes the shelf's place in the order; then the shelf goes.
    expect(run.mock.calls[1]).toEqual([
      'PUT',
      'storefront/admin/pages/p1/slots/main/order',
      // Every module of the place, the old one last: the API takes only a full ordering.
      { placementIds: ['new-1', 'other-1', 'shelf-1'] },
    ]);
    expect(run.mock.calls[2]).toEqual([
      'DELETE',
      'storefront/admin/pages/p1/slots/main/modules/shelf-1',
    ]);
  });

  it('stops at the step that failed, says which, and leaves the shelf alone', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { id: SHOWCASE, draft: { config: { title: null } } },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { id: SHOWCASE } });
    const run = vi.fn().mockResolvedValueOnce({
      ok: false,
      problem: { code: 'storefront.slot-full', status: 409, fields: [] },
    });
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText(/could not be added to the page/u)).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('stops at once when the showcase cannot be made', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 403, code: 'access.denied' } });
    const run = vi.fn();
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText(/could not be made/u)).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('convert again after a step failed', () => {
  it('carries on from the step that failed and makes no second showcase or module', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { id: SHOWCASE, draft: { config: { title: null, limit: 12, minimum: 4 } } },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { id: SHOWCASE } });
    // Place fails once; the second try places, orders and removes.
    const run = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        problem: { code: 'storefront.slot-full', status: 409, fields: [] },
      })
      .mockResolvedValueOnce({ ok: true, page: pageWith([shelf, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, shelf]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText(/could not be added to the page/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/showcases/${SHOWCASE}`));
    // One showcase made and saved, one module added.
    expect(call).toHaveBeenCalledTimes(2);
    expect(run.mock.calls.filter((one) => one[0] === 'POST')).toHaveLength(2);
    expect(run.mock.calls.at(-1)?.[0]).toBe('DELETE');
  });

  it('does not add the module again when the page already holds it', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { id: SHOWCASE, draft: { config: { title: null } } },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { id: SHOWCASE } });
    // Order fails once; the page the editor holds now has the new module.
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([shelf, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({
        ok: false,
        problem: { code: 'storefront.order-invalid', status: 409, fields: [] },
      })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, shelf]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run);
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText(/could not be moved/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(2);
    expect(run.mock.calls.filter((one) => one[0] === 'POST')).toHaveLength(1);
  });
});

describe('convert the home category strip', () => {
  it('makes a category showcase with the strip’s categories', async () => {
    const strip: Placement = {
      id: 'strip-1',
      module: 'category-circles',
      enabled: true,
      config: { title: 'Shop', categoryIds: ['c1', 'c2', 'c3', 'c4'] },
    };
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { id: SHOWCASE, draft: { config: { title: null, limit: 8, minimum: 4 } } },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { id: SHOWCASE } });
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([strip, other, NEW_PLACEMENT]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other, strip]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT, other]) });
    mount(run, strip);
    expect(screen.getByText(/category strip is removed/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/showcases/${SHOWCASE}`));
    expect(call.mock.calls[0]?.[2]).toMatchObject({ content: 'category' });
    const saved = call.mock.calls[1]?.[2] as {
      config: { source: unknown; limit: number };
      chosen: string[];
    };
    expect(saved.config).toMatchObject({ source: { kind: 'chosen' }, limit: 4 });
    expect(saved.chosen).toEqual(['c1', 'c2', 'c3', 'c4']);
  });
});

describe('convert in a place that holds as many as it takes', () => {
  it('removes the old module first, then adds the showcase', async () => {
    slotMax = 1;
    const strip: Placement = {
      id: 'strip-1',
      module: 'category-circles',
      enabled: true,
      config: { categoryIds: ['c1', 'c2', 'c3', 'c4'] },
    };
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { id: SHOWCASE, draft: { config: { title: null, limit: 8, minimum: 4 } } },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { id: SHOWCASE } });
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([]) })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT]) });
    // The page holds only the strip, and its place takes one module.
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <OnlyStrip run={run} strip={strip} />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(run.mock.calls.map((one: unknown[]) => one[0] as string)).toEqual(['DELETE', 'POST']);
    expect(run.mock.calls[1]?.[2]).toEqual({ ...(placementBody as object), enabled: true });
  });

  it('keeps going after a failed add that followed the removal', async () => {
    slotMax = 1;
    const strip: Placement = {
      id: 'strip-1',
      module: 'category-circles',
      enabled: true,
      config: { categoryIds: ['c1', 'c2', 'c3', 'c4'] },
    };
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { id: SHOWCASE, draft: { config: { title: null, limit: 8, minimum: 4 } } },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { id: SHOWCASE } });
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, page: pageWith([]) })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, page: pageWith([NEW_PLACEMENT]) });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <OnlyStrip run={run} strip={strip} />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(router.push).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Convert' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    // The showcase and its content were made once; only the add was tried again.
    expect(call).toHaveBeenCalledTimes(2);
    expect(run.mock.calls.map((one: unknown[]) => one[0] as string)).toEqual([
      'DELETE',
      'POST',
      'POST',
    ]);
  });
});
