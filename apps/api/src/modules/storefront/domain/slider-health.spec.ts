import { Temporal } from '@mondapac/shared-kernel';
import { sliderTextPrefix, sliderTextsOf, sliderTitleIn, slideWordsIn } from './slider-texts';
import { MAX_ALERT_KEYS, newAlerts, sliderWarnings, type SliderWarning } from './slider-warnings';
import { EMPTY_SLIDER, type SliderSlide } from './sliders';

const NOW = Temporal.Instant.from('2026-12-23T00:00:00Z');
const SLIDER = '01990000-0000-7000-8000-000000000051';
const slide = (id: string, over: Partial<SliderSlide> = {}): SliderSlide => ({
  id,
  style: 'beside',
  textSide: 'start',
  background: 'plain',
  picture: null,
  label: null,
  headline: 'Eid table',
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' },
  show: { device: 'all', categories: [], sellers: [] },
  sponsored: false,
  ...over,
});

describe('slider texts', () => {
  it('keys each word under one prefix per slider, and skips an empty one', () => {
    const texts = sliderTextsOf(SLIDER, {
      ...EMPTY_SLIDER,
      slides: [slide('a', { label: '  ', buttonLabel: 'Shop {now}' })],
    });
    expect(sliderTextPrefix(SLIDER)).toBe(`page.s-${SLIDER}.`);
    expect(texts).toEqual([
      { key: `page.s-${SLIDER}.a.headline`, english: 'Eid table' },
      { key: `page.s-${SLIDER}.a.button`, english: "Shop '{'now'}'" },
    ]);
  });

  it('translates the section title of a Peek or Cards row, never of a Hero', () => {
    const row = (view: 'hero' | 'cards') => ({
      ...EMPTY_SLIDER,
      view,
      display: { ...EMPTY_SLIDER.display, title: 'Fresh this week' },
      slides: [],
    });
    expect(sliderTextsOf(SLIDER, row('cards'))).toEqual([
      { key: `page.s-${SLIDER}.title`, english: 'Fresh this week' },
    ]);
    expect(sliderTextsOf(SLIDER, row('hero'))).toEqual([]);
    expect(
      sliderTitleIn(SLIDER, 'Fresh this week', { [`page.s-${SLIDER}.title`]: 'تازه های هفته' }),
    ).toBe('تازه های هفته');
  });

  it('reads a fitting translation, and the English for a missing or too long one', () => {
    const words = slideWordsIn(SLIDER, slide('a', { text: 'Fresh' }), {
      [`page.s-${SLIDER}.a.headline`]: 'سفره عید',
      [`page.s-${SLIDER}.a.text`]: 'x'.repeat(5000),
    });
    expect(words).toMatchObject({ headline: 'سفره عید', text: 'Fresh', label: null });
    expect(slideWordsIn(SLIDER, slide('a'), null).headline).toBe('Eid table');
  });
});

describe('slider warnings', () => {
  const facts = (over: Partial<Parameters<typeof sliderWarnings>[0]> = {}) => ({
    document: { ...EMPTY_SLIDER, slides: [slide('a')] },
    paused: false,
    shown: true,
    off: new Set<string>(),
    links: new Map(),
    tall: new Set<string>(),
    now: NOW,
    ...over,
  });

  it('gives none for a draft or a paused slider, and no "no live slide" off a page', () => {
    const allOff = { off: new Set(['a']) };
    expect(sliderWarnings(facts(allOff))).toEqual([{ code: 'no-live-slide' }]);
    expect(sliderWarnings(facts({ ...allOff, shown: false }))).toEqual([]);
    expect(sliderWarnings(facts({ ...allOff, paused: true }))).toEqual([]);
    expect(sliderWarnings(facts({ document: null }))).toEqual([]);
  });

  it('counts a slide as ending soon up to 72 hours before its end', () => {
    const ends = (hours: number) =>
      facts({
        document: {
          ...EMPTY_SLIDER,
          slides: [
            slide('a', {
              when: { kind: 'dates', startsAt: null, endsAt: NOW.add({ hours }).toString() },
            }),
          ],
        },
      });
    expect(sliderWarnings(ends(72))).toEqual([
      { code: 'ending-soon', slideId: 'a', endsAt: NOW.add({ hours: 72 }).toString() },
    ]);
    expect(sliderWarnings(ends(73))).toEqual([]);
  });

  describe('of a slide with no phone picture', () => {
    const REF = '01990000-0000-7000-8000-000000000052';
    const PICTURE: NonNullable<SliderSlide['picture']> = {
      ref: REF,
      alt: null,
      focus: { x: 50, y: 50 },
      phone: null,
      languages: [],
    };
    const WARNED = [{ code: 'no-phone-picture', slideId: 'a' }];
    const of = (
      over: Partial<SliderSlide> = {},
      more: Parameters<typeof facts>[0] = {},
      view: 'hero' | 'peek' | 'cards' = 'hero',
    ) =>
      sliderWarnings(
        facts({
          document: { ...EMPTY_SLIDER, view, slides: [slide('a', { picture: PICTURE, ...over })] },
          ...more,
        }),
      );

    it('warns in Hero and Peek; a card draws its wide picture on every screen', () => {
      expect(of()).toEqual(WARNED);
      expect(of({}, {}, 'peek')).toEqual(WARNED);
      expect(of({}, {}, 'cards')).toEqual([]);
      expect(of({ picture: { ...PICTURE, ref: 'meat-seafood' } })).toEqual(WARNED);
    });

    it('is quiet with a tall picture, no picture, or on wide screens only', () => {
      const phone = { ref: REF, focus: { x: 50, y: 50 } };
      expect(of({ picture: { ...PICTURE, phone } })).toEqual([]);
      expect(of({}, { tall: new Set([REF]) })).toEqual([]);
      expect(of({ picture: null })).toEqual([]);
      const on = (device: 'phone' | 'desktop') => ({ show: { ...slide('a').show, device } });
      expect(of(on('desktop'))).toEqual([]);
      expect(of(on('phone'))).toEqual(WARNED);
    });

    it('warns before the slide starts, never once it is over, off or its link is broken', () => {
      const dates = (startsAt: number | null, endsAt: number | null): Partial<SliderSlide> => ({
        when: {
          kind: 'dates',
          startsAt: startsAt === null ? null : NOW.add({ hours: startsAt }).toString(),
          endsAt: endsAt === null ? null : NOW.add({ hours: endsAt }).toString(),
        },
      });
      const quiet = { shown: false };
      expect(of(dates(24, null), quiet)).toEqual(WARNED);
      expect(of(dates(null, -1), quiet)).toEqual([]);
      expect(of({}, { ...quiet, off: new Set(['a']) })).toEqual([]);
      const target = { kind: 'product', id: REF } as SliderSlide['target'];
      expect(
        of({ target }, { ...quiet, links: new Map([['a', 'product-not-live' as const]]) }),
      ).toEqual([{ code: 'link-broken', slideId: 'a' }]);
      expect(of({ target }, quiet)).toEqual([]);
    });

    it('stays one warning while the fallback stands by', () => {
      const slides = [slide('a', { picture: PICTURE }), slide('b')];
      const document = { ...EMPTY_SLIDER, fallbackSlideId: 'a', slides };
      expect(sliderWarnings(facts({ document }))).toEqual(WARNED);
      expect(sliderWarnings(facts({ document, off: new Set(['b']) }))).toEqual(WARNED);
    });

    it('keeps every key of a full slider that ends soon', () => {
      const endsAt = NOW.add({ hours: 24 }).toString();
      const slides = Array.from({ length: 30 }, (_, index) =>
        slide(`s${index}`, { picture: PICTURE, when: { kind: 'dates', startsAt: null, endsAt } }),
      );
      const warnings = sliderWarnings(facts({ document: { ...EMPTY_SLIDER, slides } }));
      const { ring, keep } = newAlerts(warnings, new Set());
      expect(ring).toEqual(['ending-soon', 'no-phone-picture']);
      expect(keep).toHaveLength(60);
      expect(newAlerts(warnings, new Set(keep)).ring).toEqual([]);
    });
  });

  it('rings each new warning once, one alert per kind, and again after it was gone', () => {
    const broken = (id: string): SliderWarning => ({ code: 'link-broken', slideId: id });
    const first = newAlerts([broken('a'), broken('b')], new Set());
    expect(first).toEqual({ ring: ['link-broken'], keep: ['link-broken:a', 'link-broken:b'] });
    expect(newAlerts([broken('a')], new Set(first.keep))).toEqual({
      ring: [],
      keep: ['link-broken:a'],
    });
    expect(newAlerts([broken('b')], new Set(['link-broken:a'])).ring).toEqual(['link-broken']);
    const many = Array.from({ length: 80 }, (_, index) => broken(`s${index}`));
    expect(newAlerts(many, new Set()).keep).toHaveLength(MAX_ALERT_KEYS);
  });
});
