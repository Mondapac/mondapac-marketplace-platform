import { Temporal } from '@mondapac/shared-kernel';
import type { Problems } from './fields';
import { publicSliderOf, type SliderSiteFacts } from './slider-public';
import { nextChange, sliderSchedule, slideSpans } from './slider-schedule';
import { sliderWarnings } from './slider-warnings';
import {
  EMPTY_SLIDER,
  parseSlider,
  readStoredSlider,
  slidesForPage,
  slideStatuses,
  tooManyLive,
  type SliderDocument,
} from './sliders';

// Slider PR 3.1: weekly hours, and who a slide is shown to (device, categories, stores). Two
// Markets: Brisbane (no daylight saving) and a synthetic one in Auckland's zone, which changes its
// clock, so a test that only passes for one zone is caught.

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
/** Wednesday 23 December 2026, 10:00 in Brisbane, 13:00 in Auckland. */
const NOW = Temporal.Instant.from('2026-12-23T00:00:00Z');

const slide = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  style: 'beside',
  textSide: 'start',
  background: 'plain',
  picture: null,
  label: null,
  headline: `Slide ${n}`,
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' },
  show: { device: 'all', categories: [], sellers: [] },
  sponsored: false,
  ...over,
});
const weekly = (
  days: number[],
  from: string,
  to: string,
  window: Record<string, unknown> = {},
) => ({
  when: { kind: 'weekly', days, from, to, startsAt: null, endsAt: null, ...window },
});
const parse = (slides: unknown[], over: Record<string, unknown> = {}): SliderDocument => {
  const problems: Problems = [];
  const parsed = parseSlider(problems, '', { ...EMPTY_SLIDER, slides, ...over });
  expect(problems).toEqual([]);
  return parsed!;
};
const problemsOf = (slides: unknown[]) => {
  const problems: Problems = [];
  expect(parseSlider(problems, 'document', { ...EMPTY_SLIDER, slides })).toBeNull();
  return problems.map(({ path, code }) => `${path}: ${code}`);
};
const none = new Set<string>();
const noLinks = new Map();

describe.each([
  { market: 'AU', zone: 'Australia/Brisbane', offset: 10 },
  { market: 'ZZ', zone: 'Pacific/Auckland', offset: 13 },
])('a weekly slide in market $market', ({ zone, offset }) => {
  /** The instant of a wall-clock time of this Market on a December 2026 day. */
  const local = (day: number, time: string) =>
    Temporal.PlainDateTime.from(`2026-12-${String(day).padStart(2, '0')}T${time}`)
      .toZonedDateTime(zone)
      .toInstant();

  it('keeps the days, the hours and an open window, and refuses what it cannot read', () => {
    const document = parse([slide(1, weekly([7, 4, 5, 6], '06:00', '21:00'))]);
    expect(document.slides[0]!.when).toEqual({
      kind: 'weekly',
      days: [4, 5, 6, 7],
      from: '06:00',
      to: '21:00',
      startsAt: null,
      endsAt: null,
    });
    expect(problemsOf([slide(1, weekly([], '06:00', '21:00'))])).toEqual([
      'document.slides[0].when.days: count',
    ]);
    expect(problemsOf([slide(1, weekly([8], '6:00', '06:00'))])).toEqual([
      'document.slides[0].when.days[0]: enum',
      'document.slides[0].when.from: format',
    ]);
    expect(problemsOf([slide(1, weekly([1], '06:00', '06:00'))])).toEqual([
      'document.slides[0].when.to: same-as-from',
    ]);
    expect(
      problemsOf([
        slide(
          1,
          weekly([1], '06:00', '07:00', { startsAt: NOW.toString(), endsAt: NOW.toString() }),
        ),
      ]),
    ).toEqual(['document.slides[0].when.endsAt: before-start']);
    expect(
      problemsOf([slide(1, { when: { kind: 'weekly', days: [1], from: '06:00', to: '07:00' } })]),
    ).toEqual([
      'document.slides[0].when.startsAt: required',
      'document.slides[0].when.endsAt: required',
    ]);
  });

  it('is live inside its hours, waits between them, and is never guessed without a zone', () => {
    // Wednesday is day 3.
    const document = parse([
      slide(1, weekly([3], '09:00', '12:00')),
      slide(2, weekly([4, 5], '09:00', '12:00')),
      // From 22:00 to 02:00: Tuesday night runs into Wednesday.
      slide(3, weekly([2], '22:00', '02:00')),
    ]);
    const statuses = (now: Temporal.Instant, z: string | null = zone) => [
      ...slideStatuses(document, none, noLinks, now, new Map(), z).values(),
    ];
    expect(statuses(local(23, '10:00'))).toEqual(['live', 'scheduled', 'scheduled']);
    expect(statuses(local(23, '01:30'))).toEqual(['scheduled', 'scheduled', 'live']);
    expect(statuses(local(23, '12:00'))).toEqual(['scheduled', 'scheduled', 'scheduled']);
    expect(statuses(local(24, '09:00'))).toEqual(['scheduled', 'live', 'scheduled']);
    expect(statuses(NOW, null)).toEqual(['unknown', 'unknown', 'unknown']);
    // Outside its window it is scheduled or ended, whatever the hour.
    const windowed = parse([
      slide(1, weekly([3], '09:00', '12:00', { startsAt: local(30, '00:00').toString() })),
      slide(2, weekly([3], '09:00', '12:00', { endsAt: local(23, '09:30').toString() })),
    ]);
    expect([
      ...slideStatuses(windowed, none, noLinks, local(23, '10:00'), new Map(), zone).values(),
    ]).toEqual(['scheduled', 'ended']);
    expect(offset).toBeGreaterThan(0);
  });

  it('counts weekly slides at the moments they are on together, not over their whole window', () => {
    // Eight slides every Thursday and eight more every Friday never meet: the Hero limit is 8.
    const thursday = Array.from({ length: 8 }, (_, n) =>
      slide(n + 1, weekly([4], '09:00', '17:00')),
    );
    const friday = Array.from({ length: 8 }, (_, n) =>
      slide(n + 20, weekly([5], '09:00', '17:00')),
    );
    const apart = parse([...thursday, ...friday]);
    expect(tooManyLive(apart, none, NOW, zone)).toBe(false);
    // Without a zone each counts for its whole window: refused, never too few.
    expect(tooManyLive(apart, none, NOW, null)).toBe(true);
    // A ninth that meets the Thursday ones on Thursday afternoon is too many.
    const meets = parse([...thursday, slide(40, weekly([4], '16:00', '18:00'))]);
    expect(tooManyLive(meets, none, NOW, zone)).toBe(true);
    // ...unless it starts after their hours end.
    const after = parse([...thursday, slide(40, weekly([4], '17:00', '18:00'))]);
    expect(tooManyLive(after, none, NOW, zone)).toBe(false);
    // A dated slide that starts next week meets a weekly hour then.
    const later = parse([
      ...thursday.slice(1),
      slide(41, { when: { kind: 'dates', startsAt: local(31, '10:00').toString(), endsAt: null } }),
      slide(42, weekly([4], '09:00', '10:00', { startsAt: local(29, '00:00').toString() })),
    ]);
    expect(tooManyLive(later, none, NOW, zone)).toBe(true);
  });

  it('counts 30 weekly slides with their own windows quickly (Mohammad, PR 3.1 review)', () => {
    // Each slide has its own first and last week, so there are 60 moments to look 8 days past.
    const many = parse(
      Array.from({ length: 30 }, (_, n) =>
        slide(n + 100, {
          ...weekly([1, 2, 3, 4, 5, 6, 7], '06:00', '23:00', {
            startsAt: local(24 + (n % 7), `${String(n % 20).padStart(2, '0')}:00`).toString(),
            endsAt: NOW.add({ hours: 24 * (40 + n) }).toString(),
          }),
        }),
      ),
    );
    const started = performance.now();
    const answer = tooManyLive(many, none, NOW, zone);
    const took = performance.now() - started;
    expect(answer).toBe(true);
    // Before the fix this took about 23 seconds; a generous bound for a slow CI machine.
    expect(took).toBeLessThan(1500);
    const schedule = performance.now();
    sliderSchedule(many, none, NOW, NOW.add({ hours: 24 * 30 }), zone);
    expect(performance.now() - schedule).toBeLessThan(1500);
  });

  it('lays out its hours over the next days, with the gaps and the next change', () => {
    const document = parse(
      [
        slide(1, weekly([4], '18:00', '02:00')),
        slide(2, {
          when: {
            kind: 'dates',
            startsAt: local(26, '00:00').toString(),
            endsAt: local(28, '00:00').toString(),
          },
        }),
        slide(3),
      ],
      { fallbackSlideId: uuid(3) },
    );
    const from = local(23, '00:00');
    const to = local(30, '00:00');
    expect(slideSpans(document.slides[0]!, from, to, zone)).toEqual([
      { start: local(24, '18:00'), end: local(25, '02:00') },
    ]);
    const schedule = sliderSchedule(document, none, from, to, zone);
    expect(schedule.slides.map((entry) => entry.fallback)).toEqual([false, false, true]);
    expect(schedule.gaps).toEqual([
      { start: from, end: local(24, '18:00') },
      { start: local(25, '02:00'), end: local(26, '00:00') },
      { start: local(28, '00:00'), end: to },
    ]);
    expect(nextChange(schedule, local(23, '10:00'), to)).toEqual({
      at: local(24, '18:00'),
      starts: 1,
      ends: 0,
    });
    // A switched-off slide is never on.
    expect(sliderSchedule(document, new Set([uuid(1)]), from, to, zone).slides[0]!.spans).toEqual(
      [],
    );
  });

  it.each([
    ['17:00', local(25, '17:00')],
    ['00:00', local(25, '00:00')],
  ])('ends at 24:00, the end of the same day, when it starts at %s', (hour, start) => {
    // Friday 25 December.
    const document = parse([slide(1, weekly([5], hour, '24:00'))]);
    expect(slideSpans(document.slides[0]!, local(23, '00:00'), local(30, '00:00'), zone)).toEqual([
      { start, end: local(26, '00:00') },
    ]);
  });

  it('counts slides that end at 24:00 and slides that start then as one after the other', () => {
    const full = (from: number, days: number[], hours: [string, string]) =>
      Array.from({ length: 6 }, (_, i) => slide(from + i, weekly(days, ...hours)));
    // The publish check: six until Friday midnight, six from then on, never twelve at once.
    const after = parse([...full(1, [5], ['17:00', '24:00']), ...full(7, [6], ['00:00', '09:00'])]);
    expect(tooManyLive(after, none, NOW, zone)).toBe(false);
  });

  it('warns of a weekly slide whose last day is near', () => {
    const document = parse([
      slide(1, weekly([3], '09:00', '12:00', { endsAt: local(24, '12:00').toString() })),
    ]);
    expect(
      sliderWarnings({
        document,
        paused: false,
        shown: true,
        off: none,
        links: noLinks,
        tall: none,
        now: local(23, '10:00'),
        zone,
      }),
    ).toEqual([{ code: 'ending-soon', slideId: uuid(1), endsAt: local(24, '12:00').toString() }]);
  });
});

describe('who a slide is shown to', () => {
  const CATEGORY = uuid(0xc1);
  const CHILD = uuid(0xc2);
  const STORE = uuid(0xe1);
  const facts: SliderSiteFacts = {
    publishedInfoPages: new Set(),
    liveLandingPages: new Map(),
    categories: new Map(),
    products: new Map(),
    sellerSlugs: new Map(),
    brandSlugs: new Map(),
  };

  it('keeps the device and the limits, refuses repeats and more than 20', () => {
    const document = parse([
      slide(1, { show: { device: 'phone', categories: [CATEGORY], sellers: [STORE] } }),
    ]);
    expect(document.slides[0]!.show).toEqual({
      device: 'phone',
      categories: [CATEGORY],
      sellers: [STORE],
    });
    expect(
      problemsOf([
        slide(1, { show: { device: 'tablet', categories: [CATEGORY, CATEGORY], sellers: ['x'] } }),
      ]),
    ).toEqual([
      'document.slides[0].show.device: enum',
      'document.slides[0].show.categories[1]: duplicate',
      'document.slides[0].show.sellers[0]: format',
    ]);
    const many = Array.from({ length: 21 }, (_, n) => uuid(0x100 + n));
    expect(
      problemsOf([slide(1, { show: { device: 'all', categories: many, sellers: [] } })]),
    ).toEqual(['document.slides[0].show.categories: count']);
  });

  it('reads a version stored before 3.1 as shown everywhere', () => {
    const { show, ...old } = slide(1);
    expect(show).toBeDefined();
    expect(readStoredSlider({ ...EMPTY_SLIDER, slides: [old] })?.slides[0]!.show).toEqual({
      device: 'all',
      categories: [],
      sellers: [],
    });
  });

  it('keeps a limited slide only on its category, one below it, or its store', () => {
    const document = parse(
      [
        slide(1),
        slide(2, { show: { device: 'all', categories: [CATEGORY], sellers: [] } }),
        slide(3, { show: { device: 'all', categories: [], sellers: [STORE] } }),
      ],
      { fallbackSlideId: uuid(3) },
    );
    const ids = (page: { categoryPath: string[]; sellerId: string | null }) =>
      slidesForPage(document, page).slides.map((entry) => entry.id);
    expect(ids({ categoryPath: [], sellerId: null })).toEqual([uuid(1)]);
    expect(ids({ categoryPath: [CHILD, CATEGORY], sellerId: null })).toEqual([uuid(1), uuid(2)]);
    expect(ids({ categoryPath: [], sellerId: STORE })).toEqual([uuid(1), uuid(3)]);
    // The fallback is dropped with its slide.
    expect(
      slidesForPage(document, { categoryPath: [], sellerId: null }).fallbackSlideId,
    ).toBeNull();
  });

  it('gives buyers the device, leaves out what the page does not show, and hides weekly slides off their hours', () => {
    const document = parse([
      slide(1, { show: { device: 'desktop', categories: [], sellers: [] } }),
      slide(2, { show: { device: 'all', categories: [CATEGORY], sellers: [] } }),
      slide(3, weekly([4], '09:00', '12:00')),
    ]);
    const shown = (page?: { categoryPath: string[]; sellerId: string | null }) =>
      publicSliderOf(uuid(0x99), document, {
        off: none,
        facts,
        language: null,
        now: NOW,
        zone: 'Australia/Brisbane',
        ...(page === undefined ? {} : { page }),
      })?.slides.map((entry) => [entry.id, entry.device]);
    expect(shown()).toEqual([[uuid(1), 'desktop']]);
    expect(shown({ categoryPath: [CATEGORY], sellerId: null })).toEqual([
      [uuid(1), 'desktop'],
      [uuid(2), 'all'],
    ]);
  });
});
