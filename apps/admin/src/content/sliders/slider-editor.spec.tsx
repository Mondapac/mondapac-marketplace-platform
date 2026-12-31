// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../library-picture.ts', () => ({
  PICTURE_TYPES: 'image/png',
  uploadLibraryPicture: vi.fn(),
}));

import { callApi } from '../../api/client.ts';
import { uploadLibraryPicture } from '../library-picture.ts';
import { SliderEditor } from './slider-editor.tsx';
import type { SliderDocument, SliderGates, SliderView } from './slider-types.ts';
import {
  DOCUMENT,
  IDS,
  PICTURE,
  SLIDER,
  answerOf,
  uuid,
  viewOf,
} from '../../../test/sliders-data.ts';
import { agree } from '../../../test/confirm-question.ts';
import { useCrop } from '../../../test/use-crop.ts';

const call = vi.mocked(callApi);
const upload = vi.mocked(uploadLibraryPicture);
const API = `storefront/admin/sliders/${SLIDER}`;
const HEADLINE = 'Lamb and beef, ready for the grill';
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (code: string, status = 409, fields: { path: string; code: string }[] = []) => ({
  ok: false as const,
  failure: { status, code, details: { fields } },
});
const ALL: SliderGates = {
  canEdit: true,
  canPause: true,
  canPublish: true,
  canPickStores: true,
  canPickBrands: true,
  canPickPromotions: true,
  canPreviewPage: true,
};
let write: (path: string, body: { document?: SliderDocument }) => unknown;

function mount(view: SliderView = viewOf(), gates: Partial<SliderGates> = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SliderEditor
        view={view}
        gates={{ ...ALL, ...gates }}
        csrfToken="c1"
        zone="Australia/Brisbane"
        marketId="AU"
      />
    </NextIntlClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
/** The first dialog: the slide panel, also while the crop dialog is open inside it. */
const dialog = () => within(screen.getAllByRole('dialog')[0]!);
/** The pixels the crop dialog reads of a picked picture. */
let bitmap = { width: 1000, height: 1000 };
const isRead = ([method, path]: readonly unknown[]) =>
  method === 'GET' || path === 'sellers/admin/sellers/list';
const writes = () => call.mock.calls.filter((entry) => !isRead(entry));
const sent = () => (writes().at(-1)?.[2] as { document: SliderDocument }).document;
const row = (name: string) => button(name).closest('li')!;
const rowSwitch = (name: string) =>
  screen.getByRole<HTMLButtonElement>('switch', { name: `${name} on the site` });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value } });
/** Opens Preview from the page's header; `fromPanel`: from the open slide's panel. */
const openPreview = (fromPanel = false) => {
  fireEvent.click(
    fromPanel ? dialog().getByRole('button', { name: 'Preview slider' }) : button('Preview slider'),
  );
  return within(screen.getByRole('dialog', { name: 'Preview of Home top' }));
};
/** Waits until the live names are read. */
const ready = () => screen.findByText(/Store: Family Fruit Co/);

beforeEach(() => {
  vi.clearAllMocks();
  bitmap = { width: 1000, height: 1000 };
  vi.stubGlobal('createImageBitmap', () => Promise.resolve({ ...bitmap, close: () => {} }));
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  write = (_path, body) =>
    ok(
      viewOf(
        body.document === undefined
          ? {}
          : { version: 8, draft: { ...viewOf().draft, document: body.document } },
      ),
    );
  call.mockImplementation((method, path, body) =>
    Promise.resolve(
      (isRead([method, path]) ? ok(answerOf(path, body ?? {})) : write(path, body ?? {})) as never,
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the slides of a slider', () => {
  it('names what each opens, when it runs and what it does on the site', async () => {
    mount();
    await ready();
    expect(within(row(HEADLINE)).getByText('Category: Lamb · Always')).toBeTruthy();
    expect(within(row(HEADLINE)).getByText('Live')).toBeTruthy();
    // 14:00 UTC is midnight in Brisbane.
    expect(within(row('Boxing Day fruit boxes')).getByText(/26 Dec.* to 2 Jan/)).toBeTruthy();
    expect(within(row('Boxing Day fruit boxes')).getByText('Scheduled')).toBeTruthy();
    expect(
      within(row('Date Fest: date boxes from $12')).getByText(/Brand: Date Fest/),
    ).toBeTruthy();
    expect(screen.getByText('4 slides, 1 live now')).toBeTruthy();
  });

  it('calls no slide live that waits for its campaign, and says so in its panel', async () => {
    const answer = call.getMockImplementation()!;
    call.mockImplementation((method, path, body) =>
      path.startsWith('marketing/admin/content-campaigns?')
        ? Promise.resolve(
            ok({
              byCampaignDates: true,
              items: [
                {
                  id: IDS.live,
                  hidden: true,
                  campaigns: [
                    {
                      id: 'c1',
                      name: 'Grill week',
                      state: 'SCHEDULED',
                      startsAt: '2027-01-09T14:00:00Z',
                      endsAt: '2027-01-16T14:00:00Z',
                    },
                  ],
                },
              ],
            }),
          )
        : answer(method, path, body),
    );
    mount();
    await ready();
    expect(await within(row(HEADLINE)).findByText('Hidden by campaign')).toBeTruthy();
    expect(within(row(HEADLINE)).getByText(/“Grill week” starts 10 Jan/)).toBeTruthy();
    expect(screen.getByText('4 slides, 0 live now')).toBeTruthy();
    // Its switch still says it is on: the admin did not turn it off.
    expect(rowSwitch(HEADLINE).getAttribute('aria-checked')).toBe('true');
    press(HEADLINE);
    expect(dialog().getByText('Hidden until its campaign starts')).toBeTruthy();
    expect(dialog().queryByRole('link', { name: /Open campaign/ })).toBeNull();
  });

  it('gives no number of live slides when the campaigns could not be read', async () => {
    const answer = call.getMockImplementation()!;
    call.mockImplementation((method, path, body) =>
      path.startsWith('marketing/admin/content-campaigns?')
        ? Promise.resolve(refused('internal', 503))
        : answer(method, path, body),
    );
    mount();
    await ready();
    expect(await screen.findByText('4 slides')).toBeTruthy();
    // Only for the slide that would show: the others are not on the site anyway.
    expect(screen.getAllByText('Campaign dates not checked')).toHaveLength(1);
  });

  it('says what needs attention on the site, by slide name and in the Market time', async () => {
    mount(
      viewOf({
        warnings: [
          { code: 'no-live-slide' },
          { code: 'link-broken', slideId: IDS.broken },
          { code: 'ending-soon', slideId: IDS.live, endsAt: '2026-12-25T14:00:00Z' },
          { code: 'no-phone-picture', slideId: IDS.live },
        ],
      }),
    );
    await ready();
    const banner = within(
      screen.getByText('The published slider needs attention').closest('div')!.parentElement!,
    );
    expect(banner.getByText(/no slide of it is on the site now/u)).toBeTruthy();
    expect(banner.getByText(/^Fresh from the dairy: its link no longer opens/u)).toBeTruthy();
    // 14:00 UTC is midnight in Brisbane.
    expect(banner.getByText(/^Lamb and beef, ready for the grill ends 26 Dec/u)).toBeTruthy();
    expect(
      banner.getByText(/^Lamb and beef, ready for the grill has no phone picture/u),
    ).toBeTruthy();
    cleanup();
    mount();
    await ready();
    expect(screen.queryByText('The published slider needs attention')).toBeNull();
  });

  it('locks the switch of a slide with a broken link and opens it at the link', async () => {
    mount();
    await ready();
    expect(rowSwitch('Fresh from the dairy').disabled).toBe(true);
    expect(within(row('Fresh from the dairy')).getByText('Category is hidden')).toBeTruthy();
    press('Fix the link of Fresh from the dairy');
    expect(dialog().getByText(/Buyers do not see this category now/)).toBeTruthy();
    expect((document.activeElement as HTMLElement).dataset['field']).toBe('target');
  });

  it('still turns off a live slide whose link is broken only in the draft', async () => {
    const id = IDS.broken;
    mount(
      viewOf({ slides: { ...viewOf().slides, [id]: { on: true, link: 'live', site: 'live' } } }),
    );
    await ready();
    expect(button('Fix the link of Fresh from the dairy')).toBeTruthy();
    expect(rowSwitch('Fresh from the dairy').disabled).toBe(false);
    fireEvent.click(rowSwitch('Fresh from the dairy'));
    await waitFor(() => expect(writes().at(-1)![1]).toBe(`${API}/slides/${id}/turn-off`));
  });

  it('does not say a slide is on the site while the slider is paused', async () => {
    mount(viewOf({ status: 'paused', pausedAt: '2026-12-23T02:00:00Z' }));
    await ready();
    expect(within(row(HEADLINE)).getByText('On')).toBeTruthy();
    expect(screen.queryByText('On site now')).toBeNull();
  });

  it('switches a slide off at once, keeps the unsaved draft, and undoes it', async () => {
    mount();
    await ready();
    press('Move Boxing Day fruit boxes up');
    const off = { ...viewOf().slides, [IDS.live]: { on: false, link: 'live', site: 'off' } };
    // Another admin saved meanwhile: the answer is a version ahead.
    write = (path) =>
      ok(viewOf({ version: 9, ...(path.endsWith('off') ? { slides: off as never } : {}) }));
    fireEvent.click(rowSwitch(HEADLINE));
    const shown = vi.spyOn(toast, 'success');
    await waitFor(() => expect(rowSwitch(HEADLINE).getAttribute('aria-checked')).toBe('false'));
    expect(writes()).toEqual([['POST', `${API}/slides/${IDS.live}/turn-off`, {}, 'c1']]);
    await expectToast('Changed on the site.');
    // The order is still the draft's, and the next save is still judged against version 7.
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]![2]).toMatchObject({ expectedVersion: 7 });
    expect(sent().slides[0]!.id).toBe(IDS.scheduled);
    shown.mockRestore();
  });

  it('says at the slide why its switch was refused', async () => {
    mount();
    await ready();
    write = () => refused('storefront.slider-too-many-live');
    fireEvent.click(rowSwitch('Date Fest: date boxes from $12'));
    expect(
      await within(row('Date Fest: date boxes from $12')).findByText(
        /up to 8 slides at the same time/,
      ),
    ).toBeTruthy();
    expect(writes()[0]![1]).toBe(`${API}/slides/${IDS.picture}/turn-on`);
  });

  it('gives a slide that is not published no switch', async () => {
    mount();
    await ready();
    press('Add slide');
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    expect(within(row('Slide 5')).getByText('Not published yet')).toBeTruthy();
    expect(within(row('Slide 5')).queryByRole('switch')).toBeNull();
  });

  it('duplicates, makes a fallback, removes and puts back in place', async () => {
    mount();
    await ready();
    const act = (item: string) => {
      press(`Actions for ${HEADLINE}`);
      fireEvent.click(screen.getByRole('menuitem', { name: item }));
    };
    act('Use as fallback slide');
    expect(within(row(HEADLINE)).getByText('Fallback slide')).toBeTruthy();
    const shown = vi.spyOn(toast, 'success');
    act('Remove');
    await agree();
    expect(screen.queryByRole('button', { name: HEADLINE })).toBeNull();
    const undo = shown.mock.calls[0]![1]!.action!;
    shown.mockRestore();
    undo.onClick();
    await screen.findByRole('button', { name: HEADLINE });
    act('Duplicate');
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    const { slides, fallbackSlideId } = sent();
    expect(fallbackSlideId).toBe(IDS.live);
    expect(slides.map(({ headline }) => headline).slice(0, 3)).toEqual([
      HEADLINE,
      HEADLINE,
      'Boxing Day fruit boxes',
    ]);
    expect(new Set(slides.map(({ id }) => id)).size).toBe(5);
  });

  it('copies slides of another slider with ids of their own', async () => {
    mount();
    await ready();
    press('Add from another slider');
    fireEvent.click(await dialog().findByRole('checkbox', { name: HEADLINE }));
    expect(dialog().queryByRole('option', { name: 'Home top' })).toBeNull();
    fireEvent.click(dialog().getByRole('button', { name: 'Add 1 slide' }));
    press('Save draft');
    await waitFor(() => expect(writes()).toHaveLength(1));
    const copy = sent().slides[4]!;
    expect(copy).toEqual({ ...DOCUMENT.slides[0], id: copy.id });
    expect(copy.id).not.toBe(IDS.live);
  });
});

describe('the panel of a slide', () => {
  const openFirst = async (gates: Partial<SliderGates> = {}) => {
    mount(viewOf(), gates);
    await ready();
    press(HEADLINE);
  };

  it('edits the draft as the admin types; the preview follows and Done saves nothing', async () => {
    await openFirst();
    type(/^Headline/, 'Spring lamb');
    // The small drawing in the panel follows the typing; the window shows it at every size.
    expect(dialog().getAllByText('Spring lamb').length).toBeGreaterThan(1);
    const preview = openPreview(true);
    expect(within(preview.getByTestId('slider-preview')).getByText('Spring lamb')).toBeTruthy();
    fireEvent.click(preview.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('slider-preview')).toBeNull();
    expect(dialog().getByText('11 of 60')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    expect(writes()).toEqual([]);
    press('Save draft');
    await waitFor(() => expect(sent().slides[0]!.headline).toBe('Spring lamb'));
  });

  it('puts an uploaded picture in the draft by its id and shows a refusal with its reason', async () => {
    await openFirst();
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    const pick = () =>
      fireEvent.change(dialog().getByLabelText('Replace picture'), { target: { files: [file] } });
    upload.mockResolvedValueOnce({ kind: 'refused', reason: 'too-small', width: 640 });
    pick();
    await useCrop();
    expect(await dialog().findByText(/This picture is 640 px wide/)).toBeTruthy();
    upload.mockResolvedValueOnce({ kind: 'ready', imageId: uuid(201), preview: 'data:image/x' });
    pick();
    await useCrop();
    await waitFor(() => expect(dialog().queryByText(/640 px/)).toBeNull());
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() => expect(sent().slides[0]!.picture!.ref).toBe(uuid(201)));
    // The square picture is cut to the wide frame, in its middle.
    const [sentFile, phone, token, crop] = upload.mock.lastCall!;
    expect([sentFile, phone, token]).toEqual([file, null, 'c1']);
    expect(crop!.x).toBe(0);
    expect(crop!.width).toBe(1);
    expect(crop!.height).toBeCloseTo(3 / 8);
    expect(crop!.y).toBeCloseTo(5 / 16);
    // A new picture starts with its point in the centre.
    expect(sent().slides[0]!.picture!.focus).toEqual({ x: 50, y: 50 });
  });

  it('lets the admin move the frame and refuses a part too narrow for the library', async () => {
    await openFirst();
    bitmap = { width: 2000, height: 750 };
    fireEvent.change(dialog().getByLabelText('Replace picture'), {
      target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    });
    const crop = within(await screen.findByRole('dialog', { name: 'Choose the part to use' }));
    expect(await crop.findByText('The picture will be 2000 × 750 px.')).toBeTruthy();
    fireEvent.change(crop.getByLabelText('Frame size'), { target: { value: '40' } });
    expect(crop.getByText(/This part is 800 px wide; at least 960 px is needed/)).toBeTruthy();
    expect(crop.getByRole('button', { name: 'Use this part' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(crop.getByLabelText('Frame size'), { target: { value: '50' } });
    // The frame moves with the arrow keys, never past the edge of the picture.
    const frame = crop.getByRole('button', { name: /^Part to keep, starting 25% across/ });
    for (let n = 0; n < 8; n += 1) fireEvent.keyDown(frame, { key: 'ArrowLeft', shiftKey: true });
    // Its place is in its name, so a screen reader hears where it went.
    expect(crop.getByRole('button', { name: /^Part to keep, starting 0% across/ })).toBeTruthy();
    upload.mockResolvedValueOnce({ kind: 'ready', imageId: uuid(204), preview: 'data:image/x' });
    fireEvent.click(crop.getByRole('button', { name: 'Use this part' }));
    await waitFor(() => expect(upload).toHaveBeenCalled());
    const sentCrop = upload.mock.lastCall![3]!;
    expect(sentCrop.x).toBe(0);
    expect(sentCrop.width).toBeCloseTo(0.5);
  });

  it('says so when the picked file is not a picture it can open', async () => {
    await openFirst();
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('no')));
    fireEvent.change(dialog().getByLabelText('Replace picture'), {
      target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    });
    expect(await screen.findByText(/This picture cannot be opened/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(upload).not.toHaveBeenCalled();
  });

  it('keeps the important point and a phone picture with its own point', async () => {
    await openFirst();
    const ring = dialog().getByRole('button', { name: /^Important point, 50% across/ });
    fireEvent.keyDown(ring, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(ring, { key: 'ArrowUp' });
    expect(
      dialog().getByRole('button', { name: /^Important point, 60% across and 48% down/ }),
    ).toBeTruthy();
    // The preview keeps the same point in view.
    const preview = openPreview(true);
    expect(
      [...preview.getAllByRole('presentation', { hidden: true })].some(
        (img) => (img as HTMLImageElement).style.objectPosition === '60% 48%',
      ),
    ).toBe(true);
    bitmap = { width: 1200, height: 1500 };
    upload.mockResolvedValueOnce({ kind: 'ready', imageId: uuid(205), preview: 'data:image/x' });
    fireEvent.change(dialog().getByLabelText('Add phone picture'), {
      target: { files: [new File(['x'], 'tall.png', { type: 'image/png' })] },
    });
    expect(await screen.findByRole('dialog', { name: 'Choose the part for phones' })).toBeTruthy();
    await useCrop();
    // Sent as both sizes of one upload, so the library keeps its tall size.
    await waitFor(() => expect(upload.mock.lastCall?.[1]).toBe('same'));
    const phoneRing = await dialog().findByRole('button', { name: /^Important point, 50% across/ });
    fireEvent.keyDown(phoneRing, { key: 'ArrowDown', shiftKey: true });
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() =>
      expect(sent().slides[0]!.picture).toMatchObject({
        ref: PICTURE,
        focus: { x: 60, y: 48 },
        phone: { ref: uuid(205), focus: { x: 50, y: 60 } },
      }),
    );
  });

  it('moves the important point with a tap on a touch screen, never with a swipe', async () => {
    await openFirst();
    const ring = dialog().getByRole('button', { name: /^Important point, 50% across/ });
    const picture = ring.parentElement!;
    picture.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 }) as DOMRect;
    // A swipe to scroll the panel leaves the point where it was.
    fireEvent.pointerDown(picture, { pointerType: 'touch', clientX: 20, clientY: 80 });
    fireEvent.pointerMove(picture, { pointerType: 'touch', clientX: 20, clientY: 20 });
    fireEvent.pointerUp(picture, { pointerType: 'touch', clientX: 20, clientY: 20 });
    expect(
      dialog().getByRole('button', { name: /^Important point, 50% across and 50% down/ }),
    ).toBeTruthy();
    // A tap puts it there.
    fireEvent.pointerDown(picture, { pointerType: 'touch', clientX: 40, clientY: 30 });
    fireEvent.pointerUp(picture, { pointerType: 'touch', clientX: 42, clientY: 31 });
    expect(
      dialog().getByRole('button', { name: /^Important point, 21% across and 31% down/ }),
    ).toBeTruthy();
  });

  it('takes the phone picture away again', async () => {
    await openFirst();
    bitmap = { width: 1200, height: 1500 };
    upload.mockResolvedValueOnce({ kind: 'ready', imageId: uuid(206), preview: 'data:image/x' });
    fireEvent.change(dialog().getByLabelText('Add phone picture'), {
      target: { files: [new File(['x'], 'tall.png', { type: 'image/png' })] },
    });
    await useCrop();
    fireEvent.click(await dialog().findByRole('button', { name: 'Remove phone picture' }));
    await agree();
    expect(dialog().getByLabelText('Add phone picture')).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    // The draft is the saved one again: nothing to save.
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
  });

  it('saves nothing while a picture is on its way', async () => {
    await openFirst();
    let arrive: (sent: Awaited<ReturnType<typeof uploadLibraryPicture>>) => void = () => {};
    upload.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    fireEvent.change(dialog().getByLabelText('Replace picture'), {
      target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    });
    await useCrop();
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    fireEvent.submit(document.querySelector('form')!);
    expect(writes()).toEqual([]);
    act(() => arrive({ kind: 'ready', imageId: uuid(203), preview: 'data:image/x' }));
    await waitFor(() => expect(button('Save draft').getAttribute('aria-busy')).not.toBe('true'));
    press('Save draft');
    await waitFor(() => expect(sent().slides[0]!.picture!.ref).toBe(uuid(203)));
  });

  it('takes a ready-made picture', async () => {
    await openFirst();
    fireEvent.click(dialog().getByRole('button', { name: 'Ready-made pictures' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Meat' }));
    press('Use this picture');
    // The site cuts it like any other: so does the preview, around the point the admin marks.
    const ring = dialog().getByRole('button', { name: /^Important point, 50% across/ });
    fireEvent.keyDown(ring, { key: 'ArrowRight', shiftKey: true });
    const preview = openPreview(true);
    const drawn = preview
      .getAllByRole('presentation', { hidden: true })
      .find((img) => (img as HTMLImageElement).style.objectPosition === '60% 50%');
    expect(drawn?.className).toContain('object-cover');
    fireEvent.click(preview.getByRole('button', { name: 'Close' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() =>
      expect(sent().slides[0]!.picture).toMatchObject({ ref: 'meat', focus: { x: 60, y: 50 } }),
    );
  });

  it('asks a picture-only slide for a description, and takes a picture for each language', async () => {
    await openFirst();
    fireEvent.click(dialog().getByRole('radio', { name: 'Picture only' }));
    expect(dialog().queryByLabelText(/^Headline/)).toBeNull();
    expect(dialog().getByText(/Needed to publish: write every word/)).toBeTruthy();
    const language = await dialog().findByRole('combobox', { name: 'Language' });
    // A language that is switched off is not offered.
    expect([...language.querySelectorAll('option')].map(({ value }) => value)).toEqual([
      'ar',
      'fa',
    ]);
    fireEvent.change(language, { target: { value: 'fa' } });
    upload.mockResolvedValueOnce({ kind: 'ready', imageId: uuid(202), preview: 'data:image/x' });
    fireEvent.change(dialog().getByLabelText('Upload a picture'), {
      target: { files: [new File(['x'], 'b.png')] },
    });
    await useCrop();
    fireEvent.change(await dialog().findByLabelText('Describe the picture in Persian'), {
      target: { value: 'Persian words' },
    });
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() =>
      expect(sent().slides[0]!.picture).toEqual({
        ref: PICTURE,
        alt: null,
        focus: { x: 50, y: 50 },
        phone: null,
        languages: [{ language: 'fa', ref: uuid(202), alt: 'Persian words' }],
      }),
    );
  });

  it('opens a store picked by name; another kind first empties the link', async () => {
    await openFirst();
    fireEvent.click(dialog().getByRole('radio', { name: 'Store' }));
    fireEvent.click(dialog().getByRole('combobox', { name: 'Store' }));
    fireEvent.click(await screen.findByRole('option', { name: /Corner Dairy/ }));
    expect(await dialog().findByText(/Buyers do not see this store now/)).toBeTruthy();
    fireEvent.click(dialog().getByRole('radio', { name: 'Page' }));
    expect(screen.getAllByText(/Opens nothing · Always/)).toHaveLength(1);
    fireEvent.click(dialog().getByRole('combobox', { name: 'Page' }));
    fireEvent.click(await screen.findByRole('option', { name: /Offers/ }));
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() =>
      expect(sent().slides[0]!.target).toEqual({ kind: 'site-page', key: 'offers' }),
    );
  });

  it('does not offer a kind whose list this admin may not read', async () => {
    mount(viewOf(), { canPickStores: false, canPickBrands: false });
    await screen.findByText(/Category: Lamb/);
    press(HEADLINE);
    expect(dialog().queryByRole('radio', { name: 'Store' })).toBeNull();
    expect(dialog().queryByRole('radio', { name: 'Brand' })).toBeNull();
    expect(call.mock.calls.some(([, path]) => path.startsWith('sellers/'))).toBe(false);
  });

  it("reads dates on the Market's clock and refuses an end before the start", async () => {
    await openFirst();
    fireEvent.click(dialog().getByRole('radio', { name: 'Dates' }));
    type(/^Starts/, '2026-12-26T00:00');
    type(/^Ends/, '2026-12-25T00:00');
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    expect(dialog().getByText('The end must be after the start.')).toBeTruthy();
    expect(writes()).toEqual([]);
    type(/^Ends/, '2027-01-02T23:59');
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() =>
      expect(sent().slides[0]!.when).toEqual({
        kind: 'dates',
        startsAt: '2026-12-25T14:00:00Z',
        endsAt: '2027-01-02T13:59:00Z',
      }),
    );
  });

  it('sends a weekly end of 00:00 as the end of the day, and shows it as 00:00 again', async () => {
    await openFirst();
    fireEvent.click(dialog().getByRole('radio', { name: 'Every week' }));
    fireEvent.click(dialog().getByRole('checkbox', { name: 'Fri' }));
    type('From', '00:00');
    type('To', '00:00');
    expect(dialog().getByLabelText<HTMLInputElement>('To').value).toBe('00:00');
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() =>
      expect(sent().slides[0]!.when).toMatchObject({ kind: 'weekly', from: '00:00', to: '24:00' }),
    );
    // The saved 24:00 comes back into the field as 00:00.
    fireEvent.click(screen.getAllByRole('button', { name: HEADLINE })[0]!);
    expect(dialog().getByLabelText<HTMLInputElement>('To').value).toBe('00:00');
  });

  it('shows everything and changes nothing without the edit key', async () => {
    mount(viewOf(), { canEdit: false, canPublish: false });
    await ready();
    expect(
      screen.queryByRole('button', { name: /Save draft|Publish|Add slide|Send for/ }),
    ).toBeNull();
    press(`View ${HEADLINE}`);
    expect(dialog().getByLabelText<HTMLInputElement>(/^Headline/).disabled).toBe(true);
    // The pause key alone still takes a slide off the site.
    expect(rowSwitch(HEADLINE).disabled).toBe(false);
    expect(rowSwitch('Date Fest: date boxes from $12').disabled).toBe(true);
  });
});

describe('the preview', () => {
  it('offers Preview page beside it, only with the key of the pages', async () => {
    mount();
    press('Preview page');
    expect(await screen.findByRole('dialog', { name: 'Page preview of Home top' })).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', `${API}/pages`);
    cleanup();
    mount(viewOf(), { canPreviewPage: false });
    expect(screen.queryByRole('button', { name: 'Preview page' })).toBeNull();
    expect(button('Preview slider')).toBeTruthy();
  });

  it('opens from the header in a window and is not on the page before', async () => {
    mount();
    await ready();
    expect(screen.queryByTestId('slider-preview')).toBeNull();
    const preview = openPreview();
    expect(within(preview.getByTestId('slider-preview')).getByText(HEADLINE)).toBeTruthy();
    expect(preview.getAllByRole('button', { pressed: true })[0]!.textContent).toBe('Desktop');
    fireEvent.click(preview.getByRole('button', { name: 'Phone' }));
    expect(preview.getByRole('button', { name: 'Phone', pressed: true })).toBeTruthy();
    fireEvent.click(preview.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('slider-preview')).toBeNull();
  });

  it('shows what buyers get on another day, and keeps the day at another size', async () => {
    mount();
    await ready();
    const preview = openPreview();
    expect(preview.getByText('1 of 1')).toBeTruthy();
    fireEvent.change(preview.getByLabelText('Show as on'), {
      target: { value: '2030-12-27T10:00' },
    });
    expect(preview.getByText('1 of 2')).toBeTruthy();
    fireEvent.click(preview.getByRole('button', { name: 'Next slide' }));
    fireEvent.click(preview.getByRole('button', { name: 'Tablet' }));
    expect(preview.getByText('2 of 2')).toBeTruthy();
    expect(preview.getByText('Boxing Day fruit boxes')).toBeTruthy();
  });

  it('opens on the slide of the panel, also when buyers do not get it', async () => {
    mount();
    await ready();
    press('Fix the link of Fresh from the dairy');
    const preview = openPreview(true);
    expect(preview.getByText('Buyers do not see this slide then')).toBeTruthy();
  });

  it('says why there is no picture: none was added, or it could not be loaded', () => {
    const first = DOCUMENT.slides[0]!;
    const withPicture = (picture: typeof first.picture) =>
      viewOf({
        draft: {
          ...viewOf().draft,
          document: { ...DOCUMENT, slides: [{ ...first, style: 'beside', picture }] },
        },
      });
    const { unmount } = mount(withPicture(null));
    expect(openPreview().getByText(/^This slide has no picture/)).toBeTruthy();
    unmount();
    mount(withPicture(first.picture));
    const preview = openPreview();
    expect(preview.queryByText(/^This slide has no picture/)).toBeNull();
    fireEvent.error(preview.getByRole('presentation', { hidden: true }));
    expect(preview.getByText('The picture could not be loaded.')).toBeTruthy();
  });

  it('is there for an admin who may only read', async () => {
    mount(viewOf(), { canEdit: false, canPublish: false, canPause: false });
    await ready();
    expect(openPreview().getByTestId('slider-preview')).toBeTruthy();
  });
});

describe('publishing', () => {
  it('waits for a saved, complete draft and names what stops it', async () => {
    mount();
    await ready();
    write = () =>
      refused('storefront.slider-incomplete', 409, [
        { path: 'slides[2].target', code: 'category-hidden' },
      ]);
    press('Publish');
    fireEvent.click(dialog().getByRole('button', { name: 'Publish' }));
    fireEvent.click(await dialog().findByRole('button', { name: /^Fresh from the dairy › Opens/ }));
    expect(writes()[0]).toEqual(['POST', `${API}/publish`, { expectedVersion: 7 }, 'c1']);
    expect(dialog().getByRole('heading', { name: 'Edit slide' })).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press(`Move ${HEADLINE} down`);
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
  });

  it('is asked for by an admin who may not publish, once per draft', async () => {
    write = () =>
      ok(viewOf({ submitted: { at: '2026-12-23T02:00:00Z', by: { displayName: 'A' } } }));
    mount(viewOf(), { canPublish: false });
    await ready();
    press('Send for approval');
    fireEvent.click(dialog().getByRole('button', { name: 'Send for approval' }));
    await expectToast('Sent for approval.');
    expect(writes()[0]![1]).toBe(`${API}/submit`);
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
    expect(button('Send for approval').getAttribute('aria-disabled')).toBe('true');
  });

  it('leads from what is missing to the slide', async () => {
    mount(viewOf({ missing: [{ path: 'slides[3].picture.alt', code: 'incomplete' }] }));
    await ready();
    press(/› Picture: describe the picture$/);
    expect(dialog().getByLabelText('Describe the picture')).toBeTruthy();
  });

  it('offers a reload when another admin changed the slider', async () => {
    mount();
    await ready();
    write = () => refused('storefront.conflict');
    press(`Move ${HEADLINE} down`);
    press('Save draft');
    fireEvent.click(await screen.findByRole('button', { name: 'Reload the page' }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('pauses the slider, restores a version and keeps the display settings', async () => {
    mount();
    await ready();
    write = () => ok(viewOf({ status: 'paused', pausedAt: '2026-12-23T02:00:00Z' }));
    press('Pause');
    fireEvent.click(dialog().getByRole('button', { name: 'Pause slider' }));
    expect(await screen.findByText(/Buyers do not see any of its slides/)).toBeTruthy();
    expect(button('Resume')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    press('Restore version 2');
    fireEvent.click(dialog().getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(writes().at(-1)!.slice(1, 3)).toEqual([
        `${API}/restore`,
        { expectedVersion: 7, version: 2 },
      ]),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Display' }));
    fireEvent.click(screen.getByRole('radio', { name: 'High' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Off/ }));
    expect(screen.queryByLabelText('Changes every')).toBeNull();
    press('Save draft');
    await waitFor(() =>
      expect(sent().display).toEqual({
        height: 'high',
        indicator: 'dots',
        autoplay: 'off',
        seconds: 7,
        cardsPerView: 4,
        cardShape: 'square',
        title: null,
        seeAll: null,
      }),
    );
  });
});

describe('the Peek and Cards views (PR 2.1)', () => {
  it('turns a Hero into a Cards row: no autoplay, a title, cards per view and a shape', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: 'Display' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Cards/ }));
    expect(screen.queryByText('Moves by itself')).toBeNull();
    expect(screen.queryByText('Height')).toBeNull();
    fireEvent.change(screen.getByLabelText('Title above the row'), {
      target: { value: '  Ramadan picks ' },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Round' }));
    const preview = openPreview();
    expect(preview.getByTestId('slider-preview-cards')).toBeTruthy();
    fireEvent.click(preview.getByRole('button', { name: 'Close' }));
    press('Save draft');
    await waitFor(() => expect(sent().view).toBe('cards'));
    expect(sent().display).toEqual({
      height: 'medium',
      indicator: 'dots',
      autoplay: 'off',
      seconds: 7,
      cardsPerView: 4,
      cardShape: 'round',
      title: 'Ramadan picks',
      seeAll: null,
    });
  });

  it('keeps a Peek slider low or medium and draws the edge of the next slide', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: 'Display' }));
    fireEvent.click(screen.getByRole('radio', { name: 'High' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Peek/ }));
    expect(screen.queryByRole('radio', { name: 'High' })).toBeNull();
    const preview = openPreview();
    expect(preview.getByTestId('slider-preview-peek')).toBeTruthy();
    fireEvent.click(preview.getByRole('button', { name: 'Close' }));
    press('Save draft');
    await waitFor(() => expect(sent().view).toBe('peek'));
    expect(sent().display).toMatchObject({ height: 'medium', autoplay: 'off' });
  });

  it('names what a Cards row still needs before a publish', async () => {
    mount({
      ...viewOf(),
      draft: { ...viewOf().draft, document: { ...DOCUMENT, view: 'cards' } },
      missing: [
        { path: 'slides', code: 'too-few' },
        { path: '', code: 'too-many-live' },
      ],
    });
    await ready();
    expect(await screen.findByText(/add at least 3 cards/)).toBeTruthy();
    expect(screen.getByText(/more than 12 slides would be on the site/)).toBeTruthy();
  });
});

describe('a slide that follows an offer (PR 1.5)', () => {
  const OFFER = uuid(950);
  const PROMOTIONS = [
    { id: OFFER, name: 'Summer 10% off', code: null, testMode: false, displayStatus: 'ACTIVE' },
    { id: uuid(951), name: 'Coded deal', code: 'SAVE5', testMode: false, displayStatus: 'ACTIVE' },
    { id: uuid(952), name: 'Rehearsal', code: null, testMode: true, displayStatus: 'ACTIVE' },
    { id: uuid(953), name: 'Spring sale', code: null, testMode: false, displayStatus: 'ENDED' },
  ];
  const offerSlide = (offer: SliderDocument['slides'][number]['when']) => ({
    ...DOCUMENT,
    slides: [{ ...DOCUMENT.slides[0]!, when: offer }, ...DOCUMENT.slides.slice(1)],
  });

  it('picks a platform offer without a code and saves it with the offer line on', async () => {
    const reads = call.getMockImplementation()!;
    call.mockImplementation((method, path, body) =>
      path.startsWith('promotions/admin/promotions?')
        ? Promise.resolve(ok({ items: PROMOTIONS, total: PROMOTIONS.length }) as never)
        : reads(method, path, body),
    );
    mount();
    await ready();
    press(HEADLINE);
    fireEvent.click(dialog().getByRole('radio', { name: 'With an offer' }));
    fireEvent.click(dialog().getByRole('radio', { name: 'Platform offer' }));
    const select = await waitFor(() => {
      const field = dialog().getByLabelText<HTMLSelectElement>(/^Platform offer/, {
        selector: 'select',
      });
      expect(field.disabled).toBe(false);
      return field;
    });
    const names = [...select.options].map((option) => option.textContent);
    expect(names).toContain('Summer 10% off');
    for (const hidden of ['Coded deal', 'Rehearsal', 'Spring sale']) {
      expect(names).not.toContain(hidden);
    }
    fireEvent.change(select, { target: { value: OFFER } });
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    await waitFor(() =>
      expect(sent().slides[0]!.when).toEqual({
        kind: 'offer',
        offer: { kind: 'promotion', id: OFFER },
        showLine: true,
      }),
    );
    expect(call.mock.calls.find(([, path]) => path.startsWith('promotions/'))?.[1]).toBe(
      'promotions/admin/promotions?owner=PLATFORM' +
        '&type=CART_DISCOUNT,CO_FUNDED_CAMPAIGN,FLASH_SALE,CUSTOMER_GROUP&limit=100',
    );
  });

  it('refuses to save an offer slide before the offer is chosen', async () => {
    mount();
    await ready();
    press(HEADLINE);
    fireEvent.click(dialog().getByRole('radio', { name: 'With an offer' }));
    fireEvent.click(dialog().getByRole('radio', { name: 'Product on special' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Done' }));
    press('Save draft');
    expect(dialog().getByText('Choose the offer.')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('says why a slide waits: the tax ruling holds the first order discount', async () => {
    const document = offerSlide({ kind: 'offer', offer: { kind: 'first-order' }, showLine: true });
    mount(
      viewOf({
        draft: { ...viewOf().draft, document },
        published: { version: 5, document, publishedAt: '2026-12-22T01:00:00Z' },
        slides: { ...viewOf().slides, [IDS.live]: { on: true, link: 'live', site: 'offer-held' } },
        offers: {
          'first-order': {
            status: 'found',
            state: 'held',
            heldBy: 'tax-ruling',
            label: 'First order discount',
            startsAt: null,
            endsAt: null,
            timeZone: 'Australia/Brisbane',
            line: { kind: 'reward', reward: { kind: 'percent', bps: 1000 } },
          },
        },
      }),
      { canPickPromotions: false },
    );
    await ready();
    expect(within(row(HEADLINE)).getByText('Offer on hold')).toBeTruthy();
    expect(within(row(HEADLINE)).getByText(/While the first-order discount runs/)).toBeTruthy();
    press(HEADLINE);
    expect(dialog().getByText(/wait for the tax ruling in this Market/)).toBeTruthy();
    expect(
      dialog().getByText('The line will say: 10% off, with its conditions and end date'),
    ).toBeTruthy();
    // It never stands in for the others.
    expect(dialog().queryByRole('option', { name: HEADLINE })).toBeNull();
  });

  it('never offers an offer slide as the fallback', async () => {
    const document = offerSlide({
      kind: 'offer',
      offer: { kind: 'product-special', productId: uuid(77) },
      showLine: false,
    });
    mount(viewOf({ draft: { ...viewOf().draft, document } }));
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: 'Display' }));
    const fallback = screen.getByLabelText<HTMLSelectElement>(/If no slide is live/, {
      selector: 'select',
    });
    expect([...fallback.options].map((option) => option.textContent)).not.toContain(HEADLINE);
  });
});
