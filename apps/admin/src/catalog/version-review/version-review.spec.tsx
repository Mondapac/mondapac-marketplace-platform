// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
// The History card reads its own route (product-revisions.spec.tsx); here it only has to be placed.
vi.mock('./product-revisions.tsx', () => ({
  ProductRevisions: (props: { productId: string; thisRevisionId: string }) => (
    <p>{`History of ${props.productId} at ${props.thisRevisionId}`}</p>
  ),
}));

import { callApi } from '../../api/client.ts';
import { CATEGORY, IMG, PRODUCT, REVISION, read } from './fixtures.ts';
import type { RevisionImage, RevisionRead } from './types.ts';
import { VersionReview } from './version-review.tsx';

const call = vi.mocked(callApi);
const assign = vi.fn();
const reload = vi.fn();
const images: RevisionImage[] = [
  { imageId: IMG(1), position: 1, state: 'clean', width: 800, height: 800 },
  { imageId: IMG(3), position: 2, state: 'clean', width: 800, height: 800 },
];

function mount(
  over: Partial<RevisionRead> = {},
  canDecide = true,
  nextHref: string | null = '/next',
  photos: readonly RevisionImage[] | null = images,
  canTakeDown = canDecide,
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <VersionReview
        read={{ ...read, ...over }}
        images={photos}
        categoryNames={{ [CATEGORY(1)]: 'Oils', [CATEGORY(2)]: 'Olive oils' }}
        canDecide={canDecide}
        canTakeDown={canTakeDown}
        csrfToken="csrf-1"
        nextHref={nextHref}
      />
    </NextIntlClientProvider>,
  );
}
const fail = (status: number, code: string) =>
  call.mockResolvedValueOnce({ ok: false, failure: { status, code } });
const ok = () => call.mockResolvedValueOnce({ ok: true, status: 200, body: {} });
const base = `catalog/admin/products/${PRODUCT}/revisions/${REVISION}`;
/** The open dialog with this title (closed ones stay in the page, empty). */
const dialogTitled = (title: string) =>
  within(screen.getByRole('heading', { name: title, hidden: true }).closest('dialog')!);

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no showModal; the dialog only needs to render its content when open.
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  Object.defineProperty(window, 'location', { value: { assign, reload }, writable: true });
});
afterEach(cleanup);

describe('VersionReview tax against the category', () => {
  const tax = {
    categoryDefault: 'food-basic',
    atSubmit: { taxCategoryCode: null },
    sellerReason: 'Sold as a treat.',
    differs: true,
  };
  const REASON = 'Why do you accept this tax category?';
  const fact = (label: string) => screen.getByText(label).parentElement?.textContent;
  const approve = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' });
  const tick = () => {
    fireEvent.click(screen.getByLabelText('The photos show no certification mark'));
    fireEvent.click(screen.getByLabelText('The tax category fits the product'));
  };

  it("shows the category's value now and at submit, and the seller's reason", () => {
    mount({ tax });
    expect(screen.getByText('Differs from the product category')).toBeTruthy();
    expect(fact("Category's value now")).toContain('Food basic');
    expect(fact("Category's value when submitted")).toContain('Seller must choose');
    expect(fact("Seller's reason")).toContain('Sold as a treat.');
  });

  it('says what was not recorded, and asks nothing for a version that follows its category', () => {
    mount({ tax: { ...tax, atSubmit: null, sellerReason: null, differs: false } });
    expect(fact("Category's value when submitted")).toContain('Not recorded');
    expect(screen.queryByText("Seller's reason")).toBeNull();
    expect(screen.queryByLabelText(REASON)).toBeNull();
  });

  it('approves a difference only with a reason, and sends it', async () => {
    mount({ tax });
    expect(
      screen.getByText('Tick every check and write why you accept the tax category.'),
    ).toBeTruthy();
    tick();
    expect(approve().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Write why you accept the tax category to approve.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(REASON), {
      target: { value: ' Checked with  the label. ' },
    });
    ok();
    fireEvent.click(approve());
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]?.[2]).toEqual({
      version: 7,
      checksConfirmed: ['photos-no-certification-mark', 'tax-category-fits'],
      taxReason: 'Checked with the label.',
      taxDefaultSeen: 'food-basic',
    });
  });

  it('asks nothing for a difference that is already accepted', async () => {
    mount({ tax: { ...tax, accepted: true } });
    expect(screen.getByText('Accepted difference from the category')).toBeTruthy();
    expect(screen.queryByText('Differs from the product category')).toBeNull();
    expect(screen.queryByLabelText(REASON)).toBeNull();
    tick();
    ok();
    fireEvent.click(approve());
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]?.[2]).not.toHaveProperty('taxReason');
  });

  it('names a tax category as the form does, whatever separates the words of its code', () => {
    mount({ tax: { ...tax, categoryDefault: 'gst_free' } });
    expect(fact("Category's value now")).toContain('GST-free');
  });

  it('offers Reload when the category changed while the page was open', async () => {
    mount({ tax: { ...tax, differs: false } });
    tick();
    fail(409, 'review.tax-reason-required');
    fireEvent.click(approve());
    expect(
      await screen.findByText(/The tax category differs from the product category/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalled();
  });
});

describe('VersionReview content', () => {
  it('shows the summary, the duplicate warning and what changed in words and signs', () => {
    mount();
    expect(screen.getByRole('heading', { level: 1, name: 'Extra virgin olive oil' })).toBeTruthy();
    expect(screen.getByText('Cedar Lane')).toBeTruthy();
    expect(screen.getByText('Revision 2')).toBeTruthy();
    expect(screen.getByText('A GTIN of this version is on another product.')).toBeTruthy();
    // The old name is struck with −, the new one underlined with +, and both say so to a reader.
    expect(screen.getByText('Olive oil').closest('.line-through')).toBeTruthy();
    expect(
      screen.getByText('Extra virgin olive oil', { selector: '.underline *, .underline' }),
    ).toBeTruthy();
    expect(screen.getAllByText('Removed:').length).toBeGreaterThan(0);
    // An unchanged locale is folded.
    expect(screen.getByText('ar: unchanged').closest('details')).toBeTruthy();
    // Categories by name, with the change in words.
    expect(screen.getByText('Olive oils')).toBeTruthy();
    expect(screen.getByText('Oils').closest('.line-through')).toBeTruthy();
    expect(screen.getByText('Food standard')).toBeTruthy();
    // Variants and the changed attribute.
    expect(screen.getByText('3 litre')).toBeTruthy();
    expect(screen.getByText('organic')).toBeTruthy();
    // The photo of this version that was not published is new; one published photo is removed.
    expect(screen.getByText('Photo 2').parentElement?.textContent).toContain('New');
    expect(screen.getByText('1 published photo is removed in this version.')).toBeTruthy();
    // The History card is told which product and which version this page reviews.
    expect(screen.getByText(`History of ${PRODUCT} at ${REVISION}`)).toBeTruthy();
  });

  it('has nothing to decide on a version that is no longer pending', () => {
    mount({ state: 'closed', requiredChecks: [], warnings: [] });
    expect(
      screen.getByText('This version was decided or replaced. There is nothing to decide.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('offers Take down only with the delete key, even to a reviewer who can approve', () => {
    mount({}, true, '/next', images, false);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Take down/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'View large: Photo 1' })).toBeTruthy();
  });

  it('is view only without the decide permission: no checks and no Take down', () => {
    mount({}, false);
    expect(screen.getByText("View only. You can't decide on product versions.")).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Take down/ })).toBeNull();
  });
});

describe('VersionReview edge cases', () => {
  it('never shows unread photos as no photos, and holds Approve until they load', () => {
    mount({ requiredChecks: [] }, true, '/next', null);
    expect(
      screen.getByText(
        'The photos could not be loaded. Reload the page to see them before you decide.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('This version has no photos.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(screen.getByText('Load the photos before you approve.')).toBeTruthy();
  });

  it('calls a first publication New, not Changed, and its details not changed', () => {
    mount({ published: null });
    expect(screen.queryByText('Changed')).toBeNull();
    expect(screen.getAllByText('New').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Details' })).toBeTruthy();
  });

  it('says where each description came from, as the server stored it (13.1 R6)', () => {
    mount({
      revision: {
        ...read.revision,
        fieldProvenance: { [`description.${Object.keys(read.revision.texts)[0]!}`]: 'ai-edited' },
      },
    });
    expect(screen.getByText('AI suggestion, edited')).toBeTruthy();
    cleanup();
    mount({
      revision: {
        ...read.revision,
        authorKind: 'admin',
        fieldProvenance: { [`description.${Object.keys(read.revision.texts)[0]!}`]: 'typed' },
      },
    });
    expect(screen.getByText('Typed by an admin')).toBeTruthy();
    cleanup();
    // No provenance (no AI suggestion, or an older version), or an unknown word: no label.
    mount({ revision: { ...read.revision, fieldProvenance: null } });
    expect(screen.queryByText(/AI suggestion|Typed by/)).toBeNull();
    cleanup();
    mount({
      revision: {
        ...read.revision,
        fieldProvenance: { 'description.en': 'made-up' as never },
      },
    });
    expect(screen.queryByText(/AI suggestion|Typed by/)).toBeNull();
  });

  it('shows an unknown check by its code', () => {
    mount({ requiredChecks: ['future-check'] });
    expect(screen.getByLabelText('future-check')).toBeTruthy();
  });

  it('closes Send back on a stale version, so Reload is in reach', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    const dialog = dialogTitled('Send this version back?');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'photos' } });
    fail(409, 'review.not-current-revision');
    fireEvent.click(dialog.getByRole('button', { name: 'Send back', hidden: true }));
    await waitFor(() => screen.getByRole('button', { name: 'Reload' }));
    expect(dialog.queryByLabelText('Reason')).toBeNull();
  });
});

describe('VersionReview decision', () => {
  it('approves only once every check is ticked, with the version and the checks', async () => {
    mount();
    const approve = screen.getByRole('button', { name: 'Approve' });
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Tick every check to approve.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('The photos show no certification mark'));
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByLabelText('The tax category fits the product'));
    expect(approve.getAttribute('aria-disabled')).toBeNull();
    ok();
    fireEvent.click(approve);
    await waitFor(() => expect(screen.getByText('Approved. The version is live.')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${base}/approve`,
      { version: 7, checksConfirmed: ['photos-no-certification-mark', 'tax-category-fits'] },
      'csrf-1',
    );
    expect(screen.getByRole('link', { name: 'Back to queue' }).getAttribute('href')).toBe(
      '/review',
    );
    expect(screen.getByRole('link', { name: 'Next in queue' }).getAttribute('href')).toBe('/next');
  });

  it('needs a reason to send back, then sends it with the version', async () => {
    mount({}, true, null);
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    const dialog = dialogTitled('Send this version back?');
    fireEvent.click(dialog.getByRole('button', { name: 'Send back', hidden: true }));
    expect(dialog.getByText('Choose a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'photos' } });
    ok();
    fireEvent.click(dialog.getByRole('button', { name: 'Send back', hidden: true }));
    await waitFor(() => expect(screen.getByText('Sent back to the seller.')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${base}/request-changes`,
      { version: 7, reasonCode: 'photos' },
      'csrf-1',
    );
    expect(screen.queryByRole('link', { name: 'Next in queue' })).toBeNull();
  });

  it('spins only the dialog button while sending back, not Approve behind it', async () => {
    mount({}, true, null);
    fireEvent.click(screen.getByLabelText('The photos show no certification mark'));
    fireEvent.click(screen.getByLabelText('The tax category fits the product'));
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    const dialog = dialogTitled('Send this version back?');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'photos' } });
    let finish: (value: never) => void = () => undefined;
    call.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const confirm = dialog.getByRole('button', { name: 'Send back', hidden: true });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'));
    const approve = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Approve',
      hidden: true,
    });
    expect(approve.getAttribute('aria-busy')).toBeNull();
    expect(approve.disabled).toBe(true);
    finish({ ok: false, failure: { status: 503, code: 'x' } } as never);
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBeNull());
    expect(approve.disabled).toBe(false);
  });

  it('opens Send back with Description claim when a text claim is refused', async () => {
    mount({ requiredChecks: [] });
    fail(422, 'claim-text.refused');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(
        screen.getByText(
          'A text makes a claim that is not allowed. Send it back with Description claim.',
        ),
      ).toBeTruthy(),
    );
    const dialog = dialogTitled('Send this version back?');
    expect(dialog.getByLabelText<HTMLSelectElement>('Reason').value).toBe('description-claim');
  });

  it('offers Reload on a stale version, and sends a signed-out admin away', async () => {
    mount({ requiredChecks: [] });
    fail(409, 'review.not-current-revision');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => screen.getByRole('button', { name: 'Reload' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalled();
    fail(401, 'session.invalid');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });
});

describe('VersionReview photo takedown', () => {
  it('needs a reason, warns it cannot be undone, and marks the photo taken down', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Take down Photo 2' }));
    const dialog = dialogTitled('Take down Photo 2?');
    expect(dialog.getByText(/This cannot be undone/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Take down photo', hidden: true }));
    expect(dialog.getByText('Choose a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'certification-mark' } });
    ok();
    fireEvent.click(dialog.getByRole('button', { name: 'Take down photo', hidden: true }));
    await waitFor(() => expect(screen.getByText('Taken down, not shown')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `catalog/admin/products/${PRODUCT}/images/${IMG(3)}/take-down`,
      { reasonCode: 'certification-mark' },
      'csrf-1',
    );
    expect(screen.queryByRole('button', { name: 'Take down Photo 2' })).toBeNull();
  });

  it('keeps the dialog open with the error when the takedown fails', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Take down Photo 1' }));
    const dialog = dialogTitled('Take down Photo 1?');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'rights' } });
    fail(503, 'access.unavailable');
    fireEvent.click(dialog.getByRole('button', { name: 'Take down photo', hidden: true }));
    await waitFor(() =>
      expect(dialog.getByText('Something went wrong for a moment. Try again.')).toBeTruthy(),
    );
    expect(screen.queryByText('Taken down, not shown')).toBeNull();
  });
});

describe('VersionReview photo studio (3c)', () => {
  const studied: RevisionImage[] = [
    {
      imageId: IMG(1),
      position: 1,
      state: 'clean',
      width: 800,
      height: 800,
      studio: {
        state: 'studio',
        choice: 'studio',
        flags: ['blurry', 'cut-off', 'made-up'],
        background: 'removed',
      },
    },
    {
      imageId: IMG(3),
      position: 2,
      state: 'clean',
      width: 800,
      height: 800,
      studio: { state: 'processing', choice: 'studio', flags: [], background: 'kept' },
    },
  ];

  it('says in words what the shop shows and lists known quality warnings as chips', () => {
    mount({}, true, '/next', studied);
    expect(screen.getByText('Shop shows studio')).toBeTruthy();
    expect(screen.getByText('Studio in progress')).toBeTruthy();
    const chips = screen.getByRole('list', { name: 'Quality warnings of Photo 1' });
    expect(
      within(chips)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Blurry', 'Cut off']);
    // A photo still in progress has nothing to compare yet: a viewer gets no studio button for it.
    cleanup();
    mount({}, false, '/next', studied);
    expect(screen.queryByRole('button', { name: 'Photo studio: Photo 2' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Photo studio: Photo 1' })).toBeTruthy();
  });

  it('compares the original and the studio version side by side, marking the one shown', () => {
    mount({}, true, '/next', studied);
    fireEvent.click(screen.getByRole('button', { name: 'Photo studio: Photo 1' }));
    const dialog = dialogTitled('Photo studio: Photo 1');
    const original = dialog.getByRole('img', { name: 'Photo 1, original', hidden: true });
    const studio = dialog.getByRole('img', { name: 'Photo 1, studio version', hidden: true });
    expect(original.getAttribute('src')).toBe(
      `/api/catalog/admin/products/${PRODUCT}/images/${IMG(1)}/large`,
    );
    expect(studio.getAttribute('src')).toBe(
      `/api/catalog/admin/products/${PRODUCT}/images/${IMG(1)}/large?version=studio`,
    );
    expect(studio.closest('figure')?.textContent).toContain('Shown in shop');
    expect(original.closest('figure')?.textContent).not.toContain('Shown in shop');
    expect(dialog.getByText('Background removed.')).toBeTruthy();
    expect(dialog.getByText('Product is cut off at the edge')).toBeTruthy();
  });

  it('shows no studio part for a photo the studio never ran for', () => {
    mount({}, true, '/next', [
      {
        ...studied[0]!,
        studio: { state: 'none', choice: 'studio', flags: [], background: 'kept' },
      },
    ]);
    expect(screen.queryByText('Shop shows studio')).toBeNull();
    expect(screen.queryByRole('button', { name: /Photo studio/ })).toBeNull();
  });
});

describe('VersionReview copied photos (3e)', () => {
  const OTHER = '01990000-0000-7000-8000-0000000000e1';
  const photo = (position: number, copiedFrom?: RevisionImage['copiedFrom']): RevisionImage => ({
    imageId: IMG(position),
    position,
    state: 'clean',
    width: 800,
    height: 800,
    ...(copiedFrom === undefined ? {} : { copiedFrom }),
  });

  it("marks a photo seen first on another seller's product and links that product", () => {
    mount({}, true, '/next', [
      photo(1, { productId: OTHER, imageId: IMG(9), productCode: 'P000123' }),
      photo(2),
    ]);
    expect(screen.getAllByText('Same photo used by another seller')).toHaveLength(1);
    const link = screen.getByRole('link', {
      name: "Photo 1: same photo first seen on another seller's product P000123",
    });
    expect(link.getAttribute('href')).toBe(`/catalog/products/${OTHER}`);
    expect(link.textContent).toBe('First seen on P000123');
  });

  it('says so without a link when that product no longer exists', () => {
    mount({}, true, '/next', [photo(1, { productId: OTHER, imageId: IMG(9), productCode: null })]);
    expect(screen.getByText('Same photo used by another seller')).toBeTruthy();
    expect(screen.getByText('First seen on a product that no longer exists')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /first seen/ })).toBeNull();
  });

  it('shows no hint on a photo that was taken down', () => {
    mount({}, true, '/next', [
      {
        ...photo(1, { productId: OTHER, imageId: IMG(9), productCode: 'P000123' }),
        state: 'taken-down',
      },
    ]);
    expect(screen.queryByText('Same photo used by another seller')).toBeNull();
  });
});

describe('VersionReview photo studio pictures (3c)', () => {
  it('shows each tile as the shop shows it: the studio version only when it is shown', () => {
    mount({}, true, '/next', [
      {
        imageId: IMG(1),
        position: 1,
        state: 'clean',
        width: 800,
        height: 800,
        studio: { state: 'studio', choice: 'studio', flags: [], background: 'kept' },
      },
      {
        imageId: IMG(3),
        position: 2,
        state: 'clean',
        width: 800,
        height: 800,
        studio: { state: 'original-used', choice: 'original', flags: [], background: 'kept' },
      },
    ]);
    expect(screen.getByRole('img', { name: 'Photo 1' }).getAttribute('src')).toBe(
      `/api/catalog/admin/products/${PRODUCT}/images/${IMG(1)}/thumb?version=studio`,
    );
    expect(screen.getByRole('img', { name: 'Photo 2' }).getAttribute('src')).toBe(
      `/api/catalog/admin/products/${PRODUCT}/images/${IMG(3)}/thumb`,
    );
  });
});

describe('VersionReview photo studio actions (3c, PR 2)', () => {
  const ready = (over: Partial<NonNullable<RevisionImage['studio']>> = {}): RevisionImage[] => [
    {
      imageId: IMG(1),
      position: 1,
      state: 'clean',
      width: 800,
      height: 800,
      studio: { state: 'studio', choice: 'studio', flags: [], background: 'kept', ...over },
    },
  ];
  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Photo studio: Photo 1' }));
    return dialogTitled('Photo studio: Photo 1');
  };

  it('offers no actions to a reviewer who cannot decide', () => {
    mount({}, false, '/next', ready({ flags: ['small'] }));
    const dialog = open();
    expect(dialog.queryByRole('button', { name: 'Re-process', hidden: true })).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Use original', hidden: true })).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Looks fine', hidden: true })).toBeNull();
  });

  it('re-processes the photo and says it is queued; a second press explains it is pending', async () => {
    mount({}, true, '/next', ready());
    const dialog = open();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { queued: true, settingsVersion: 3 },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Re-process', hidden: true }));
    await waitFor(() => expect(dialog.getByText(/Re-processing is queued/)).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `catalog/admin/products/${PRODUCT}/images/${IMG(1)}/studio-reprocess`,
      {},
      'csrf-1',
    );
    fail(409, 'reprocess.pending');
    fireEvent.click(dialog.getByRole('button', { name: 'Re-process', hidden: true }));
    await waitFor(() =>
      expect(dialog.getByText('This photo is already being re-processed.')).toBeTruthy(),
    );
    fail(409, 'studio.off');
    fireEvent.click(dialog.getByRole('button', { name: 'Re-process', hidden: true }));
    await waitFor(() =>
      expect(dialog.getByText('The photo studio is off for this market.')).toBeTruthy(),
    );
  });

  it('forces the original, marks the tile, and allows the studio version again', async () => {
    mount({}, true, '/next', ready());
    const dialog = open();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { forced: true, choice: 'original' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Use original', hidden: true }));
    await waitFor(() => expect(screen.getByText('Original set by Mondapac')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `catalog/admin/products/${PRODUCT}/images/${IMG(1)}/original-forced`,
      { forced: true },
      'csrf-1',
    );
    expect(screen.getByText('Shop shows original')).toBeTruthy();
    const original = dialog.getByRole('img', { name: 'Photo 1, original', hidden: true });
    expect(original.closest('figure')?.textContent).toContain('Shown in shop');

    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { forced: false, choice: 'original' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Allow studio', hidden: true }));
    await waitFor(() => expect(screen.queryByText('Original set by Mondapac')).toBeNull());
    expect(call).toHaveBeenLastCalledWith(
      'PUT',
      `catalog/admin/products/${PRODUCT}/images/${IMG(1)}/original-forced`,
      { forced: false },
      'csrf-1',
    );
    expect(dialog.getByRole('button', { name: 'Use original', hidden: true })).toBeTruthy();
  });

  it('marks a warned photo Looks fine, shows it on the tile, and undoes it (3d-2)', async () => {
    mount({}, true, '/next', ready({ flags: ['blurry'] }));
    const dialog = open();
    expect(dialog.getByText(/Looks fine says you checked the warnings/)).toBeTruthy();
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { looksFine: true } });
    fireEvent.click(dialog.getByRole('button', { name: 'Looks fine', hidden: true }));
    await waitFor(() =>
      expect(dialog.getByText(/This photo no longer counts in Photo needs attention/)).toBeTruthy(),
    );
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `catalog/admin/products/${PRODUCT}/images/${IMG(1)}/looks-fine`,
      { looksFine: true },
      'csrf-1',
    );
    expect(screen.getByText('Marked Looks fine')).toBeTruthy();
    // The warnings themselves stay.
    expect(dialog.getByText('Looks blurry')).toBeTruthy();

    call.mockResolvedValueOnce({ ok: true, status: 200, body: { looksFine: false } });
    fireEvent.click(dialog.getByRole('button', { name: 'Undo Looks fine', hidden: true }));
    await waitFor(() => expect(screen.queryByText('Marked Looks fine')).toBeNull());
    expect(call).toHaveBeenLastCalledWith(
      'PUT',
      `catalog/admin/products/${PRODUCT}/images/${IMG(1)}/looks-fine`,
      { looksFine: false },
      'csrf-1',
    );
    expect(dialog.getByText(/counts in Photo needs attention again/)).toBeTruthy();
  });

  it('shows a photo marked before, and offers Looks fine only for a warned photo', () => {
    mount({}, true, '/next', [{ ...ready({ flags: ['dark'] })[0]!, looksFine: true }]);
    expect(screen.getByText('Marked Looks fine')).toBeTruthy();
    const dialog = open();
    expect(
      dialog.getByText(/doesn't count in Photo needs attention until it is replaced/),
    ).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Undo Looks fine', hidden: true })).toBeTruthy();
  });

  it('offers no Looks fine for a photo with no warning', () => {
    mount({}, true, '/next', ready());
    expect(open().queryByRole('button', { name: 'Looks fine', hidden: true })).toBeNull();
  });

  it('shows a photo forced before as locked, with Allow studio', () => {
    mount(
      {},
      true,
      '/next',
      ready({ state: 'original-used', choice: 'original', originalForced: true }),
    );
    expect(screen.getByText('Original set by Mondapac')).toBeTruthy();
    const dialog = open();
    expect(dialog.getByText(/Mondapac set the original for this photo/)).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Allow studio', hidden: true })).toBeTruthy();
  });

  it('offers Re-process for a photo with no studio version yet', () => {
    mount({}, true, '/next', ready({ state: 'unavailable' }));
    const dialog = open();
    expect(dialog.queryByRole('img', { name: 'Photo 1, studio version', hidden: true })).toBeNull();
    expect(dialog.getByRole('button', { name: 'Re-process', hidden: true })).toBeTruthy();
  });
});
