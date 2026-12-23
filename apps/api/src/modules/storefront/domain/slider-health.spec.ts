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
