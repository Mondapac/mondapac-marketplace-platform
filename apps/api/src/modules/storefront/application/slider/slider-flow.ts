import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  StorefrontSliderArchived,
  StorefrontSliderCreated,
  StorefrontSliderDraftSaved,
  StorefrontSliderPaused,
  StorefrontSliderPublished,
  StorefrontSliderRenamed,
  StorefrontSliderRestored,
  StorefrontSliderResumed,
  StorefrontSliderSlideSwitched,
  StorefrontSliderSubmitted,
} from '../../domain/audit';
import { closedObject, oneOf, problem, type Problems } from '../../domain/fields';
import { wireOfferLine } from '../../domain/slider-public';
import {
  SLIDER_TARGET_KINDS,
  sliderLinkStatus,
  type SliderLinkFacts,
  type SliderLinkStatus,
  type SliderTarget,
} from '../../domain/slider-targets';
import {
  copyOfSlider,
  EMPTY_SLIDER,
  missingForSliderPublish,
  parseSlider,
  parseSliderName,
  sameSlider,
  SLIDE_BACKGROUNDS,
  SLIDE_STYLES,
  SLIDE_TEXT_SIDES,
  slideHasEnded,
  SLIDER_AUTOPLAY,
  SLIDER_HEIGHTS,
  CARD_SHAPES,
  SLIDER_INDICATORS,
  SLIDER_LIMITS,
  SLIDER_VIEWS,
  sliderChanges,
  sliderPictures,
  sliderTargets,
  sliderTextsByPath,
  slideOfferKey,
  slideOfferOf,
  sliderOffers,
  slideStatuses,
  tooManyLive,
  type SlideOfferRef,
  type SliderDocument,
} from '../../domain/sliders';
import { offerStateAt, offerStatesAt, type SiteOfferAnswer } from '../../domain/slider-offers';
import { sliderWarnings } from '../../domain/slider-warnings';
import { nextChange, SCHEDULE_DAYS, sliderSchedule } from '../../domain/slider-schedule';
import { blockedPaths } from '../blocked-fields';
import { adminOf } from '../page-flow';
import { parseModuleConfig } from '../../domain/modules';
import { sliderOfTiles, type TileToConvert } from '../../domain/tiles-slider';
import { targetOfAddress } from './address-target';
import {
  sliderVersionKey,
  type NewSliderVersion,
  type SliderRecord,
  type SliderStamp,
  type SliderVersionRecord,
} from '../ports/slider.store';
import { libraryImageOf } from '../slide-images/slide-image';
import type { SliderDependencies } from '../storefront-dependencies';
import { sliderTextsChanged } from './slider-events';
import { targetCatalogFacts, targetPageFacts } from '../target-facts';
import { limitToOpen, openTargetPages, withOpenPages } from '../plan-pages';
import { closedInput, expectedVersionOf } from '../versioned-input';
import type {
  SliderActorView,
  SliderAdminView,
  SliderFailure,
  SliderListView,
  SliderOfferView,
  SliderRowView,
  SliderSlideView,
  SliderStatus,
} from './slider-views';

// The sliders of the buyer site, managed in CMS › Sliders (design v5, phase 1, PR 1.1). A Market
// has a library of sliders; each is one document: an editor saves the whole of it as a draft,
// buyers see only what a platform admin publishes, and every save, publish and restore appends a
// version (`storefront.slider_versions`, insert-only), so a stale `expectedVersion` is a conflict
// and nothing is lost. Which page shows a slider is decided by the page (`slider-placements.ts`).
//
// Two switches act at once, without a version: the pause of a whole slider and a slide turned off.
// They are kept beside the document, so a publish or a restore never changes them.
//
// Whether a link is live is asked of its owner on every read, never written into the document.
// A slide whose target is not live cannot be published or turned on; one whose target goes away
// later leaves the site by itself. The buyer's read (`page-sliders.ts`) uses the same rules.

const logger = new Logger('StorefrontSliders');

/** The published versions the history shows (design: under 50 rows, so no super list). */
export const SLIDER_VERSIONS_SHOWN = 30;

type SliderId = Id<'StorefrontSlider'>;

const failed = (error: unknown, msg: string, context: CallContext) => {
  logger.error({
    msg,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'access.unavailable' } as const);
};

type Names = (id: string) => SliderActorView;

/** The Market's IANA zone, in which weekly hours count (PR 3.1); null when it cannot be told. */
export const zoneOf = (deps: Pick<SliderDependencies, 'zones'>, context: CallContext) =>
  deps.zones?.zoneOf(context.market.marketId) ?? null;

/** Names these admins, outside any unit; the account ids never leave the server. */
async function namesOf(
  deps: SliderDependencies,
  context: CallContext,
  ids: readonly string[],
): Promise<Names> {
  const wanted = [...new Set(ids)];
  if (deps.actors === undefined || wanted.length === 0) return () => ({ displayName: null });
  try {
    const labels = await deps.actors.labelsOf(context, wanted);
    return (id) => {
      const label = labels.get(id);
      return { displayName: label?.kind === 'member' ? label.displayName : null };
    };
  } catch {
    return () => ({ displayName: null });
  }
}

const statusOf = (slider: SliderRecord): SliderStatus => {
  if (slider.publishedVersion === null) return 'draft';
  if (slider.pausedAt !== null) return 'paused';
  return slider.publishedVersion === slider.version ? 'published' : 'changed';
};

const isSubmitted = (slider: SliderRecord): boolean => slider.submittedVersion === slider.version;

export const sliderIdOf = (raw: unknown): SliderId | null => {
  const parsed = typeof raw === 'string' ? parseId<'StorefrontSlider'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

// ---- link facts -----------------------------------------------------------------------------

type PageFacts = Awaited<ReturnType<typeof targetPageFacts>>;
export type OwnerFacts = Omit<SliderLinkFacts, keyof PageFacts>;

/** What catalog and sellers say of the targets, asked outside any unit; a fault is null. */
export async function ownerFacts(
  deps: Pick<SliderDependencies, 'menuTargets' | 'links' | 'brands'>,
  context: CallContext,
  targets: readonly SliderTarget[],
): Promise<OwnerFacts> {
  const idsOf = (kind: 'seller' | 'brand') => [
    ...new Set(targets.flatMap((to) => (to.kind === kind ? [to.id] : []))),
  ];
  const sellerIds = idsOf('seller');
  const brandIds = idsOf('brand');
  const [catalog, slugs, brandSlugs] = await Promise.all([
    targetCatalogFacts(deps, context, targets),
    sellerIds.length > 0 ? deps.links.sellerSlugs(context, sellerIds) : new Map<string, string>(),
    brandIds.length > 0 ? deps.brands.liveBrands(context, brandIds) : new Map<string, string>(),
  ]);
  const idsIn = (found: ReadonlyMap<string, string> | null) =>
    found === null ? null : new Set(found.keys());
  return { ...catalog, sellers: idsIn(slugs), brands: idsIn(brandSlugs) };
}

/** The status of every slide that has a target, by slide id. */
export const linksOf = (
  document: SliderDocument,
  facts: SliderLinkFacts,
): ReadonlyMap<string, SliderLinkStatus> =>
  new Map(
    document.slides.flatMap((slide) =>
      slide.target === null ? [] : [[slide.id, sliderLinkStatus(slide.target, facts)]],
    ),
  );

/** Whether the See all link of a Peek or Cards title opens now; null: none, or a Hero view. */
const seeAllLinkOf = (document: SliderDocument, facts: SliderLinkFacts): SliderLinkStatus | null =>
  document.view === 'hero' || document.display.seeAll === null
    ? null
    : sliderLinkStatus(document.display.seeAll, facts);

const NONE_OFF: ReadonlySet<string> = new Set();

// ---- offer facts (PR 1.5) ---------------------------------------------------------------------

type OfferAnswers = ReadonlyMap<string, SiteOfferAnswer>;

/**
 * What the owners of the offers these documents follow answer, outside any unit (Mohammad, PR 1.5
 * suggestion b). A registry that throws answers nothing: every offer is then `unknown`.
 */
export async function offerAnswers(
  deps: Pick<SliderDependencies, 'siteOffers'>,
  context: CallContext,
  documents: readonly (SliderDocument | null)[],
): Promise<OfferAnswers> {
  const refs = new Map<string, SlideOfferRef>();
  for (const document of documents) {
    for (const ref of document === null ? [] : sliderOffers(document)) {
      refs.set(slideOfferKey(ref), ref);
    }
  }
  if (refs.size === 0) return new Map();
  try {
    return await deps.siteOffers.describeMany(context, [...refs.values()]);
  } catch {
    return new Map();
  }
}

/** The panel's view of every offer asked. */
function offerViews(answers: OfferAnswers, now: Temporal.Instant): Record<string, SliderOfferView> {
  return Object.fromEntries(
    [...answers].map(([key, answer]): [string, SliderOfferView] => {
      const offer = answer.status === 'found' ? answer.offer : null;
      return [
        key,
        {
          status: answer.status,
          state: offerStateAt(answer, now),
          heldBy: offer?.heldBy ?? null,
          label: offer === null || offer.label === '' ? null : offer.label,
          startsAt: offer?.startsAt ?? null,
          endsAt: offer?.endsAt ?? null,
          timeZone: offer?.timeZone ?? null,
          line: offer?.line == null ? null : wireOfferLine(offer.line),
        },
      ];
    }),
  );
}

/**
 * Why a switched-on slide may not follow its offer: it cannot be followed (`offer-missing`) or is
 * over (`offer-ended`); a held, waiting or future offer is allowed (Mohammad, PR 1.5 must 1).
 * `unanswered`: an owner did not answer, so the action is retried, never decided.
 */
function offerStops(
  document: SliderDocument,
  off: ReadonlySet<string>,
  answers: OfferAnswers,
  now: Temporal.Instant,
  only?: string,
): { readonly stops: Problems; readonly unanswered: boolean } {
  const stops: Problems = [];
  let unanswered = false;
  document.slides.forEach((slide, index) => {
    const ref = slideOfferOf(slide);
    if (ref === null || off.has(slide.id) || (only !== undefined && slide.id !== only)) return;
    const answer = answers.get(slideOfferKey(ref));
    if (answer === undefined || answer.status === 'unavailable') unanswered = true;
    else if (answer.status === 'missing')
      problem(stops, `slides[${index}].when.offer`, 'offer-missing');
    else if (offerStateAt(answer, now) === 'ended') {
      problem(stops, `slides[${index}].when.offer`, 'offer-ended');
    }
  });
  return { stops, unanswered };
}

/** The most texts one call to certification's matcher takes. */
const CLAIM_BATCH = 100;

/**
 * The texts that name a certification, by path: a slide never claims one, badges come only from
 * the live evaluation (ADR-0010). Certification's own matcher over every type of the Market, asked
 * outside any unit. Null when it cannot answer: nothing is shown then (fail closed).
 */
async function claimProblems(
  deps: Pick<SliderDependencies, 'claimTerms'>,
  context: CallContext,
  document: SliderDocument,
): Promise<Problems | null> {
  const texts = Object.entries(sliderTextsByPath(document)).filter(
    (entry): entry is [string, string] => entry[1] !== null,
  );
  const problems: Problems = [];
  for (let from = 0; from < texts.length; from += CLAIM_BATCH) {
    const batch = texts.slice(from, from + CLAIM_BATCH);
    const found = await deps.claimTerms.find(
      context,
      batch.map(([, text]) => text),
    );
    if (!found.ok) return null;
    batch.forEach(([path], index) => {
      if (found.value[index] !== false) problem(problems, path, 'claims-certification');
    });
  }
  return problems;
}

/**
 * The published version as it is now, with what `ask` learns about it outside any unit. The caller
 * compares `version` under the lock.
 */
async function askPublished<T>(
  deps: SliderDependencies,
  context: CallContext,
  id: SliderId,
  ask: (document: SliderDocument) => Promise<T>,
): Promise<Result<{ readonly version: number | null; readonly answer: T }, SliderFailure>> {
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok((await deps.sliders.published(context.market, id, 1))[0] ?? null),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  const answer = await ask(read.value?.document ?? EMPTY_SLIDER);
  return ok({ version: read.value?.version ?? null, answer });
}

// ---- reading --------------------------------------------------------------------------------

/**
 * One slider of the list with what the super list filters, sorts and searches on (PR 3.1): the
 * row the panel shows, the words of its slides (search only, never answered) and its timetable.
 */
export interface SliderListEntry {
  readonly row: SliderRowView;
  /** Every word of the working copy and the published version, lower case, for the search box. */
  readonly words: string;
  /** What buyers see while it is not paused; null before the first publish. */
  readonly shown: SliderDocument | null;
  /** The published version, paused or not; null before the first publish. */
  readonly published: SliderDocument | null;
  readonly off: ReadonlySet<string>;
}

/**
 * Every slider of the Market that is not archived, with their rows and their published copies.
 * `withNext`: work out each row's next change (30 days of times); only the list page and the export
 * show it, so the counts, the library and the Schedule skip it (Mohammad, PR 3.1 review).
 */
export async function readSliderEntries(
  deps: SliderDependencies,
  context: CallContext,
  withNext = false,
): Promise<Result<SliderListEntry[], SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const market = context.market;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const sliders = await deps.sliders.list(market);
        const versions = await deps.sliders.versions(
          market,
          sliders.flatMap(({ id, version, publishedVersion }) => [
            { sliderId: id, version },
            ...(publishedVersion === null || publishedVersion === version
              ? []
              : [{ sliderId: id, version: publishedVersion }]),
          ]),
        );
        const documentOf = (id: SliderId, version: number | null) =>
          version === null
            ? null
            : (versions.get(sliderVersionKey({ sliderId: id, version }))?.document ?? null);
        const rows = sliders.map((slider) => ({
          slider,
          draft: documentOf(slider.id, slider.version),
          published: documentOf(slider.id, slider.publishedVersion),
        }));
        const targets = rows.flatMap(({ slider, published }) =>
          published === null || slider.pausedAt !== null ? [] : sliderTargets(published),
        );
        return ok({
          rows,
          targets,
          off: await deps.sliders.slidesOff(
            market,
            sliders.map((slider) => slider.id),
          ),
          shownOn: await deps.sliders.shownOnPages(
            market,
            sliders.map((slider) => slider.id),
          ),
          tall: await tallPictures(
            deps,
            market,
            rows.map(({ slider, published }) => (slider.pausedAt === null ? published : null)),
          ),
          pages: await targetPageFacts(deps, market, targets),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { rows, targets, off, shownOn, tall } = read.value;
    const pages = await withOpenPages(deps, context, read.value.pages);
    const [owners, names, offers] = await Promise.all([
      ownerFacts(deps, context, targets),
      namesOf(
        deps,
        context,
        rows.map(({ slider }) => slider.updatedBy),
      ),
      offerAnswers(
        deps,
        context,
        rows.map(({ slider, published }) => (slider.pausedAt === null ? published : null)),
      ),
    ]);
    const facts = { ...pages, ...owners };
    const now = deps.clock.now();
    const offerStates = offerStatesAt(offers, now);
    const zone = zoneOf(deps, context);
    const until = now.add({ hours: 24 * SCHEDULE_DAYS });
    return ok(
      rows.map(({ slider, draft, published }) => {
        const shown = slider.pausedAt === null ? published : null;
        const slidesOff = off.get(slider.id) ?? NONE_OFF;
        const links = shown === null ? new Map<string, SliderLinkStatus>() : linksOf(shown, facts);
        const row: SliderRowView = {
          id: slider.id,
          name: slider.name,
          view: (draft ?? shown ?? EMPTY_SLIDER).view,
          status: statusOf(slider),
          version: slider.version,
          publishedVersion: slider.publishedVersion,
          submitted: isSubmitted(slider),
          slides: {
            total: draft?.slides.length ?? 0,
            live:
              shown === null
                ? 0
                : [
                    ...slideStatuses(shown, slidesOff, links, now, offerStates, zone).values(),
                  ].filter((status) => status === 'live').length,
          },
          warnings: sliderWarnings({
            document: shown,
            paused: slider.pausedAt !== null,
            shown: shownOn.has(slider.id),
            off: slidesOff,
            links,
            offers: offerStates,
            tall,
            now,
            zone,
          }).length,
          onPage: shownOn.has(slider.id),
          nextChange:
            shown === null || !withNext
              ? null
              : nextChange(sliderSchedule(shown, slidesOff, now, until, zone), now, until),
          updatedAt: slider.updatedAt,
          updatedBy: names(slider.updatedBy),
        };
        const words = [
          slider.name,
          ...[draft, published].flatMap((document) =>
            document === null ? [] : Object.values(sliderTextsByPath(document)),
          ),
        ]
          .filter((text): text is string => text !== null)
          .join('\n')
          .toLowerCase();
        return { row, words, shown, published, off: slidesOff };
      }),
    );
  } catch (error) {
    return failed(error, 'storefront.slider-list.failed', context);
  }
}

/** Every slider of the Market that is not archived. */
export async function listSliders(
  deps: SliderDependencies,
  context: CallContext,
): Promise<Result<SliderListView, SliderFailure>> {
  const read = await readSliderEntries(deps, context);
  if (!read.ok) return read;
  return ok({
    items: read.value.map((entry) => entry.row),
    limits: { sliders: SLIDER_LIMITS.sliders },
  });
}

/** One slider for the editor: draft, what buyers see, every slide now, what is missing, history. */
export async function viewSlider(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const market = context.market;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const slider = await deps.sliders.find(market, id);
        if (slider === null) return err({ code: 'storefront.slider-not-found' } as const);
        const latest = await versionIn(deps, context, id, slider.version);
        const published = await deps.sliders.published(market, id, SLIDER_VERSIONS_SHOWN + 1);
        const live = published[0] ?? null;
        // A damaged row (its JSON no longer parses) is passed over, never shown.
        const document = latest?.document ?? live?.document ?? EMPTY_SLIDER;
        const targets = [document, live?.document ?? EMPTY_SLIDER].flatMap(sliderTargets);
        return ok({
          slider,
          latest,
          published,
          live,
          document,
          targets,
          off: (await deps.sliders.slidesOff(market, [id])).get(id) ?? NONE_OFF,
          shownOnPage: (await deps.sliders.shownOnPages(market, [id])).has(id),
          tall: await tallPictures(deps, market, [live?.document ?? null]),
          pages: await targetPageFacts(deps, market, targets),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { slider, latest, published, live, document, targets, off, shownOnPage, tall } =
      read.value;
    const draftBy = latest?.changedBy ?? slider.updatedBy;
    const submitted = isSubmitted(slider) ? slider : null;
    const pages = await withOpenPages(deps, context, read.value.pages);
    const [owners, names, offers] = await Promise.all([
      ownerFacts(deps, context, targets),
      namesOf(deps, context, [
        draftBy,
        ...(submitted?.submittedBy ? [submitted.submittedBy] : []),
        ...published.map((record) => record.changedBy),
      ]),
      offerAnswers(deps, context, [document, live?.document ?? null]),
    ]);
    const now = deps.clock.now();
    const facts = { ...pages, ...owners };
    const links = linksOf(document, facts);
    const shown = live?.document ?? null;
    const shownLinks = linksOf(shown ?? EMPTY_SLIDER, facts);
    const offerStates = offerStatesAt(offers, now);
    const zone = zoneOf(deps, context);
    const site = slideStatuses(shown ?? EMPTY_SLIDER, off, shownLinks, now, offerStates, zone);
    const inDraft = new Set(document.slides.map((slide) => slide.id));
    const slideView = (slideId: string): SliderSlideView => ({
      on: !off.has(slideId),
      link: (inDraft.has(slideId) ? links : shownLinks).get(slideId) ?? null,
      site: site.get(slideId) ?? null,
    });
    return ok({
      id: slider.id,
      name: slider.name,
      status: statusOf(slider),
      version: slider.version,
      hasDraftChanges: slider.publishedVersion !== slider.version,
      pausedAt: slider.pausedAt,
      submitted:
        submitted === null || submitted.submittedAt === null || submitted.submittedBy === null
          ? null
          : { at: submitted.submittedAt, by: names(submitted.submittedBy) },
      draft: {
        document,
        changedAt: latest?.changedAt ?? slider.updatedAt,
        changedBy: names(draftBy),
      },
      published:
        live === null || shown === null
          ? null
          : { version: live.version, document: shown, publishedAt: live.changedAt },
      slides: Object.fromEntries(
        [...new Set([...inDraft, ...site.keys()])].map((slideId) => [slideId, slideView(slideId)]),
      ),
      warnings: sliderWarnings({
        document: shown,
        paused: slider.pausedAt !== null,
        shown: shownOnPage,
        off,
        links: shownLinks,
        offers: offerStates,
        tall,
        now,
        zone,
      }),
      seeAllLink: seeAllLinkOf(document, facts),
      offers: offerViews(offers, now),
      missing: missingForSliderPublish(document),
      blockedFields: blockedPaths(sliderTextsByPath(document), deps.blockedWords.termsFor(market)),
      // One more than shown is read, so the oldest shown has a "before".
      versions: published.slice(0, SLIDER_VERSIONS_SHOWN).map((record, index) => ({
        version: record.version,
        publishedAt: record.changedAt,
        publishedBy: names(record.changedBy),
        restoredFrom: record.restoredFrom,
        changes: sliderChanges(
          published[index + 1]?.document ?? EMPTY_SLIDER,
          record.document ?? EMPTY_SLIDER,
        ),
      })),
      choices: {
        views: SLIDER_VIEWS,
        heights: SLIDER_HEIGHTS,
        cardShapes: CARD_SHAPES,
        indicators: SLIDER_INDICATORS,
        autoplay: SLIDER_AUTOPLAY,
        styles: SLIDE_STYLES,
        textSides: SLIDE_TEXT_SIDES,
        backgrounds: SLIDE_BACKGROUNDS,
        targetKinds: SLIDER_TARGET_KINDS,
        limits: SLIDER_LIMITS,
      },
    });
  } catch (error) {
    return failed(error, 'storefront.slider-view.failed', context);
  }
}

const versionIn = async (
  deps: SliderDependencies,
  context: CallContext,
  sliderId: SliderId,
  version: number,
): Promise<SliderVersionRecord | null> => {
  const ref = { sliderId, version };
  const found = await deps.sliders.versions(context.market, [ref]);
  return found.get(sliderVersionKey(ref)) ?? null;
};

// ---- adding ---------------------------------------------------------------------------------

type Start =
  | { readonly kind: 'empty' }
  | { readonly kind: 'copy'; readonly sliderId: SliderId }
  /** A slider file (PR 4.2): the document another Market's editor saved, checked like a draft. */
  | { readonly kind: 'file'; readonly document: SliderDocument }
  /** Convert to slider (2.3): the settings of a Tiles row of a page, as the page editor holds them. */
  | { readonly kind: 'tiles'; readonly tiles: readonly TileToConvert[]; readonly hrefs: string[] };

function startOf(fields: Problems, raw: unknown): Start | null {
  if (raw === undefined) {
    problem(fields, 'start', 'required');
    return null;
  }
  if (!closedObject(fields, 'start', raw, ['kind', 'sliderId', 'document', 'tiles'])) return null;
  const kind = oneOf(fields, 'start.kind', raw['kind'], [
    'empty',
    'copy',
    'file',
    'tiles',
  ] as const);
  if (kind === null) return null;
  const unknownBesides = (keep: string) => {
    for (const key of ['sliderId', 'document', 'tiles']) {
      if (key !== keep && raw[key] !== undefined) problem(fields, `start.${key}`, 'unknown-field');
    }
  };
  if (kind === 'empty') {
    unknownBesides('');
    return { kind };
  }
  if (kind === 'tiles') {
    unknownBesides('tiles');
    if (raw['tiles'] === undefined) {
      problem(fields, 'start.tiles', 'required');
      return null;
    }
    // Checked by the page module's own rules, so whatever a page holds converts.
    const parsed = parseModuleConfig('tiles', raw['tiles'], 'start.tiles');
    if (!parsed.ok) {
      fields.push(...parsed.problems);
      return null;
    }
    const items = parsed.config['items'] as readonly (TileToConvert & { readonly href: string })[];
    return { kind, tiles: items, hrefs: items.map((item) => item.href) };
  }
  if (kind === 'file') {
    unknownBesides('document');
    if (raw['document'] === undefined) {
      problem(fields, 'start.document', 'required');
      return null;
    }
    const document = parseSlider(fields, 'start.document', raw['document']);
    return document === null ? null : { kind, document };
  }
  unknownBesides('sliderId');
  const sliderId = sliderIdOf(raw['sliderId']);
  if (sliderId === null) {
    problem(fields, 'start.sliderId', raw['sliderId'] === undefined ? 'required' : 'format');
    return null;
  }
  return { kind, sliderId };
}

/** The library pictures of the document that this Market has; a ready-made key is not asked. */
async function knownPictures(
  deps: SliderDependencies,
  context: CallContext,
  document: SliderDocument,
): Promise<{ has(imageId: string): boolean }> {
  const ids = [
    ...new Set(sliderPictures(document).flatMap(({ ref }) => libraryImageOf(ref) ?? [])),
  ];
  return ids.length === 0 ? new Set<string>() : deps.slideImages.existing(context.market, ids);
}

/**
 * The document without the library pictures this Market does not have (a file from another
 * Market names that Market's pictures): such a slide loses its picture, or the picture for one
 * language, and the editor shows what is missing before a publish. Links stay: each is asked of its
 * owner in this Market, and one that is not found here is shown as a link to fix.
 */
function withoutForeignPictures(
  document: SliderDocument,
  known: { has(imageId: string): boolean },
): SliderDocument {
  const here = (ref: string) => {
    const imageId = libraryImageOf(ref);
    return imageId === null || known.has(imageId);
  };
  return {
    ...document,
    slides: document.slides.map((slide) => {
      const { picture } = slide;
      if (picture === null) return slide;
      if (!here(picture.ref)) return { ...slide, picture: null };
      return {
        ...slide,
        picture: {
          ...picture,
          phone: picture.phone !== null && here(picture.phone.ref) ? picture.phone : null,
          languages: picture.languages.filter(({ ref }) => here(ref)),
        },
      };
    }),
  };
}

/**
 * An editor adds a slider (`{ name, start }`): empty, a copy of another slider's working copy, or
 * a slider file (to copy a slider to another Market, PR 4.2); the slides get new ids. It is a draft
 * until published. Audited.
 */
export async function createSlider(
  deps: SliderDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SliderAdminView, SliderFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['name', 'start']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const name = parseSliderName(fields, 'name', closed['name']);
  const start = startOf(fields, closed['start']);
  if (fields.length > 0 || name === null || start === null) {
    return err({ code: 'validation.failed', fields });
  }
  const market = context.market;
  const id = deps.ids.next<'StorefrontSlider'>();
  const now = deps.clock.now();
  let converted: SliderDocument | null = null;
  if (start.kind === 'tiles') {
    // The links are asked of their owners before the unit; one that is not a page of this site
    // leaves its card without a link, never with a guess.
    const targets = await Promise.all(
      start.hrefs.map((address) => targetOfAddress(deps, context, address)),
    );
    converted = sliderOfTiles(start.tiles, targets, () => deps.ids.next<'StorefrontSlide'>());
    const unknown = await unknownPictures(deps, context, converted);
    if (unknown.length > 0) {
      return err({
        code: 'validation.failed',
        fields: unknown.map((entry) => ({
          ...entry,
          path: entry.path.replace(
            /^document\.slides\[(\d+)\]\.picture/u,
            'start.tiles.items[$1].image',
          ),
        })),
      });
    }
  }
  try {
    const result = await deps.unitOfWork.run<null, SliderFailure>(market, async () => {
      let document = converted ?? EMPTY_SLIDER;
      if (start.kind === 'copy') {
        const source = await deps.sliders.find(market, start.sliderId);
        const latest =
          source === null ? null : await versionIn(deps, context, source.id, source.version);
        if (latest === null || latest.document === null) {
          return err({ code: 'storefront.slider-not-found' });
        }
        document = copyOfSlider(latest.document, () => deps.ids.next<'StorefrontSlide'>());
      }
      if (start.kind === 'file') {
        const copied = copyOfSlider(start.document, () => deps.ids.next<'StorefrontSlide'>());
        document = withoutForeignPictures(copied, await knownPictures(deps, context, copied));
      }
      const outcome = await deps.sliders.create(
        market,
        { id, name },
        {
          version: 1,
          kind: 'draft',
          document,
          restoredFrom: null,
          changedAt: now,
          changedBy: admin.accountId,
        },
      );
      if (outcome === 'full') return err({ code: 'storefront.sliders-full' });
      if (outcome === 'busy') return err({ code: 'storefront.conflict' });
      await deps.audit.record(
        context,
        StorefrontSliderCreated.entry(id, {
          after: { start: start.kind, slideCount: document.slides.length },
        }),
      );
      return ok(null);
    });
    if (!result.ok) return result;
  } catch (error) {
    return failed(error, 'storefront.slider-create.failed', context);
  }
  return viewSlider(deps, context, id);
}

// ---- changing -------------------------------------------------------------------------------

/**
 * Runs one change in a short write unit that holds the slider's lock, then answers the slider. A
 * refusal rolls the whole unit back. `expected`: the version the screen was loaded from; null for
 * a change that does not depend on it.
 */
async function change(
  deps: SliderDependencies,
  context: CallContext,
  id: SliderId,
  expected: number | null,
  msg: string,
  body: (
    slider: SliderRecord,
    stamp: SliderStamp,
  ) => Promise<Result<AuditEntry | null, SliderFailure>>,
): Promise<Result<null, SliderFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  try {
    return await deps.unitOfWork.run<null, SliderFailure>(context.market, async () => {
      const slider = await deps.sliders.lock(context.market, id);
      if (slider === null) return err({ code: 'storefront.slider-not-found' });
      if (expected !== null && slider.version !== expected) {
        return err({ code: 'storefront.conflict' });
      }
      const result = await body(slider, { at: deps.clock.now(), by: admin.accountId });
      if (!result.ok) return result;
      // Null: nothing changed, so nothing to record.
      if (result.value !== null) await deps.audit.record(context, result.value);
      return ok(null);
    });
  } catch (error) {
    return failed(error, msg, context);
  }
}

const draftOf = (
  document: SliderDocument,
  version: number,
  restoredFrom: number | null,
  stamp: SliderStamp,
): NewSliderVersion => ({
  version,
  kind: 'draft',
  document,
  restoredFrom,
  changedAt: stamp.at,
  changedBy: stamp.by,
});

/** A draft leaves room for the version its publish appends. */
const draftFits = (version: number): boolean => version < SLIDER_LIMITS.versions;

/**
 * The main pictures of these documents whose upload has its own tall size (a slide moved from the
 * old slides may), by ref: a phone shows that, so the slide needs no phone picture. Read in a unit.
 */
export async function tallPictures(
  deps: Pick<SliderDependencies, 'slideImages'>,
  market: CallContext['market'],
  documents: readonly (SliderDocument | null)[],
): Promise<ReadonlySet<string>> {
  const ids = documents.flatMap((document) =>
    (document?.slides ?? []).flatMap(({ picture }) =>
      picture === null || picture.phone !== null ? [] : (libraryImageOf(picture.ref) ?? []),
    ),
  );
  if (ids.length === 0) return new Set();
  const found = await deps.slideImages.existing(market, [...new Set(ids)]);
  return new Set([...found].filter(([, { hasMobile }]) => hasMobile).map(([id]) => id));
}

/** `{ expectedVersion }` and nothing else, or its problems. */
function onlyExpected(input: unknown): Result<number, SliderFailure> {
  const closed = closedInput(input, ['expectedVersion']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  return expected === null ? err({ code: 'validation.failed', fields }) : ok(expected);
}

/**
 * The pictures of the library that are not of this Market; a ready-made key is not checked. A
 * phone picture must have the tall size (`format` else): the panel uploads it so.
 */
async function unknownPictures(
  deps: SliderDependencies,
  context: CallContext,
  document: SliderDocument,
): Promise<Problems> {
  const pictures = sliderPictures(document).flatMap(({ path, ref }) => {
    const imageId = libraryImageOf(ref);
    return imageId === null ? [] : [{ path, imageId }];
  });
  if (pictures.length === 0) return [];
  const known = await deps.slideImages.existing(context.market, [
    ...new Set(pictures.map(({ imageId }) => imageId)),
  ]);
  return pictures.flatMap(({ path, imageId }): Problems => {
    const found = known.get(imageId);
    if (found === undefined) return [{ path: `document.${path}`, code: 'not-found' }];
    return path.endsWith('.phone.ref') && !found.hasMobile
      ? [{ path: `document.${path}`, code: 'format' }]
      : [];
  });
}

/**
 * An editor saves the whole slider as the draft (`{ expectedVersion, document }`). Buyers see
 * nothing until it is published. The same document again changes nothing. Audited.
 */
export async function saveSliderDraft(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const closed = closedInput(input, ['expectedVersion', 'document']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const next = parseSlider(fields, 'document', closed['document']);
  if (fields.length > 0 || next === null || expected === null) {
    return err({ code: 'validation.failed', fields });
  }
  const result = await change(
    deps,
    context,
    id,
    expected,
    'storefront.slider-save.failed',
    async (slider, stamp) => {
      const before = (await versionIn(deps, context, id, slider.version))?.document ?? null;
      if (before !== null && sameSlider(before, next)) return ok(null);
      const version = slider.version + 1;
      if (!draftFits(version)) return err({ code: 'storefront.slider-version-limit' });
      const unknown = await unknownPictures(deps, context, next);
      if (unknown.length > 0) return err({ code: 'validation.failed', fields: unknown });
      await deps.sliders.append(context.market, id, draftOf(next, version, null, stamp));
      return ok(
        StorefrontSliderDraftSaved.entry(id, {
          before: { version: slider.version, slideCount: before?.slides.length ?? 0 },
          after: { version, slideCount: next.slides.length },
        }),
      );
    },
  );
  return result.ok ? viewSlider(deps, context, id) : result;
}

/**
 * An editor sends the draft for approval (`{ expectedVersion }`); it stays editable, and any
 * later save takes the request back. A draft that lacks something is refused. Audited.
 */
export async function submitSlider(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const expected = onlyExpected(input);
  if (!expected.ok) return expected;
  const result = await change(
    deps,
    context,
    id,
    expected.value,
    'storefront.slider-submit.failed',
    async (slider, stamp) => {
      const latest = await versionIn(deps, context, id, slider.version);
      if (latest === null || latest.kind !== 'draft' || latest.document === null) {
        return err({ code: 'storefront.nothing-to-publish' });
      }
      const missing = missingForSliderPublish(latest.document);
      if (missing.length > 0) return err({ code: 'storefront.slider-incomplete', fields: missing });
      if (isSubmitted(slider)) return ok(null);
      await deps.sliders.submit(context.market, id, slider.version, stamp);
      return ok(StorefrontSliderSubmitted.entry(id, { after: { version: slider.version } }));
    },
  );
  return result.ok ? viewSlider(deps, context, id) : result;
}

/**
 * A platform admin publishes the draft (`{ expectedVersion }`: the version they reviewed). It is
 * refused, with each place, while something lacks, while a text names a certification, while a
 * slide that would be shown has a link that is not live, or while more slides than allowed would
 * be on the site at one moment. A paused slider stays paused, and a slide that is off stays off.
 * Audited.
 */
export async function publishSlider(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const expected = onlyExpected(input);
  if (!expected.ok) return expected;
  const market = context.market;
  let owners: OwnerFacts;
  let openPlans: Awaited<ReturnType<typeof openTargetPages>>;
  let claims: Problems | null;
  let offers: OfferAnswers;
  try {
    // A version never changes, so its links and texts are asked about before the lock.
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await versionIn(deps, context, id, expected.value)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const document = read.value?.document ?? EMPTY_SLIDER;
    openPlans = await openTargetPages(deps, context, sliderTargets(document));
    [owners, claims, offers] = await Promise.all([
      ownerFacts(deps, context, sliderTargets(document)),
      claimProblems(deps, context, document),
      offerAnswers(deps, context, [document]),
    ]);
  } catch (error) {
    return failed(error, 'storefront.slider-publish.failed', context);
  }
  const result = await change(
    deps,
    context,
    id,
    expected.value,
    'storefront.slider-publish.failed',
    async (slider, stamp) => {
      const latest = await versionIn(deps, context, id, slider.version);
      if (latest === null || latest.kind !== 'draft' || latest.document === null) {
        return err({ code: 'storefront.nothing-to-publish' });
      }
      const document = latest.document;
      const pages = limitToOpen(
        await targetPageFacts(deps, market, sliderTargets(document)),
        openPlans,
      );
      const links = linksOf(document, { ...pages, ...owners });
      const off = (await deps.sliders.slidesOff(market, [id])).get(id) ?? NONE_OFF;
      const stops = [...missingForSliderPublish(document), ...(claims ?? [])];
      let unanswered = claims === null;
      document.slides.forEach((slide, index) => {
        const link = links.get(slide.id) ?? 'live';
        if (link === 'live' || off.has(slide.id) || slideHasEnded(slide, stamp.at)) return;
        if (link === 'unknown') unanswered = true;
        else problem(stops, `slides[${index}].target`, link);
      });
      const seeAll = seeAllLinkOf(document, { ...pages, ...owners });
      if (seeAll === 'unknown') unanswered = true;
      else if (seeAll !== null && seeAll !== 'live') problem(stops, 'display.seeAll', seeAll);
      if (tooManyLive(document, off, stamp.at, zoneOf(deps, context))) {
        problem(stops, 'slides', 'too-many-live');
      }
      const offered = offerStops(document, off, offers, stamp.at);
      stops.push(...offered.stops);
      unanswered ||= offered.unanswered;
      if (stops.length > 0) return err({ code: 'storefront.slider-incomplete', fields: stops });
      if (unanswered) return err({ code: 'access.unavailable' });
      const version = slider.version + 1;
      await deps.sliders.append(market, id, {
        ...draftOf(document, version, latest.restoredFrom, stamp),
        kind: 'published',
      });
      await deps.outbox.append(context, [sliderTextsChanged(id, version, stamp.at)]);
      return ok(
        StorefrontSliderPublished.entry(id, {
          before: { version: slider.publishedVersion ?? 0 },
          after: { version, slideCount: document.slides.length },
        }),
      );
    },
  );
  return result.ok ? viewSlider(deps, context, id) : result;
}

/**
 * An editor copies an earlier published version into the draft (`{ expectedVersion, version }`);
 * it is published like any draft. Audited.
 */
export async function restoreSliderVersion(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const closed = closedInput(input, ['expectedVersion', 'version']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const from = closed['version'];
  if (typeof from !== 'number' || !Number.isSafeInteger(from) || from < 1) {
    problem(fields, 'version', from === undefined ? 'required' : 'type');
  }
  if (fields.length > 0 || expected === null) return err({ code: 'validation.failed', fields });
  const source = from as number;
  // Past the working copy no version exists (and the column holds no larger number).
  if (source > expected) return err({ code: 'storefront.version-not-found' });
  const result = await change(
    deps,
    context,
    id,
    expected,
    'storefront.slider-restore.failed',
    async (slider, stamp) => {
      const record = await versionIn(deps, context, id, source);
      if (record === null || record.kind !== 'published' || record.document === null) {
        return err({ code: 'storefront.version-not-found' });
      }
      const version = slider.version + 1;
      if (!draftFits(version)) return err({ code: 'storefront.slider-version-limit' });
      await deps.sliders.append(
        context.market,
        id,
        draftOf(record.document, version, source, stamp),
      );
      return ok(
        StorefrontSliderRestored.entry(id, {
          before: { version: slider.version },
          after: { version, from: source },
        }),
      );
    },
  );
  return result.ok ? viewSlider(deps, context, id) : result;
}

/** An editor renames a slider (`{ name }`). The name is for admins only: no version. Audited. */
export async function renameSlider(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const closed = closedInput(input, ['name']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const name = parseSliderName(fields, 'name', closed['name']);
  if (fields.length > 0 || name === null) return err({ code: 'validation.failed', fields });
  const result = await change(
    deps,
    context,
    id,
    null,
    'storefront.slider-rename.failed',
    async (slider, stamp) => {
      if (slider.name === name) return ok(null);
      await deps.sliders.rename(context.market, id, name, stamp);
      return ok(StorefrontSliderRenamed.entry(id, { after: { version: slider.version } }));
    },
  );
  return result.ok ? viewSlider(deps, context, id) : result;
}

/**
 * An editor archives a slider (`{ expectedVersion }`): it leaves the list and frees its place; its
 * versions stay in the database. One that buyers may see is refused until it is paused, and one
 * that a page still holds until the page lets it go. Audited.
 */
export async function archiveSlider(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<null, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const expected = onlyExpected(input);
  if (!expected.ok) return expected;
  return change(
    deps,
    context,
    id,
    expected.value,
    'storefront.slider-archive.failed',
    async (slider, stamp) => {
      if (slider.publishedVersion !== null && slider.pausedAt === null) {
        return err({ code: 'storefront.slider-live' });
      }
      // A page that adds it locks the slider first, so none can pass between this and the write.
      if (await deps.sliders.isPlaced(context.market, id)) {
        return err({ code: 'storefront.slider-in-use' });
      }
      await deps.sliders.archive(context.market, id, stamp);
      // Its words leave translation (Obsolete); numbered past every version it had.
      await deps.outbox.append(context, [sliderTextsChanged(id, slider.version + 1, stamp.at)]);
      return ok(
        StorefrontSliderArchived.entry(id, {
          before: { version: slider.version, published: slider.publishedVersion !== null },
        }),
      );
    },
  );
}

// ---- what acts at once ----------------------------------------------------------------------

/**
 * Pauses or resumes a whole slider: every page stops showing it, or shows its published version
 * again, at once and without a new version. The same again changes nothing. A resume looks for
 * certification claims again, since the terms may have changed since the publish. Audited.
 */
export async function setSliderPaused(
  deps: SliderDependencies,
  context: CallContext,
  idInput: unknown,
  paused: boolean,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(idInput);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  let asked: { readonly version: number | null; readonly answer: Problems | null } | null = null;
  if (!paused) {
    try {
      const read = await askPublished(deps, context, id, (document) =>
        claimProblems(deps, context, document),
      );
      if (!read.ok) return read;
      asked = read.value;
    } catch (error) {
      return failed(error, 'storefront.slider-pause.failed', context);
    }
  }
  const result = await change(
    deps,
    context,
    id,
    null,
    'storefront.slider-pause.failed',
    async (slider, stamp) => {
      if ((slider.pausedAt !== null) === paused) return ok(null);
      // Only a pause gets here unpublished: buyers never saw such a slider.
      if (slider.publishedVersion === null) return err({ code: 'storefront.slider-not-published' });
      if (asked !== null) {
        const refused = askedRefusal(slider, asked.version, asked.answer);
        if (refused !== null) return err(refused);
      }
      await deps.sliders.setPaused(context.market, id, paused, stamp);
      const action = paused ? StorefrontSliderPaused : StorefrontSliderResumed;
      return ok(action.entry(id, { after: { version: slider.publishedVersion } }));
    },
  );
  return result.ok ? viewSlider(deps, context, id) : result;
}

/** Why a published version may not be shown again: it is another one now, or it names a claim. */
const askedRefusal = (
  slider: SliderRecord,
  version: number | null,
  claims: Problems | null,
): SliderFailure | null => {
  // Another admin published between the question and the lock: look again.
  if (version !== slider.publishedVersion) return { code: 'storefront.conflict' };
  if (claims === null) return { code: 'access.unavailable' };
  return claims.length > 0 ? { code: 'storefront.slider-incomplete', fields: claims } : null;
};

interface SwitchInput {
  readonly id: unknown;
  readonly slideId: unknown;
}

/**
 * Turns one slide of the published version off or on, at once and without a new version. Turning
 * it on is refused while its link is not live, while a text of the version names a certification
 * or when too many slides would be on the site. The same switch again changes nothing. Audited.
 */
export async function switchSliderSlide(
  deps: SliderDependencies,
  context: CallContext,
  input: SwitchInput,
  on: boolean,
): Promise<Result<SliderAdminView, SliderFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = sliderIdOf(input.id);
  if (id === null) return err({ code: 'storefront.slider-not-found' });
  const market = context.market;
  const slideId = input.slideId;
  const slideIn = (document: SliderDocument | null | undefined) =>
    document?.slides.find((slide) => slide.id === slideId) ?? null;
  const ask = async (document: SliderDocument) => {
    const slide = slideIn(document);
    const target = slide?.target ?? null;
    const targets = target === null ? [] : [target];
    const openPlans = await openTargetPages(deps, context, targets);
    const [owners, claims, offers] = await Promise.all([
      ownerFacts(deps, context, targets),
      claimProblems(deps, context, document),
      offerAnswers(deps, context, [slide === null ? null : { ...document, slides: [slide] }]),
    ]);
    return { owners, openPlans, claims, offers };
  };
  let asked: {
    readonly version: number | null;
    readonly answer: Awaited<ReturnType<typeof ask>>;
  } | null = null;
  if (on) {
    try {
      const read = await askPublished(deps, context, id, ask);
      if (!read.ok) return read;
      asked = read.value;
    } catch (error) {
      return failed(error, 'storefront.slider-slide-switch.failed', context);
    }
  }
  const result = await change(
    deps,
    context,
    id,
    null,
    'storefront.slider-slide-switch.failed',
    async (slider, stamp) => {
      const live =
        slider.publishedVersion === null
          ? null
          : await versionIn(deps, context, id, slider.publishedVersion);
      const document = live?.document ?? null;
      const slide = slideIn(document);
      if (document === null || slide === null) {
        return err({ code: 'storefront.slider-slide-not-found' });
      }
      const off = (await deps.sliders.slidesOff(market, [id])).get(id) ?? NONE_OFF;
      if (off.has(slide.id) !== on) return ok(null);
      if (asked !== null) {
        const refused = askedRefusal(slider, asked.version, asked.answer.claims);
        if (refused !== null) return err(refused);
        if (slide.target !== null) {
          const pages = limitToOpen(
            await targetPageFacts(deps, market, [slide.target]),
            asked.answer.openPlans,
          );
          const link = sliderLinkStatus(slide.target, { ...pages, ...asked.answer.owners });
          if (link === 'unknown') return err({ code: 'access.unavailable' });
          if (link !== 'live') return err({ code: 'storefront.slider-slide-link' });
        }
        const others = new Set([...off].filter((other) => other !== slide.id));
        const offered = offerStops(document, others, asked.answer.offers, stamp.at, slide.id);
        if (offered.stops.length > 0) return err({ code: 'storefront.slider-slide-offer' });
        if (offered.unanswered) return err({ code: 'access.unavailable' });
        if (tooManyLive(document, others, stamp.at, zoneOf(deps, context))) {
          return err({ code: 'storefront.slider-too-many-live' });
        }
      }
      await deps.sliders.switchSlide(market, id, slide.id, on, stamp);
      return ok(
        StorefrontSliderSlideSwitched.entry(id, {
          after: { slideId: slide.id as Id<'StorefrontSlide'>, on },
        }),
      );
    },
  );
  return result.ok ? viewSlider(deps, context, id) : result;
}
