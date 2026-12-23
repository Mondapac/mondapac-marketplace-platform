import { describe, expect, it } from 'vitest';
import {
  addSlides,
  cleaned,
  copyOfSlide,
  mapProblems,
  newSlide,
  newSlideId,
  orderSlides,
  placeOf,
  removeSlide,
  runsAt,
  shownAt,
  validate,
  withLiveState,
} from './slider-document.ts';
import { DOCUMENT, IDS, LIMITS, slideOf, viewOf } from '../../../test/sliders-data.ts';

const dates = (startsAt: string | null, endsAt: string | null) =>
  ({ kind: 'dates', startsAt, endsAt }) as const;
const at = (iso: string) => Date.parse(iso);

describe('editing the slides', () => {
  it('gives a new slide and a copy an id of their own, as the API takes it', () => {
    const slide = newSlide();
    const copy = copyOfSlide(slide);
    expect(slide.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(newSlideId(Date.parse('2026-12-23T00:00:00Z'))).toMatch(/^01a2a032-9800-7/u);
    expect(copy).toEqual({ ...slide, id: copy.id });
    expect(copy.id).not.toBe(slide.id);
  });

  it('adds after a slide, orders, and removes the fallback with its slide', () => {
    const extra = slideOf(IDS.fresh);
    const added = addSlides(DOCUMENT, [extra], IDS.live);
    expect(added.slides.map(({ id }) => id).slice(0, 2)).toEqual([IDS.live, IDS.fresh]);
    expect(addSlides(DOCUMENT, [extra]).slides.at(-1)).toBe(extra);
    const removed = removeSlide({ ...added, fallbackSlideId: IDS.fresh }, IDS.fresh);
    expect(removed).toEqual(DOCUMENT);
    expect(
      removeSlide({ ...DOCUMENT, fallbackSlideId: IDS.live }, IDS.broken).fallbackSlideId,
    ).toBe(IDS.live);
    const back = DOCUMENT.slides.map(({ id }) => id).reverse();
    expect(orderSlides(DOCUMENT, back).slides.map(({ id }) => id)).toEqual(back);
  });

  it('sends texts trimmed, and null for an empty one', () => {
    const [slide] = cleaned({
      ...DOCUMENT,
      slides: [
        slideOf(IDS.live, {
          headline: '  Fruit ',
          text: '   ',
          picture: {
            ref: 'fruits',
            alt: ' ',
            focus: { x: 10, y: 90 },
            phone: { ref: 'tall', focus: { x: 5, y: 5 } },
            languages: [{ language: 'fa', ref: 'fruits', alt: ' A ' }],
          },
        }),
      ],
    }).slides;
    expect(slide).toMatchObject({
      headline: 'Fruit',
      text: null,
      picture: {
        alt: null,
        focus: { x: 10, y: 90 },
        phone: { ref: 'tall', focus: { x: 5, y: 5 } },
        languages: [{ alt: 'A' }],
      },
    });
  });
});

describe('checks before a save', () => {
  it('finds long texts, markup and wrong dates by their place', () => {
    const document = {
      ...DOCUMENT,
      slides: [
        slideOf(IDS.live, {
          headline: 'x'.repeat(61),
          label: '<b>',
          when: dates('2026-12-25T00:00:00Z', '2026-12-25T00:00:00Z'),
        }),
        slideOf(IDS.fresh, { when: dates(null, null) }),
      ],
    };
    expect(validate(document, LIMITS)).toEqual({
      'slides[0].headline': 'too-long',
      'slides[0].label': 'markup',
      'slides[0].when.endsAt': 'before-start',
      'slides[1].when': 'required',
    });
    expect(validate(DOCUMENT, LIMITS)).toEqual({});
  });

  it("reads the API's problems and places", () => {
    expect(
      mapProblems([
        { path: 'document.slides[2].text', code: 'url' },
        { path: 'document.slides[2].text', code: 'markup' },
        { path: 'document', code: 'size' },
        { path: 'document.view', code: 'brand-new-code' },
      ]),
    ).toEqual({ 'slides[2].text': 'url', '': 'size', view: 'invalid' });
    expect(placeOf('slides[12].picture.languages[0].alt')).toEqual({
      index: 12,
      field: 'picture.languages[0].alt',
    });
    expect(placeOf('slides').index).toBeNull();
  });
});

describe('what buyers would get at a moment', () => {
  it('counts the start in and the end out, and lets either end be open', () => {
    const slide = slideOf(IDS.live, {
      when: dates('2026-12-25T00:00:00Z', '2026-12-26T00:00:00Z'),
    });
    expect(runsAt(slide, at('2026-12-24T23:59:59Z'))).toBe(false);
    expect(runsAt(slide, at('2026-12-25T00:00:00Z'))).toBe(true);
    expect(runsAt(slide, at('2026-12-26T00:00:00Z'))).toBe(false);
    expect(runsAt({ ...slide, when: dates(null, '2026-12-26T00:00:00Z') }, 0)).toBe(true);
  });

  it('shows the fallback only while nothing else runs', () => {
    const document = { ...DOCUMENT, fallbackSlideId: IDS.live };
    const now = at('2026-12-23T00:00:00Z');
    const ids = (shows: (id: string) => boolean) =>
      shownAt(document, now, ({ id }) => shows(id)).map(({ id }) => id);
    expect(ids(() => true)).toEqual([IDS.broken, IDS.picture]);
    expect(ids((id) => id === IDS.live)).toEqual([IDS.live]);
    expect(ids(() => false)).toEqual([]);
  });
});

describe('the answer of a switch beside an edited draft', () => {
  const next = viewOf({
    version: 9,
    status: 'paused',
    pausedAt: '2026-12-23T02:00:00Z',
    slides: {},
  });

  it('takes the live state but keeps the version when another admin saved meanwhile', () => {
    // With the newer version the next save would overwrite the other admin's draft.
    expect(withLiveState(viewOf(), next)).toEqual({
      ...viewOf(),
      status: 'paused',
      pausedAt: '2026-12-23T02:00:00Z',
      slides: {},
    });
  });

  it('takes the whole answer when nobody did', () => {
    const same = { ...next, version: 7 };
    expect(withLiveState(viewOf(), same)).toBe(same);
  });
});
