import { createHash } from 'node:crypto';
import { err, ok, uuidV7 } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { StorefrontSlidesMoved } from '../../domain/audit';
import { FOOTER_SITE_PAGES } from '../../domain/footer';
import {
  firstBannerOf,
  holdsSlider,
  withHomeSlider,
  type HomeContent,
} from '../../domain/home-slider';
import { readContent, storedLayout } from '../../domain/layout';
import { storedPlacements } from '../../domain/placements';
import { sitePlaceOf } from '../../domain/site-paths';
import {
  HOME_POSITION,
  moveSlides,
  type MovedSlider,
  type MovingBanner,
  type MovingSlide,
  type MovingVersion,
} from '../../domain/slide-move';
import type { SliderTarget } from '../../domain/slider-targets';
import {
  readContent as readSlideContent,
  readPlacements as readSlidePlacements,
} from '../../domain/slides';
import { templateOf, type TemplateDefinition } from '../../domain/templates';
import { HOME_KEY } from './home-top';
import { publishPageInUnit } from '../page-flow';
import { syncReferences } from '../page-references';
import type { PageRecord, Stamp } from '../ports/page.repository';
import type { SlideRecord, SlideVersionRecord } from '../ports/slide.repository';
import type { SliderMoveRecord } from '../ports/slider.store';
import type { StorefrontDependencies } from '../storefront-dependencies';
import { sliderTextsChanged } from './slider-events';

// `storefront.move-slides-to-sliders` (system, slider design v5 section 11, PR 1.4): today's slides
// (CMS › Slides) become sliders, once per Market, in one unit: either all of it or nothing.
//
// - One slider per position of the old library (`domain/slide-move.ts`); `home.hero` is Home top.
// - Home top goes first into the home page's Top, through the page editor's own writes: the
//   published version gets a new published copy with it (any draft stays a draft), and a draft
//   gets it too, with its layout revision raised, so an admin editing it is told the page changed.
// - The first banner, which stood in for today's slider while no slide was live, is switched off
//   and becomes Home top's fallback slide.
// - The old slide tables are only read: the release before this one still serves them.
// - A row in `slider_moves` says it is done; a second run, or a second worker, changes nothing.

/** The account the move writes as: not a person, so the page history names nobody. */
export const SLIDE_MOVE_EDITOR = '00000000-0000-7000-8000-000000000000' as Id<'Account'>;

/** Old slides read, newest first: far more than any Market holds. */
const MAX_OLD_SLIDES = 2000;

export interface SlidesMoveReport {
  /** False when the Market's move was already done. */
  readonly moved: boolean;
  readonly sliders: number;
  readonly slides: number;
  readonly skipped: number;
  /** What Home top went into: the published home page and its draft, only the draft, or nothing. */
  readonly home: 'published' | 'draft' | 'none';
  /** Why Home top is not on the home page (it waits in the library); null: placed, or none made. */
  readonly notPlaced: string | null;
}

export type SlidesMoveFailure =
  | { readonly code: 'access.denied' }
  /** Another run claimed the move at the same moment, or the library had no room. */
  | { readonly code: 'storefront.conflict' }
  | { readonly code: 'storefront.sliders-full' };

const NOT_MOVED: SlidesMoveReport = {
  moved: false,
  sliders: 0,
  slides: 0,
  skipped: 0,
  home: 'none',
  notPlaced: null,
};

/** Home top's name when the home page could not take it: the Sliders list then says so. */
export const NOT_PLACED_NAME = 'Home top (not on the home page yet)';

/** A version 7 id made from the Market and a seed alone, so a rerun names the same slide. */
function stableId(marketId: string, seed: string): string {
  const hash = createHash('sha256').update(`${marketId}/slide-move/${seed}`, 'utf8').digest();
  return uuidV7(0, new Uint8Array(hash.subarray(0, 10)));
}

/** An old version as the move reads it; null when its stored content no longer reads. */
function movingVersion(
  slide: SlideRecord,
  version: SlideVersionRecord | undefined,
): MovingVersion | null {
  if (version === undefined) return null;
  const content = readSlideContent(slide.kind, version.content);
  if (content === null) return null;
  return {
    content,
    startsAt: version.startsAt,
    endsAt: version.endsAt,
    pinned: version.pinned,
    sponsored: version.sponsored,
    placements: readSlidePlacements(version.placements).map((placement) => ({
      position: placement.position,
      sortOrder: placement.sortOrder,
      autoplay: placement.autoplay,
    })),
  };
}

/** Every old slide that is not archived, with its live and waiting versions and its order. */
async function oldSlides(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<MovingSlide[]> {
  const market = context.market;
  const slides = (await deps.slides.listSlides(market, MAX_OLD_SLIDES)).filter(
    (slide) => slide.state !== 'archived',
  );
  const ids = slides.flatMap((slide) =>
    [slide.liveVersionId, slide.draftVersionId].filter((id) => id !== null),
  );
  const versions = new Map(
    (await deps.slides.versionsByIds(market, ids)).map((version) => [version.id, version]),
  );
  const moving: MovingSlide[] = [];
  for (const slide of slides) {
    const live =
      slide.liveVersionId === null ? null : movingVersion(slide, versions.get(slide.liveVersionId));
    const draft =
      slide.draftVersionId === null || slide.draftVersionId === slide.liveVersionId
        ? null
        : movingVersion(slide, versions.get(slide.draftVersionId));
    if (live === null && draft === null) continue;
    const projected =
      slide.state === 'approved' ? await deps.slides.placementsOf(market, slide.id) : [];
    moving.push({
      id: slide.id,
      kind: slide.kind,
      state: slide.state as MovingSlide['state'],
      live,
      draft,
      sortOrders: new Map(projected.map((row) => [row.position, row.sortOrder])),
    });
  }
  return moving;
}

/** A site address as a slide's target, asked of the owners; null when it is not one. */
async function targetOfAddress(
  deps: StorefrontDependencies,
  context: CallContext,
  address: unknown,
): Promise<SliderTarget | null> {
  const place = sitePlaceOf([], 'href', address);
  if (place === null) return null;
  try {
    switch (place.kind) {
      case 'page': {
        const page = place.page;
        if (page.kind === 'info-page') return { kind: 'info-page', key: page.key };
        if (page.kind !== 'site-page') return null;
        // A page buyers cannot open would hide the slide: it keeps its words without a link.
        const live = FOOTER_SITE_PAGES.some((entry) => entry.key === page.key && entry.live);
        return live ? { kind: 'site-page', key: page.key } : null;
      }
      case 'product':
        return { kind: 'product', id: place.id };
      case 'category': {
        const tree = await deps.siteTargets.categories(context, null);
        const found = tree?.find((category) => category.slug === place.slug);
        return found === undefined ? null : { kind: 'category', id: found.id };
      }
      case 'seller': {
        const seller = await deps.siteTargets.sellerOfSlug(context, place.slug);
        return seller?.id == null ? null : { kind: 'seller', id: seller.id };
      }
      case 'brand': {
        const brand = await deps.siteTargets.brandOfSlug(context, place.slug);
        return brand?.id == null ? null : { kind: 'brand', id: brand.id };
      }
      case 'landing-page': {
        const page = await deps.unitOfWork.run(
          context.market,
          async () => ok(await deps.pages.findBySlug(context.market, place.slug)),
          { readOnly: true },
        );
        return page.ok && page.value !== null && page.value.kind === 'dynamic'
          ? { kind: 'landing-page', id: page.value.id }
          : null;
      }
    }
  } catch {
    // An owner that does not answer leaves the slide without a link, never with a guess.
    return null;
  }
}

/** The home page's first banner, read outside the unit so its address can be asked about. */
async function homeBanner(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<MovingBanner | null> {
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const page = await deps.pages.findSystemPage(context.market, HOME_KEY);
      if (page === null) return ok(null);
      const published = await deps.pages.findPublished(context.market, page.id);
      if (published === null) return ok(null);
      const template = templateOf(page.templateKey);
      return ok(firstBannerOf(template, readContent(template, published).placements));
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return null;
  const { placement } = read.value;
  const config = placement.config;
  return {
    slideId: stableId(context.market.marketId, placement.id),
    title: config.title,
    subtitle: config.subtitle,
    ctaLabel: config.ctaLabel,
    image: config.image,
    textPlacement: config.textPlacement,
    textAlign: config.textAlign,
    target: await targetOfAddress(deps, context, config.href),
  };
}

/** Writes one moved slider: its first version, the published one, its switches and its draft. */
async function writeSlider(
  deps: StorefrontDependencies,
  context: CallContext,
  moved: MovedSlider,
  stamp: Stamp,
): Promise<Id<'StorefrontSlider'> | 'full' | 'busy'> {
  const market = context.market;
  const id = deps.ids.next<'StorefrontSlider'>();
  const record = { restoredFrom: null, changedAt: stamp.at, changedBy: stamp.by };
  const first = moved.published ?? moved.draft!;
  const created = await deps.sliders.create(
    market,
    { id, name: moved.name },
    { ...record, version: 1, kind: 'draft', document: first },
  );
  if (created !== 'created') return created;
  let version = 1;
  if (moved.published !== null) {
    version += 1;
    await deps.sliders.append(market, id, {
      ...record,
      version,
      kind: 'published',
      document: moved.published,
    });
    // Its words go to translation like any published slider's (PR 4.2).
    await deps.outbox.append(context, [sliderTextsChanged(id, version, stamp.at)]);
    for (const slideId of moved.off) {
      await deps.sliders.switchSlide(market, id, slideId, false, stamp);
    }
    if (moved.draft !== null) {
      version += 1;
      await deps.sliders.append(market, id, {
        ...record,
        version,
        kind: 'draft',
        document: moved.draft,
      });
    }
  }
  return id;
}

/** The content with Home top first; null when the home page has no room for it. */
function placed(
  deps: StorefrontDependencies,
  template: TemplateDefinition,
  content: HomeContent,
  sliderId: string,
): HomeContent | null {
  return withHomeSlider(template, content, sliderId, {
    placement: deps.ids.next<'StorefrontPlacement'>(),
    section: deps.ids.next<'StorefrontSection'>(),
  });
}

/**
 * Puts Home top first into the home page: a published copy with it, and the draft (if any) changed
 * in place. Answers the published version's number, or a refusal of the page's own checks.
 */
async function placeOnHome(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  sliderId: Id<'StorefrontSlider'>,
  stamp: Stamp,
): Promise<Result<{ readonly versionNo: number | null; readonly draft: boolean }, string>> {
  const market = context.market;
  const template = templateOf(page.templateKey);
  let versionNo: number | null = null;
  const published = await deps.pages.findPublished(market, page.id);
  if (published !== null) {
    const next = placed(deps, template, readContent(template, published), sliderId);
    if (next === null) return err('storefront.slot-full');
    const done = await publishPageInUnit(deps, context, {
      ref: { kind: 'id', id: page.id },
      frozen: {
        placements: storedPlacements(next.placements),
        layout: next.layout === null ? null : storedLayout(next.layout),
        layoutRevision: published.layoutRevision,
        settings: null,
        source: null,
      },
      stamp,
      navigation: false,
    });
    if (!done.ok) return err(done.error.code);
    versionNo = done.value.versionNo;
  }
  const draft = await deps.pages.findDraft(market, page.id);
  if (draft !== null) {
    const content = readContent(template, draft);
    if (!holdsSlider(content.placements, sliderId)) {
      const next = placed(deps, template, content, sliderId);
      // A draft with no room keeps its own Top while the published page holds Home top; with no
      // published page Home top would be on no page at all, so it waits in the library instead.
      if (next === null) {
        return versionNo === null ? err('storefront.slot-full') : ok({ versionNo, draft: false });
      }
      await deps.pages.updateDraft(
        market,
        draft.id,
        storedPlacements(next.placements),
        stamp,
        false,
        {
          layout: next.layout === null ? null : storedLayout(next.layout),
          revision: draft.layoutRevision + 1,
        },
      );
      await deps.pages.updatePage(market, page.id, {}, stamp);
      await syncReferences(deps, context, page, template);
    }
  }
  // A home page row with neither version: Home top is on no page, and waits in the library.
  if (versionNo === null && draft === null) return err('storefront.nothing-to-publish');
  return ok({ versionNo, draft: draft !== null });
}

/** Runs the move for the Market of `context`; a done move answers `moved: false`. */
export async function moveSlidesToSliders(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<SlidesMoveReport, SlidesMoveFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const market = context.market;
  const done = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.sliders.moveOf(market)),
    {
      readOnly: true,
    },
  );
  if (done.ok && done.value !== null) return ok(NOT_MOVED);
  // Asked of other modules before the unit: the address of the banner that becomes a slide.
  const banner = await homeBanner(deps, context);
  const stamp: Stamp = { at: deps.clock.now(), by: SLIDE_MOVE_EDITOR };
  return deps.unitOfWork.run<SlidesMoveReport, SlidesMoveFailure>(market, async () => {
    const home = await deps.pages.findSystemPage(market, HOME_KEY);
    // The page first, then the sliders it will hold (the lock order of every page write).
    const page = home === null ? null : await deps.pages.lockPage(market, home.id);
    // Read after the lock: a second worker that waited on it sees the first one's row.
    if ((await deps.sliders.moveOf(market)) !== null) return ok(NOT_MOVED);
    const moved = moveSlides(await oldSlides(deps, context), banner, stamp.at);
    let homeSliderId: Id<'StorefrontSlider'> | null = null;
    let homeVersionNo: number | null = null;
    let homeDraft = false;
    let notPlaced: string | null = null;
    const written: { readonly id: Id<'StorefrontSlider'>; readonly moved: MovedSlider }[] = [];
    for (const one of moved) {
      const id = await writeSlider(deps, context, one, stamp);
      if (id === 'full') return err({ code: 'storefront.sliders-full' });
      if (id === 'busy') return err({ code: 'storefront.conflict' });
      written.push({ id, moved: one });
      if (one.position === HOME_POSITION) homeSliderId = id;
    }
    if (homeSliderId !== null && page !== null && page.archivedAt === null) {
      const onHome = await placeOnHome(deps, context, page, homeSliderId, stamp);
      if (onHome.ok) {
        homeVersionNo = onHome.value.versionNo;
        homeDraft = onHome.value.draft;
      } else {
        // The home page refused it (its own checks, or no room even in the banner's place): the
        // move still happens, Home top waits in the library under a name that says so, for an
        // admin to place. Refusing would leave the site without today's slides every hour.
        notPlaced = onHome.error;
        await deps.sliders.rename(market, homeSliderId, NOT_PLACED_NAME, {
          at: stamp.at,
          by: stamp.by,
        });
      }
    } else if (homeSliderId !== null) {
      notPlaced = page === null ? 'storefront.page-not-found' : 'storefront.page-archived';
      await deps.sliders.rename(market, homeSliderId, NOT_PLACED_NAME, {
        at: stamp.at,
        by: stamp.by,
      });
    }
    const record: SliderMoveRecord = {
      homeSliderId,
      homeVersionNo,
      sliderCount: written.length,
      slideCount: moved.reduce((sum, one) => sum + (one.draft ?? one.published)!.slides.length, 0),
      skippedCount: moved.reduce((sum, one) => sum + one.skipped, 0),
      movedAt: stamp.at,
    };
    if (!(await deps.sliders.claimMove(market, record)))
      return err({ code: 'storefront.conflict' });
    for (const { id, moved: one } of written) {
      const home = one.position === HOME_POSITION;
      await deps.audit.record(
        context,
        StorefrontSlidesMoved.entry(id, {
          after: {
            position: one.position as typeof HOME_POSITION,
            slideCount: (one.draft ?? one.published)!.slides.length,
            offCount: one.off.length,
            skippedCount: one.skipped,
            published: one.published !== null,
            homeVersionNo: home ? (homeVersionNo ?? 0) : 0,
            homeDraft: home && homeDraft,
          },
        }),
      );
    }
    return ok({
      moved: true,
      sliders: record.sliderCount,
      slides: record.slideCount,
      skipped: record.skippedCount,
      home: homeVersionNo !== null ? 'published' : homeDraft ? 'draft' : 'none',
      notPlaced,
    });
  });
}
