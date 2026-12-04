import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import {
  nextChange,
  parsePopupAsk,
  readContent,
  readTargeting,
  readTiming,
  showNow,
  targetingMatches,
  type PopupContent,
  type PopupFormat,
  type PopupTargeting,
  type PopupTiming,
  type PopupTrigger,
} from '../domain/popups';
import type { PopupOfferFacts } from './ports/popup-offers';
import { chainOf } from './public-slide-flow';
import { libraryImageOf, slideImagePath } from './slide-images/slide-image';
import type { PopupRecord } from './ports/popup.repository';
import type { StorefrontDependencies } from './storefront-dependencies';
import type { Temporal } from '@mondapac/shared-kernel';

// What a buyer reads of the popups: at most one popup for the page, device and delivery area asked
// for, of the request's Market only. A popup is served when it is approved (not paused, not
// archived), its window holds now, its stored content still passes the checks and its targeting
// meets the page. The answer carries the popup's rules of timing; whether the buyer's browser has
// already seen it, closed it or used it up is the buyer app's business (the memory is a key per
// popup in the browser). The reply varies by the asked page, so a cache keys on the whole query,
// and it says when it next changes, so a cache never holds it past a start or an end. This phase
// answers the audience `everyone` only, so the answer holds no buyer data and may be cached.

export const MAX_PUBLIC_AGE_SECONDS = 60;
/** Popups read for one Market; far above what an admin team keeps approved at once. */
const MAX_POPUPS_READ = 200;
/** Offers read for one answer: the popups of a page are few, and each read is a facade call. */
const MAX_OFFER_LOOKUPS = 5;
/** A popup with an offer is cached for less: the offer can be paused at any moment. */
const OFFER_PUBLIC_AGE_SECONDS = 30;

export interface PublishedPopup {
  readonly id: string;
  readonly versionNo: number;
  readonly format: PopupFormat;
  readonly eyebrow: string | null;
  readonly headline: string;
  readonly body: string | null;
  readonly ctaLabel: string;
  /** A site path from the allow-list in code. */
  readonly href: string;
  readonly dismissLabel: string | null;
  readonly image: {
    readonly key: string;
    readonly alt: string;
    readonly decorative: boolean;
    readonly desktopUrl?: string;
    readonly desktopSmallUrl?: string;
    readonly mobileUrl?: string;
    readonly mobileSmallUrl?: string;
  } | null;
  readonly trigger: PopupTrigger;
  readonly delaySeconds: number;
  readonly restDays: number | null;
  readonly maxViews: number;
  /** The big number of the offer ("$10 off"), written from the offer itself; null: no offer. */
  readonly offerText: string | null;
  /** The terms line, written from the offer itself and never editable; null: no offer. */
  readonly terms: string | null;
}

export interface PublishedPopupAnswer {
  readonly popup: PublishedPopup | null;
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

function publishedImage(
  marketId: string,
  image: NonNullable<PopupContent['image']>,
  library: ReadonlyMap<string, { readonly hasMobile: boolean }>,
): PublishedPopup['image'] {
  const base = { key: image.ref, alt: image.alt, decorative: image.decorative };
  const id = libraryImageOf(image.ref);
  if (id === null) return base;
  const found = library.get(id);
  // A missing library row (never expected) shows the popup without a picture.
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

async function readPublishedPopup(
  deps: StorefrontDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<PublishedPopupAnswer, PublicPopupFailure>> {
  const parsed = parsePopupAsk(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const ask = parsed.value;
  const now = deps.clock.now();

  // 1. Our own rows, in one read-only unit of the request's Market.
  const read = await deps.unitOfWork.run<
    { all: readonly PopupRecord[]; candidates: readonly Candidate[] },
    never
  >(
    context.market,
    async () => {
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
        candidates.push({ record, versionNo: version.versionNo, content, targeting, timing });
      }
      return ok({ all, candidates });
    },
    { readOnly: true },
  );
  if (!read.ok) return ok(UNAVAILABLE);
  const { all, candidates } = read.value;

  // 2. The category tree decides which category scopes cover this page (a category with its
  // subcategories). Without the tree those entries do not match and the answer is not cached.
  let degraded = false;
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
  // A popup that advertises an offer is shown only while the offer is live; the first that is
  // wins. An offer that cannot be read hides its popup and keeps the answer out of every cache.
  let chosen: Candidate | null = null;
  let offer: PopupOfferFacts | null = null;
  let lookups = 0;
  for (const candidate of matching) {
    const ref = candidate.content.offer;
    if (ref === null) {
      chosen = candidate;
      break;
    }
    if (lookups >= MAX_OFFER_LOOKUPS) break;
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
    chosen = candidate;
    offer = found.offer;
    break;
  }
  const nextOwn = nextChange(all, now);
  const offerEnd = offer?.endsAt ?? null;
  const next =
    offerEnd !== null &&
    (nextOwn === null || offerEnd.epochMilliseconds < nextOwn.epochMilliseconds)
      ? offerEnd
      : nextOwn;

  // 3. The uploaded library image of the one popup that is shown, from our own table.
  let published: PublishedPopup | null = null;
  if (chosen !== null) {
    const imageId = chosen.content.image === null ? null : libraryImageOf(chosen.content.image.ref);
    const library =
      imageId === null
        ? new Map<string, { readonly hasMobile: boolean }>()
        : await deps.unitOfWork
            .run(
              context.market,
              async () => ok(await deps.slideImages.existing(context.market, [imageId])),
              { readOnly: true },
            )
            .then((r) => (r.ok ? r.value : null));
    if (library === null) return ok(UNAVAILABLE);
    const written = offer === null ? null : deps.terms.write(context, offer);
    published = {
      id: chosen.record.id,
      versionNo: chosen.versionNo,
      format: chosen.record.format,
      eyebrow: chosen.content.eyebrow,
      headline: chosen.content.headline,
      body: chosen.content.body,
      ctaLabel: chosen.content.ctaLabel,
      href: chosen.content.ctaPath,
      dismissLabel: chosen.content.dismissLabel,
      image:
        chosen.content.image === null
          ? null
          : publishedImage(context.market.marketId, chosen.content.image, library),
      trigger: chosen.timing.trigger,
      delaySeconds: chosen.timing.delaySeconds,
      restDays: chosen.timing.restDays,
      maxViews: chosen.timing.maxViews,
      offerText: written === null ? null : written.offerText,
      terms: written === null ? null : written.terms,
    };
  }

  const untilChange =
    next === null
      ? MAX_PUBLIC_AGE_SECONDS
      : Math.max(0, Math.floor(next.epochMilliseconds / 1000 - now.epochMilliseconds / 1000));
  return ok({
    popup: published,
    nextChangeAt: next,
    maxAgeSeconds: degraded
      ? 0
      : Math.min(offer === null ? MAX_PUBLIC_AGE_SECONDS : OFFER_PUBLIC_AGE_SECONDS, untilChange),
  });
}

/** What a buyer gets when a read fails: no popup, and nothing cached (never a 500 on a page view). */
const UNAVAILABLE: PublishedPopupAnswer = { popup: null, nextChangeAt: null, maxAgeSeconds: 0 };

/** A short in-process cache of whole answers: the query (id, area) is the buyer's, so it is bounded. */
const CACHE_SECONDS = 10;
const CACHE_ENTRIES = 500;
type AnswerCache = Map<string, { until: number; answer: PublishedPopupAnswer }>;
const caches = new WeakMap<object, AnswerCache>();

function cacheKeyOf(context: CallContext, input: unknown): string | null {
  const parsed = parsePopupAsk(input);
  return parsed.ok ? `${context.market.marketId}|${JSON.stringify(parsed.value)}` : null;
}

export async function viewPublishedPopup(
  deps: StorefrontDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<PublishedPopupAnswer, PublicPopupFailure>> {
  const key = cacheKeyOf(context, input);
  const cache: AnswerCache =
    caches.get(deps.popups) ?? new Map<string, { until: number; answer: PublishedPopupAnswer }>();
  caches.set(deps.popups, cache);
  const nowMs = deps.clock.now().epochMilliseconds;
  const hit = key === null ? undefined : cache.get(key);
  if (hit !== undefined && hit.until > nowMs) return ok(hit.answer);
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
    cache.set(key, { until: nowMs + seconds * 1000, answer: result.value });
  }
  return result;
}
