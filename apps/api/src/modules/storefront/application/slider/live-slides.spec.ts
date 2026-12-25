import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { EMPTY_SLIDER, SHOW_EVERYWHERE, type SliderSlide } from '../../domain/sliders';
import { slideRef } from '../campaign-display';
import { MemoryCampaignDisplay } from '../memory-campaign-display';
import { liveSlides } from './live-slides';
import { MemorySliderStore } from './memory-slider-store';

// Which slides engagement may count (slider PR 4.1), in both Market fixtures: only a published,
// unpaused, unarchived slider of the caller's Market answers, with its slides that are on and
// inside their dates (the fallback while it stands by too); a draft-only, paused, archived, unknown
// or other-Market slider is left out alike, and a malformed id is simply not found.

const T0 = Temporal.Instant.from('2026-12-23T12:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ADMIN = id<'Account'>(0xad);
const HOME = id<'StorefrontSlider'>(0x51);
const DRAFT = id<'StorefrontSlider'>(0x52);
const PAUSED = id<'StorefrontSlider'>(0x53);
const ARCHIVED = id<'StorefrontSlider'>(0x54);

const slide = (n: number, over: Partial<SliderSlide> = {}): SliderSlide => ({
  id: id(n),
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
  sponsored: false,
  show: SHOW_EVERYWHERE,
  ...over,
});

describe.each(['AU', 'ZZ'] as const)('the slides engagement may count in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const buyer = testCallContext(market, 'anonymous');
  const stamp = { at: T0, by: ADMIN };
  let store: MemorySliderStore;
  let clock: FixedClock;
  let unitOfWork: FakeUnitOfWork;

  const add = async (
    sliderId: Id<'StorefrontSlider'>,
    slides: SliderSlide[],
    options: { published?: boolean; fallback?: string; inMarket?: typeof market } = {},
  ) => {
    const record = {
      document: { ...EMPTY_SLIDER, slides, fallbackSlideId: options.fallback ?? null },
      restoredFrom: null,
      changedAt: T0,
      changedBy: ADMIN,
    };
    const where = options.inMarket ?? market;
    await store.create(
      where,
      { id: sliderId, name: 'A slider' },
      { ...record, version: 1, kind: 'draft' },
    );
    if (options.published !== false) {
      await store.append(where, sliderId, { ...record, version: 2, kind: 'published' });
    }
  };
  const read = async (ids: readonly string[]) => {
    const result = await liveSlides({ unitOfWork, sliders: store, clock }, buyer, { ids });
    if (!result.ok) throw new Error('refused');
    return result.value.map((slider) => [slider.id, slider.slideIds]);
  };

  beforeEach(() => {
    store = new MemorySliderStore();
    clock = new FixedClock(T0);
    unitOfWork = new FakeUnitOfWork();
  });

  it('answers the slides that are on and inside their dates, in one read-only unit', async () => {
    const at = (hours: number) => T0.add({ hours }).toString();
    await add(HOME, [
      slide(1),
      slide(2),
      slide(3, { when: { kind: 'dates', startsAt: at(1), endsAt: null } }),
      slide(4, { when: { kind: 'dates', startsAt: null, endsAt: at(-1) } }),
    ]);
    await store.switchSlide(market, HOME, id(2), false, stamp);
    expect(await read([HOME])).toEqual([[HOME, [id(1)]]]);
    expect(unitOfWork.units).toEqual([{ market: code, options: { readOnly: true } }]);
    clock.set(T0.add({ hours: 2 }));
    expect(await read([HOME])).toEqual([[HOME, [id(1), id(3)]]]);
  });

  it('leaves out the slides whose campaigns do not run now', async () => {
    await add(HOME, [slide(1), slide(2), slide(3)]);
    const campaignDisplay = new MemoryCampaignDisplay();
    const at = (hours: number) => T0.add({ hours });
    campaignDisplay.hold(slideRef(HOME, id(1)), { start: at(-1), end: at(1) });
    campaignDisplay.hold(slideRef(HOME, id(2)), { start: at(-2), end: at(-1) });
    const read = async () =>
      liveSlides({ unitOfWork, sliders: store, clock, campaignDisplay }, buyer, { ids: [HOME] });
    expect(await read()).toEqual({ ok: true, value: [{ id: HOME, slideIds: [id(1), id(3)] }] });
    campaignDisplay.down = true;
    expect(await read()).toEqual({ ok: true, value: [{ id: HOME, slideIds: [] }] });
  });

  it('counts the fallback both while it stands by and while it is shown alone', async () => {
    await add(HOME, [slide(1), slide(9)], { fallback: id(9) });
    expect(await read([HOME])).toEqual([[HOME, [id(1), id(9)]]]);
    await store.switchSlide(market, HOME, id(1), false, stamp);
    expect(await read([HOME])).toEqual([[HOME, [id(9)]]]);
  });

  it('leaves out, alike, a draft, paused, archived, unknown, other-Market or malformed slider', async () => {
    await add(HOME, [slide(1)]);
    await add(DRAFT, [slide(2)], { published: false });
    await add(PAUSED, [slide(3)]);
    await store.setPaused(market, PAUSED, true, stamp);
    await add(ARCHIVED, [slide(4)]);
    await store.archive(market, ARCHIVED, stamp);
    const elsewhere = id<'StorefrontSlider'>(0x55);
    await add(elsewhere, [slide(5)], { inMarket: other });
    expect(await read([DRAFT, PAUSED, HOME, ARCHIVED, elsewhere, 'not-an-id'])).toEqual([
      [HOME, [id(1)]],
    ]);
  });

  it('reads at most 6 sliders, and nothing at all for no valid id', async () => {
    const ids = Array.from({ length: 7 }, (_, n) => id<'StorefrontSlider'>(0x60 + n));
    for (const [n, sliderId] of ids.entries()) await add(sliderId, [slide(0x100 + n)]);
    expect((await read(ids)).map(([sliderId]) => sliderId)).toEqual(ids.slice(0, 6));
    unitOfWork.units.length = 0;
    expect(await read(['x', 42 as unknown as string])).toEqual([]);
    expect(unitOfWork.units).toEqual([]);
  });
});
