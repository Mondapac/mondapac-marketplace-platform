import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { LiveSlider } from '../../contracts/storefront.facade';
import { MAX_SLIDERS_PER_PAGE } from '../../domain/placements';
import { slideStatuses } from '../../domain/sliders';
import type { SliderLinkStatus } from '../../domain/slider-targets';
import { campaignShowings, slideRef } from '../campaign-display';
import { sliderVersionKey } from '../ports/slider.store';
import type { StorefrontDependencies } from '../storefront-dependencies';

type Deps = Pick<StorefrontDependencies, 'unitOfWork' | 'sliders' | 'clock' | 'campaignDisplay'>;

/**
 * The slides buyers may be shown now, per slider among `ids` (at most
 * {@link MAX_SLIDERS_PER_PAGE}; anything else or a malformed id is simply not found), for
 * engagement to count only real slides (slider PR 4.1). A slider is answered when it is published,
 * not paused and not archived in the call's Market; its slides are those of the published version
 * that are switched on, inside their dates and inside the time of their campaigns (the fallback included: it is shown while no other
 * slide is). Whether a link is still live is not asked here, so no owner is asked: a slide whose
 * link broke a moment ago may still be counted. Every other slider is left out, all alike. One
 * read-only unit, three reads.
 */
export async function liveSlides(
  deps: Deps,
  context: CallContext,
  input: { readonly ids: readonly string[] },
): Promise<Result<readonly LiveSlider[], never>> {
  const asked = Array.isArray(input?.ids) ? input.ids.slice(0, MAX_SLIDERS_PER_PAGE) : [];
  const ids = [
    ...new Set(
      asked.flatMap((value) => {
        const parsed = typeof value === 'string' ? parseId<'StorefrontSlider'>(value) : null;
        return parsed !== null && parsed.ok ? [parsed.value] : [];
      }),
    ),
  ];
  if (ids.length === 0) return ok([]);
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<readonly LiveSlider[], never>(
    market,
    async () => {
      const shown = (await deps.sliders.findMany(market, ids)).flatMap((slider) =>
        slider.pausedAt === null && slider.publishedVersion !== null
          ? [{ id: slider.id, version: slider.publishedVersion }]
          : [],
      );
      if (shown.length === 0) return ok([]);
      const versions = await deps.sliders.versions(
        market,
        shown.map(({ id, version }) => ({ sliderId: id, version })),
      );
      const off = await deps.sliders.slidesOff(
        market,
        shown.map(({ id }) => id),
      );
      return ok(
        shown.flatMap(({ id, version }): LiveSlider[] => {
          const document = versions.get(sliderVersionKey({ sliderId: id, version }))?.document;
          if (document == null) return [];
          // Every link counts as live here: see above.
          const links = new Map<string, SliderLinkStatus>(
            document.slides.map((slide) => [slide.id, 'live']),
          );
          const statuses = slideStatuses(document, off.get(id) ?? new Set(), links, now);
          const slideIds = document.slides.flatMap((slide) =>
            ['live', 'standby'].includes(statuses.get(slide.id) ?? '') ? [slide.id] : [],
          );
          return [{ id: id, slideIds }];
        }),
      );
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const refs = read.value.flatMap(({ id, slideIds }) => slideIds.map((one) => slideRef(id, one)));
  const campaigns = await campaignShowings(deps, context, refs, now);
  return ok(
    read.value.map(({ id, slideIds }) => ({
      id,
      slideIds: slideIds.filter((one) => campaigns.of(slideRef(id, one)).shows),
    })),
  );
}
