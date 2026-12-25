import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  MAX_CAMPAIGN_CONTENT_READ,
  type CampaignContentFacts,
  type CampaignContentRef,
} from '../contracts/storefront-campaign.facade';
import { hasNoEnd, popupStatusOf, readTargeting } from '../domain/popups';
import { showcaseStatusOf } from '../domain/showcases';
import {
  slideEndOf,
  slideHasEnded,
  slideStartOf,
  type SliderDocument,
  type SliderSlide,
} from '../domain/sliders';
import type { PageRecord } from './ports/page.repository';
import { sliderVersionKey, type SliderRecord } from './ports/slider.store';
import type { StorefrontDependencies } from './storefront-dependencies';

// What a marketing campaign shows of the site content linked to it (marketing plan PR 4.2): the
// state each piece has by its own rules. Nothing here changes content, and no other module is
// asked, so a slide that follows an offer is judged by its slider and switch alone.

type Facts = readonly CampaignContentFacts[];

/** The well-formed ids of these refs, each once. */
function idsOf<T extends string>(refs: readonly CampaignContentRef[]): readonly Id<T>[] {
  if (refs.length > MAX_CAMPAIGN_CONTENT_READ) throw new RangeError('too much campaign content');
  const ids = new Set<Id<T>>();
  for (const { id } of refs) {
    const parsed = parseId<T>(id);
    if (parsed.ok) ids.add(parsed.value);
  }
  return [...ids];
}

const passed = (at: Temporal.Instant | null, now: Temporal.Instant): boolean =>
  at !== null && Temporal.Instant.compare(at, now) <= 0;

export function campaignPages(
  deps: StorefrontDependencies,
  context: CallContext,
  refs: readonly CampaignContentRef[],
): Promise<Result<Facts, never>> {
  const { market } = context;
  const now = deps.clock.now();
  const ids = idsOf<'StorefrontPage'>(refs);
  return deps.unitOfWork.run<Facts, never>(
    market,
    async () => {
      if (ids.length === 0) return ok([]);
      const pages = (await deps.pages.pagesByIds(market, ids)).filter(
        (page) => page.kind === 'dynamic',
      );
      const found = pages.map((page) => page.id);
      const published = new Set(
        (await deps.pages.summaries(market, found)).flatMap((one) =>
          one.publishedVersionNo === null ? [] : [one.pageId],
        ),
      );
      const waiting = new Map(
        (deps.schedules === undefined ? [] : await deps.schedules.activeOf(market, found)).map(
          (schedule) => [schedule.pageId, schedule] as const,
        ),
      );
      return ok(
        pages.map((page): CampaignContentFacts => {
          // Before its first publish a page appears when its schedule says so.
          const first = published.has(page.id) ? undefined : waiting.get(page.id);
          return {
            kind: 'PAGE',
            id: page.id,
            slideId: null,
            name: page.title,
            detail: page.slug === null ? null : `/l/${page.slug}`,
            status:
              first !== undefined && page.archivedAt === null
                ? 'scheduled'
                : pageStatusOf(page, published.has(page.id), now),
            startsAt: first === undefined ? page.startsAt : laterOf(page.startsAt, first.publishAt),
            endsAt: first?.revertAt ?? page.endsAt,
            placed: true,
            areas: null,
          };
        }),
      );
    },
    { readOnly: true },
  );
}

const laterOf = (a: Temporal.Instant | null, b: Temporal.Instant): Temporal.Instant =>
  a !== null && Temporal.Instant.compare(a, b) > 0 ? a : b;

function pageStatusOf(
  page: PageRecord,
  published: boolean,
  now: Temporal.Instant,
): CampaignContentFacts['status'] {
  if (page.archivedAt !== null) return 'archived';
  if (!published) return 'draft';
  if (passed(page.endsAt, now)) return 'ended';
  return page.startsAt === null || passed(page.startsAt, now) ? 'live' : 'scheduled';
}

export function campaignPopups(
  deps: StorefrontDependencies,
  context: CallContext,
  refs: readonly CampaignContentRef[],
): Promise<Result<Facts, never>> {
  const { market } = context;
  const now = deps.clock.now();
  const ids = idsOf<'StorefrontPopup'>(refs);
  return deps.unitOfWork.run<Facts, never>(
    market,
    async () => {
      const facts: CampaignContentFacts[] = [];
      for (const id of ids) {
        const popup = await deps.popups.findPopup(market, id);
        if (popup === null) continue;
        // What buyers get is the approved version; before the first approval, the draft.
        const versionId = popup.liveVersionId ?? popup.draftVersionId;
        const [version] =
          versionId === null ? [] : await deps.popups.versionsByIds(market, [versionId]);
        const targeting = version === undefined ? null : readTargeting(version.targeting);
        facts.push({
          kind: 'POPUP',
          id,
          slideId: null,
          name: popup.internalName,
          detail: null,
          status: popupStatusOf(popup, now),
          startsAt: popup.startsAt,
          endsAt: hasNoEnd(popup.endsAt) ? null : popup.endsAt,
          placed: true,
          areas: targeting?.areas ?? [],
        });
      }
      return ok(facts);
    },
    { readOnly: true },
  );
}

export function campaignShowcases(
  deps: StorefrontDependencies,
  context: CallContext,
  refs: readonly CampaignContentRef[],
): Promise<Result<Facts, never>> {
  const { market } = context;
  const now = deps.clock.now();
  const ids = idsOf<'StorefrontShowcase'>(refs);
  return deps.unitOfWork.run<Facts, never>(
    market,
    async () => {
      const facts: CampaignContentFacts[] = [];
      const showcases = ids.length === 0 ? [] : await deps.showcases.findShowcases(market, ids);
      for (const showcase of showcases) {
        facts.push({
          kind: 'SHOWCASE',
          id: showcase.id,
          slideId: null,
          name: showcase.internalName,
          detail: null,
          status: showcaseStatusOf(showcase, now),
          startsAt: showcase.startsAt,
          endsAt: showcase.endsAt,
          placed: (await deps.showcases.usesOf(market, showcase.id)).some(
            (use) => use.versionState === 'published' && use.enabled,
          ),
          areas: null,
        });
      }
      return ok(facts);
    },
    { readOnly: true },
  );
}

/** The words an admin knows a slide by; null: it has only a picture without a description. */
const slideWords = ({ headline, label, text, picture }: SliderSlide): string | null =>
  headline ?? label ?? text ?? picture?.alt ?? null;

interface SliderDocuments {
  /** The newest version: the working copy. */
  readonly draft: SliderDocument | null;
  readonly published: SliderDocument | null;
}

/** The working copy and the published version of these sliders, by slider id. Inside a unit. */
async function documentsOf(
  deps: StorefrontDependencies,
  context: CallContext,
  sliders: readonly SliderRecord[],
): Promise<ReadonlyMap<string, SliderDocuments>> {
  const refs = sliders.flatMap(({ id, version, publishedVersion }) => [
    { sliderId: id, version },
    ...(publishedVersion === null || publishedVersion === version
      ? []
      : [{ sliderId: id, version: publishedVersion }]),
  ]);
  const versions = refs.length === 0 ? null : await deps.sliders.versions(context.market, refs);
  const read = (sliderId: SliderRecord['id'], version: number | null) =>
    version === null
      ? null
      : (versions?.get(sliderVersionKey({ sliderId, version }))?.document ?? null);
  return new Map(
    sliders.map(({ id, version, publishedVersion }) => [
      id,
      { draft: read(id, version), published: read(id, publishedVersion) },
    ]),
  );
}

export function campaignSlides(
  deps: StorefrontDependencies,
  context: CallContext,
  refs: readonly CampaignContentRef[],
): Promise<Result<Facts, never>> {
  const { market } = context;
  const now = deps.clock.now();
  const ids = idsOf<'StorefrontSlider'>(refs);
  return deps.unitOfWork.run<Facts, never>(
    market,
    async () => {
      const sliders = ids.length === 0 ? [] : await deps.sliders.findMany(market, ids);
      const found = sliders.map((slider) => slider.id);
      const documents = await documentsOf(deps, context, sliders);
      const off = await deps.sliders.slidesOff(market, found);
      const placed = await deps.sliders.shownOnPages(market, found);
      const byId = new Map(sliders.map((slider) => [slider.id as string, slider] as const));
      return ok(
        refs.flatMap((ref): CampaignContentFacts[] => {
          const slider = byId.get(ref.id);
          const document = documents.get(ref.id);
          if (slider === undefined || document === undefined) return [];
          const named = (one: SliderSlide) => one.id === ref.slideId;
          const shown = document.published?.slides.find(named);
          const slide = shown ?? document.draft?.slides.find(named);
          if (slide === undefined) return [];
          const isOff = off.get(slider.id)?.has(slide.id) ?? false;
          return [
            {
              kind: 'SLIDE',
              id: slider.id,
              slideId: slide.id,
              name: slider.name,
              detail: slideWords(slide),
              status: slideStatusOf(slider, slide, { published: shown !== undefined, isOff }, now),
              startsAt: slideStartOf(slide),
              endsAt: slideEndOf(slide),
              placed: placed.has(slider.id),
              areas: null,
            },
          ];
        }),
      );
    },
    { readOnly: true },
  );
}

function slideStatusOf(
  slider: SliderRecord,
  slide: SliderSlide,
  { published, isOff }: { readonly published: boolean; readonly isOff: boolean },
  now: Temporal.Instant,
): CampaignContentFacts['status'] {
  if (!published) return slider.submittedVersion === slider.version ? 'pending' : 'draft';
  if (slider.pausedAt !== null || isOff) return 'paused';
  if (slideHasEnded(slide, now)) return 'ended';
  const start = slideStartOf(slide);
  return start === null || passed(start, now) ? 'live' : 'scheduled';
}

/** One slide an admin can pick by name, with the slider that holds it. */
export interface SlideChoice {
  readonly sliderId: Id<'StorefrontSlider'>;
  readonly sliderName: string;
  readonly slideId: string;
  /** Its place in the slider, from 1. */
  readonly position: number;
  readonly words: string | null;
}

/** Every slide of the working copies of the Market's sliders (at most 100 sliders). */
export function slideChoices(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<readonly SlideChoice[], never>> {
  return deps.unitOfWork.run<readonly SlideChoice[], never>(
    context.market,
    async () => {
      const sliders = await deps.sliders.list(context.market);
      const documents = await documentsOf(deps, context, sliders);
      return ok(
        sliders.flatMap((slider) =>
          (documents.get(slider.id)?.draft?.slides ?? []).map((slide, index) => ({
            sliderId: slider.id,
            sliderName: slider.name,
            slideId: slide.id,
            position: index + 1,
            words: slideWords(slide),
          })),
        ),
      );
    },
    { readOnly: true },
  );
}
