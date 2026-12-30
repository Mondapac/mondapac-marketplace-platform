import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import {
  nextChange,
  PAGE_NUMBER_MIN,
  parsePopupAsk,
  picturesOf,
  partsFit,
  readContent,
  readTargeting,
  readTiming,
  showNow,
  signUpPicturesFor,
  targetingMatches,
  waitsForArea,
  withoutDiscount,
  type PopupAlignment,
  type PopupContent,
  type PopupFormat,
  type PopupLayout,
  type PopupTargeting,
  type PopupTiming,
  type PopupTrigger,
  type SignUpLook,
} from '../domain/popups';
import { plainProductName, popupTextPrefix, popupWordsIn } from '../domain/popup-texts';
import { wireOfferLine, type WireOfferLine } from '../domain/slider-public';
import type { PopupOfferFacts } from './ports/popup-offers';
import { campaignShowings, popupRef } from './campaign-display';
import { signUpFormsOn, withSignUpForms } from './guest-sign-up-forms';
import { isApprovedOffer } from './popup-sign-up-offer';
import { chainOf } from './public-slide-flow';
import { libraryImageOf, slideImagePath } from './slide-images/slide-image';
import type { PopupRecord } from './ports/popup.repository';
import type { SlideImageFacts } from './ports/slide-image.store';
import { DEFAULT_POPUP_SETTINGS, type PopupSettings } from '../domain/popup-settings';
import type { PublishedPopupDependencies, StorefrontDependencies } from './storefront-dependencies';
import type { Temporal } from '@mondapac/shared-kernel';

// What a buyer reads of the popups: up to three ranked popups for the page, device and delivery area
// asked for, of the request's Market only (design popup-upgrade v3, Y15). The browser shows the first
// one its own memory allows (not closed, used or seen too often, and not inside the rest after any
// close), so a closed winner no longer leaves the page without a popup. A popup is served when it is approved (not paused, not
// archived), its window holds now, its stored content still passes the checks and its targeting
// meets the page. Its words are in the language asked for where a Reviewed translation exists. While the Market's popups are turned off nobody gets one. The answer carries the popup's rules of timing; whether the buyer's browser has
// already seen it, closed it or used it up is the buyer app's business (the memory is a key per
// popup in the browser). The reply varies by the asked page, so a cache keys on the whole query,
// and it says when it next changes, so a cache never holds it past a start or an end. It never asks
// who the buyer is: a sign-up form is in the answer for everyone and the browser keeps it for
// guests, so the answer holds no buyer data and may be cached.

export const MAX_PUBLIC_AGE_SECONDS = 60;
/** Popups read for one Market; far above what an admin team keeps approved at once. */
export const MAX_POPUPS_READ = 200;
/** Offers read for one answer: the popups of a page are few, and each read is a facade call. */
const MAX_OFFER_LOOKUPS = 5;
/** A popup with an offer is cached for less: the offer can be paused at any moment. */
const OFFER_PUBLIC_AGE_SECONDS = 30;
/** Ranked popups in one answer: enough for a buyer who closed one or two, never a list to scroll. */
export const MAX_PUBLIC_POPUPS = 3;

/** A ready-made picture by its key, or a library one by its id with the paths of its sizes. */
export interface PublishedPicture {
  readonly key: string;
  readonly desktopUrl?: string;
  readonly desktopSmallUrl?: string;
  readonly mobileUrl?: string;
  readonly mobileSmallUrl?: string;
}

/** The picture of a picture-only popup: uncropped, in two sizes, with its own size in pixels. */
export interface PublishedPopupPicture {
  readonly key: string;
  readonly popupUrl: string;
  readonly popupSmallUrl: string;
  /** The size of the larger one, so the site keeps its room while it loads. */
  readonly width: number;
  readonly height: number;
  /** The tall 4:5 picture phones show instead; absent: the same one, smaller. */
  readonly phone?: {
    readonly key: string;
    readonly mobileUrl: string;
    readonly mobileSmallUrl: string;
  };
  readonly description: string;
}

/**
 * A `card` always has its `headline`, `ctaLabel` and `href`; a `picture` has its `picture` and, when
 * it is a link, its `href`; a `sign-up` has its `headline` and `signUp`.
 */
export interface PublishedPopup {
  readonly id: string;
  readonly versionNo: number;
  readonly format: PopupFormat;
  readonly layout: PopupLayout;
  readonly eyebrow: string | null;
  readonly headline: string | null;
  readonly body: string | null;
  readonly ctaLabel: string | null;
  /** A site path from the allow-list in code. */
  readonly href: string | null;
  readonly dismissLabel: string | null;
  /** Where the text of a top bar stands; always `center` for a modal. */
  readonly alignment: PopupAlignment;
  readonly image:
    | (PublishedPicture & {
        readonly alt: string;
        readonly decorative: boolean;
        /** The picture phones show instead; absent: the main one. */
        readonly phone?: PublishedPicture;
      })
    | null;
  readonly picture: PublishedPopupPicture | null;
  /** Of a sign-up form only, so the answer about any other popup is as it always was. */
  readonly signUp?: PublishedSignUp;
  readonly trigger: PopupTrigger;
  readonly delaySeconds: number;
  readonly restDays: number | null;
  readonly maxViews: number;
  /** The big number of the offer ("$10 off"), written from the offer itself; null: no offer. */
  readonly offerText: string | null;
  /** The terms line, written from the offer itself and never editable; null: no offer. */
  readonly terms: string | null;
  /**
   * The facts behind `offerText` and `terms`, for a site that words them in another language; the
   * two texts are always English. Null: no offer.
   */
  readonly offer: PublishedPopupOffer | null;
}

/**
 * What a sign-up form has beside its texts and its timing. It is for guests: the browser, which
 * alone knows whether somebody is signed in, keeps it from everyone else.
 */
export interface PublishedSignUp {
  /** `text` too where the picture is missing in the language asked for. */
  readonly look: SignUpLook;
  /** The pictures in the language asked for; absent with the `text` look. */
  readonly art?: PublishedSignUpArt;
  readonly benefits: readonly string[];
  /** From which page of the visit on it may open. */
  readonly pageNumber: number;
  /** The per cent of guests whose browser does not show it; never sent back with a person. */
  readonly holdoutPercent: number;
}

/** A library picture in its two sizes. */
export interface PublishedArtPicture {
  readonly key: string;
  readonly url: string;
  readonly smallUrl: string;
}

/** The pictures of a sign-up form: the tall one beside it, and the wide one above it on phones. */
export interface PublishedSignUpArt {
  readonly desktop: PublishedArtPicture;
  /** Absent: phones see the text look. */
  readonly phone?: PublishedArtPicture;
  /** The words and message of the picture; null: decorative. */
  readonly description: string | null;
}

/** An offer's line as the slides carry it, with the product a special price is for. */
export type PublishedPopupOffer = WireOfferLine & {
  readonly productName: string | null;
  readonly endsAt: string | null;
  readonly timeZone: string;
};

const publishedOffer = (facts: PopupOfferFacts): PublishedPopupOffer => ({
  ...wireOfferLine(facts.kind === 'price' ? facts : { ...facts, kind: 'reward' }),
  productName: facts.kind === 'price' ? plainProductName(facts.productName) : null,
  endsAt: facts.endsAt?.toString() ?? null,
  timeZone: facts.timeZone,
});

export interface PublishedPopupAnswer {
  /**
   * Up to {@link MAX_PUBLIC_POPUPS} popups, best first, and in its own place among them at most one
   * sign-up form more; the browser shows the first it allows.
   */
  readonly popups: readonly PublishedPopup[];
  /**
   * The first of `popups` that is no sign-up form, or null: kept for a buyer site that predates the
   * ranked list.
   */
  readonly popup: PublishedPopup | null;
  /**
   * The request names no delivery area, and a popup aimed at areas would otherwise meet it: the site
   * then looks up the buyer's area and asks again. False: the area changes nothing, so the site
   * never sends the buyer's postcode anywhere for a popup.
   */
  readonly byArea: boolean;
  /** Days without any popup in a browser that closed one (a Market setting); 0: none. */
  readonly globalRestDays: number;
  /** Popups wait while the buyer's cart has items; the browser knows the cart, this answer never does. */
  readonly holdWithCart: boolean;
  readonly nextChangeAt: Temporal.Instant | null;
  /** Seconds a cache may keep this answer: at most 60 and never past `nextChangeAt`. */
  readonly maxAgeSeconds: number;
}

export type PublicPopupFailure = {
  readonly code: 'validation.failed';
  readonly fields: Problems;
};

interface Candidate {
  readonly record: PopupRecord;
  readonly versionNo: number;
  readonly content: PopupContent;
  readonly targeting: PopupTargeting;
  readonly timing: PopupTiming;
}

type Library = ReadonlyMap<string, SlideImageFacts>;

/** The ids of the library pictures a content names (a ready-made one has none). */
export const libraryIdsOf = (content: PopupContent): string[] => [
  ...new Set(picturesOf(content).flatMap(({ ref }) => libraryImageOf(ref) ?? [])),
];

function publishedImage(
  marketId: string,
  image: NonNullable<PopupContent['image']>,
  library: Library,
): PublishedPopup['image'] {
  // A missing library row (never expected) shows the popup without that picture.
  const main = publishedPicture(marketId, image.ref, library);
  if (main === null) return null;
  const phone = image.phone === null ? null : publishedPicture(marketId, image.phone.ref, library);
  return {
    ...main,
    alt: image.alt,
    decorative: image.decorative,
    ...(phone === null ? {} : { phone }),
  };
}

/** The picture of a picture-only popup; null when its library row is gone (never expected). */
function publishedWhole(
  marketId: string,
  picture: NonNullable<PopupContent['picture']>,
  library: Library,
): PublishedPopupPicture | null {
  const { desktop, phone, description } = picture;
  const size = library.get(desktop.ref)?.popup ?? null;
  if (size === null) return null;
  return {
    key: desktop.ref,
    popupUrl: slideImagePath(marketId, desktop.ref, 'popup'),
    popupSmallUrl: slideImagePath(marketId, desktop.ref, 'popup-small'),
    ...size,
    ...(phone !== null && library.get(phone.ref)?.hasMobile === true
      ? {
          phone: {
            key: phone.ref,
            mobileUrl: slideImagePath(marketId, phone.ref, 'mobile'),
            mobileSmallUrl: slideImagePath(marketId, phone.ref, 'mobile-small'),
          },
        }
      : {}),
    description,
  };
}

/** The look and pictures of a sign-up form in a language; the text look when a picture is gone. */
function publishedLook(
  marketId: string,
  content: PopupContent,
  language: string | null,
  library: Library,
): Pick<PublishedSignUp, 'look' | 'art'> {
  const pictures = signUpPicturesFor(content, language);
  const facts = pictures === null ? undefined : library.get(pictures.desktop.ref);
  if (content.look === null || pictures === null || facts?.hasMobile !== true) {
    return { look: 'text' };
  }
  const sized = (ref: string, size: 'mobile' | 'desktop'): PublishedArtPicture => ({
    key: ref,
    url: slideImagePath(marketId, ref, size),
    smallUrl: slideImagePath(marketId, ref, `${size}-small`),
  });
  const { desktop, phone, description } = pictures;
  return {
    look: content.look,
    art: {
      desktop: sized(desktop.ref, 'mobile'),
      ...(phone !== null && library.has(phone.ref) ? { phone: sized(phone.ref, 'desktop') } : {}),
      description,
    },
  };
}

function publishedPicture(
  marketId: string,
  ref: string,
  library: Library,
): PublishedPicture | null {
  const base = { key: ref };
  const id = libraryImageOf(ref);
  if (id === null) return base;
  const found = library.get(id);
  if (found === undefined) return null;
  return {
    ...base,
    desktopUrl: slideImagePath(marketId, id, 'desktop'),
    desktopSmallUrl: slideImagePath(marketId, id, 'desktop-small'),
    ...(found.hasMobile
      ? {
          mobileUrl: slideImagePath(marketId, id, 'mobile'),
          mobileSmallUrl: slideImagePath(marketId, id, 'mobile-small'),
        }
      : {}),
  };
}

/**
 * One popup in the public shape: its texts, picture paths, timing rules and the offer's own words.
 * Also what the admin's preview answers, so the two never drift apart.
 */
export function publishedPopupOf(
  deps: Pick<StorefrontDependencies, 'terms'>,
  context: CallContext,
  popup: {
    readonly id: string;
    readonly versionNo: number;
    readonly format: PopupFormat;
    readonly content: PopupContent;
    readonly timing: PopupTiming;
    readonly holdoutPercent: number | null;
    readonly offer: PopupOfferFacts | null;
    readonly library: Library;
    /** The language it is read in, one that buyers may choose; null: the default one. */
    readonly language: string | null;
  },
): PublishedPopup {
  const { content, timing } = popup;
  const written = popup.offer === null ? null : deps.terms.write(context, popup.offer);
  return {
    id: popup.id,
    versionNo: popup.versionNo,
    format: popup.format,
    layout: content.layout,
    eyebrow: content.eyebrow,
    headline: content.headline,
    body: content.body,
    ctaLabel: content.ctaLabel,
    href: content.picture === null ? content.ctaPath : content.picture.linkPath,
    dismissLabel: content.dismissLabel,
    alignment: content.alignment,
    image:
      content.image === null
        ? null
        : publishedImage(context.market.marketId, content.image, popup.library),
    picture:
      content.picture === null
        ? null
        : publishedWhole(context.market.marketId, content.picture, popup.library),
    ...(content.layout === 'sign-up'
      ? {
          signUp: {
            ...publishedLook(context.market.marketId, content, popup.language, popup.library),
            benefits: content.benefits,
            pageNumber: timing.pageNumber ?? PAGE_NUMBER_MIN,
            holdoutPercent: popup.holdoutPercent ?? 0,
          },
        }
      : {}),
    trigger: timing.trigger,
    delaySeconds: timing.delaySeconds,
    restDays: timing.restDays,
    maxViews: timing.maxViews,
    offerText: written === null ? null : written.offerText,
    terms: written === null ? null : written.terms,
    offer: popup.offer === null ? null : publishedOffer(popup.offer),
  };
}

async function readPublishedPopup(
  ports: PublishedPopupDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<PublishedPopupAnswer, PublicPopupFailure>> {
  const parsed = parsePopupAsk(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const deps = await withSignUpForms(ports, context);
  const ask = parsed.value;
  const now = deps.clock.now();
  const signUpForms = signUpFormsOn(deps);

  // 1. Our own rows, in one read-only unit of the request's Market.
  const read = await deps.unitOfWork.run<
    {
      settings: PopupSettings;
      all: readonly PopupRecord[];
      candidates: readonly Candidate[];
    },
    never
  >(
    context.market,
    async () => {
      const settings =
        (await deps.popupSettings.latest(context.market))?.settings ?? DEFAULT_POPUP_SETTINGS;
      if (!settings.enabled) return ok({ settings, all: [], candidates: [] });
      const all = await deps.popups.servedAfter(context.market, now, MAX_POPUPS_READ);
      const liveNow = showNow(
        all.map((record) => ({ ...record, popupId: record.id })),
        now,
      );
      const ids = liveNow.flatMap((p) => (p.liveVersionId === null ? [] : [p.liveVersionId]));
      const versions = new Map(
        (await deps.popups.versionsByIds(context.market, ids)).map((v) => [v.id as string, v]),
      );
      const candidates: Candidate[] = [];
      for (const record of liveNow) {
        const version =
          record.liveVersionId === null ? undefined : versions.get(record.liveVersionId);
        if (version === undefined) continue;
        const content = readContent(version.content);
        const targeting = readTargeting(version.targeting);
        const timing = readTiming(version.timing);
        // A row that no longer passes the checks is not served.
        if (content === null || targeting === null || timing === null) continue;
        if (!partsFit(content, targeting, timing)) continue;
        // Turned off in the Market, a sign-up form is not shown, approved before or not.
        if (content.layout === 'sign-up' && !signUpForms) continue;
        candidates.push({ record, versionNo: version.versionNo, content, targeting, timing });
      }
      return ok({ settings, all, candidates });
    },
    { readOnly: true },
  );
  if (!read.ok) return ok(UNAVAILABLE);
  const { settings, all } = read.value;

  // A popup of a campaign waits for the campaign's time, and leaves with it.
  const campaigns = await campaignShowings(
    deps,
    context,
    read.value.candidates.map(({ record }) => popupRef(record.id)),
    now,
  );
  const candidates = read.value.candidates.filter(
    ({ record }) => campaigns.of(popupRef(record.id)).shows,
  );

  // 2. The category tree decides which category scopes cover this page (a category with its
  // subcategories). Without the tree those entries do not match and the answer is not cached.
  let degraded = !campaigns.known;
  const needsTree =
    ask.page.kind === 'category' &&
    candidates.some((c) =>
      c.targeting.pages.some(
        (p) => p.scope === 'category' && p.scopeId !== null && p.includeSubcategories,
      ),
    );
  let chain: string[] = [];
  if (needsTree) {
    const tree = await deps.links.categories(context);
    if (tree === null) degraded = true;
    else chain = chainOf(tree, ask.page.id ?? undefined);
  }

  const matching = candidates.filter((c) => targetingMatches(c.targeting, ask, chain));
  // A popup that advertises an offer is served only while the offer is live. The first matching
  // popups that pass, in rank order, are the answer. An offer that cannot be read hides its popup
  // and keeps the answer out of every cache.
  const chosen: { readonly candidate: Candidate; readonly offer: PopupOfferFacts | null }[] = [];
  let lookups = 0;
  let promos = 0;
  let hasSignUp = false;
  let followsOffer = false;
  for (const candidate of matching) {
    if (candidate.content.layout === 'sign-up') {
      // One more, never in the place of a promotion: a buyer who is signed in does not see it.
      if (hasSignUp) continue;
      hasSignUp = true;
      const ref = candidate.content.offer;
      if (ref === null) {
        chosen.push({ candidate, offer: null });
        continue;
      }
      // Its discount is an extra, so the form never hides with it: without the approved one it is
      // the text look, with no offer and no picture that may have an amount on it.
      followsOffer = true;
      const found = await deps.offers.describe(context, ref);
      if (found.status === 'unavailable') degraded = true;
      chosen.push(
        found.status === 'found' && isApprovedOffer(candidate.content.offerFacts, found.offer)
          ? { candidate, offer: found.offer }
          : {
              candidate: { ...candidate, content: withoutDiscount(candidate.content) },
              offer: null,
            },
      );
      continue;
    }
    if (promos >= MAX_PUBLIC_POPUPS) continue;
    const ref = candidate.content.offer;
    if (ref === null) {
      promos += 1;
      chosen.push({ candidate, offer: null });
      continue;
    }
    if (lookups >= MAX_OFFER_LOOKUPS) continue;
    lookups += 1;
    const found = await deps.offers.describe(context, ref);
    if (found.status === 'unavailable') {
      degraded = true;
      continue;
    }
    if (found.status === 'missing' || !found.offer.live) continue;
    if (
      found.offer.endsAt !== null &&
      now.epochMilliseconds >= found.offer.endsAt.epochMilliseconds
    ) {
      continue;
    }
    promos += 1;
    chosen.push({ candidate, offer: found.offer });
  }
  // The answer changes at the next start or end of a popup or of its campaign, or when a served
  // offer ends.
  let next = nextChange(all, now);
  for (const end of [
    ...read.value.candidates.map(({ record }) => campaigns.of(popupRef(record.id)).changesAt),
    ...chosen.map(({ offer }) => offer?.endsAt ?? null),
  ]) {
    if (end !== null && (next === null || end.epochMilliseconds < next.epochMilliseconds)) {
      next = end;
    }
  }

  // 3. The uploaded library images of the served popups, from our own table, in one read.
  const imageIds = chosen.flatMap(({ candidate }) => libraryIdsOf(candidate.content));
  const library =
    imageIds.length === 0
      ? new Map<string, SlideImageFacts>()
      : await deps.unitOfWork
          .run(
            context.market,
            async () => ok(await deps.slideImages.existing(context.market, imageIds)),
            { readOnly: true },
          )
          .then((r) => (r.ok ? r.value : null));
  if (library === null) return ok(UNAVAILABLE);
  // 4. The words in the buyer's language, for all the served popups in one read; the English when
  // it is the default language, one that is not Published, or the read fails (the safe value).
  const translated =
    ask.language === null || chosen.length === 0
      ? null
      : await deps.pageTranslations.textsOf(
          context,
          ask.language,
          chosen.map(({ candidate }) => popupTextPrefix(candidate.record.id)),
        );
  const drawn = chosen.map(({ candidate, offer }) =>
    publishedPopupOf(deps, context, {
      id: candidate.record.id,
      versionNo: candidate.versionNo,
      format: candidate.record.format,
      content: popupWordsIn(candidate.record.id, candidate.content, translated),
      timing: candidate.timing,
      holdoutPercent: candidate.targeting.holdoutPercent,
      offer,
      library,
      // No answer about the language is the English, for the pictures as for the words.
      language: translated === null ? null : ask.language,
    }),
  );
  // A picture-only popup without its picture is nothing to show.
  const popups = drawn.filter(({ layout, picture }) => layout !== 'picture' || picture !== null);
  // A form that waits for its discount is read again as soon as one that shows it.
  const withOffer = followsOffer || chosen.some(({ offer }) => offer !== null);

  const untilChange =
    next === null
      ? MAX_PUBLIC_AGE_SECONDS
      : Math.max(0, Math.floor(next.epochMilliseconds / 1000 - now.epochMilliseconds / 1000));
  return ok({
    popups,
    popup: popups.find(({ layout }) => layout !== 'sign-up') ?? null,
    byArea: candidates.some((c) => waitsForArea(c.targeting, ask, chain)),
    globalRestDays: settings.restDays,
    holdWithCart: settings.holdWithCart,
    nextChangeAt: next,
    maxAgeSeconds: degraded
      ? 0
      : Math.min(withOffer ? OFFER_PUBLIC_AGE_SECONDS : MAX_PUBLIC_AGE_SECONDS, untilChange),
  });
}

/** What a buyer gets when a read fails: no popup, and nothing cached (never a 500 on a page view). */
const UNAVAILABLE: PublishedPopupAnswer = {
  popups: [],
  popup: null,
  byArea: false,
  globalRestDays: DEFAULT_POPUP_SETTINGS.restDays,
  holdWithCart: DEFAULT_POPUP_SETTINGS.holdWithCart,
  nextChangeAt: null,
  maxAgeSeconds: 0,
};

/** A short in-process cache of whole answers: the query (id, area) is the buyer's, so it is bounded. */
const CACHE_SECONDS = 10;
const CACHE_ENTRIES = 500;
interface CachedAnswer {
  readonly readAt: number;
  readonly until: number;
  readonly answer: PublishedPopupAnswer;
}
type AnswerCache = Map<string, CachedAnswer>;
const caches = new WeakMap<object, AnswerCache>();

function cacheKeyOf(context: CallContext, input: unknown): string | null {
  const parsed = parsePopupAsk(input);
  return parsed.ok ? `${context.market.marketId}|${JSON.stringify(parsed.value)}` : null;
}

export async function viewPublishedPopup(
  deps: PublishedPopupDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<PublishedPopupAnswer, PublicPopupFailure>> {
  const key = cacheKeyOf(context, input);
  const cache: AnswerCache = caches.get(deps.popups) ?? new Map<string, CachedAnswer>();
  caches.set(deps.popups, cache);
  const nowMs = deps.clock.now().epochMilliseconds;
  const hit = key === null ? undefined : cache.get(key);
  if (hit !== undefined && hit.until > nowMs) {
    // The time it was kept here comes off, so no cache behind this one holds it past its minute.
    const age = Math.ceil((nowMs - hit.readAt) / 1000);
    return ok({ ...hit.answer, maxAgeSeconds: Math.max(0, hit.answer.maxAgeSeconds - age) });
  }
  let result: Result<PublishedPopupAnswer, PublicPopupFailure>;
  try {
    result = await readPublishedPopup(deps, context, input);
  } catch {
    // A failed read is an empty answer that is not cached, never an error page for a buyer.
    return ok(UNAVAILABLE);
  }
  if (key !== null && result.ok && result.value.maxAgeSeconds > 0) {
    if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
    const seconds = Math.min(CACHE_SECONDS, result.value.maxAgeSeconds);
    cache.set(key, { readAt: nowMs, until: nowMs + seconds * 1000, answer: result.value });
  }
  return result;
}
