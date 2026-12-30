import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  UNSERVED_PAGE_SCOPES,
  readContent,
  readTargeting,
  type PopupContent,
  type PopupDevices,
  type PopupLayout,
  type PopupOfferRef,
  type PopupPage,
  type PopupPageScope,
  type PopupTargeting,
} from '../domain/popups';
import type { CategoryParents } from '../domain/popup-overlap';
import { offerStateAt, UNAVAILABLE_OFFER } from '../domain/slider-offers';
import { slideOfferKey } from '../domain/sliders';
import { signUpFormsOn, withSignUpForms } from './guest-sign-up-forms';
import {
  MAX_POPUPS_LISTED,
  POPUP_ATTENTION,
  summaryOf,
  type PopupAttention,
  type PopupSummaryView,
} from './popup-flow';
import type { PopupOfferView } from './popup-offer-facts';
import {
  popupOfferAnswers,
  popupOfferView,
  withOfferAttention,
  type LiveOffer,
  type PopupOfferAnswers,
} from './popup-offer-flow';
import { untranslatedPopups } from './popup-translation-flow';
import type { PopupRecord, PopupVersionRecord } from './ports/popup.repository';
import type { PopupSpanCounts } from './ports/popup-stats';
import type { StorefrontDependencies } from './storefront-dependencies';

// The rows of the popups list and its calendar (popup upgrade PR 3.6): what each popup shows, where,
// with which offer, how often it was seen this week, and why it needs a person. Our own rows are
// read in one unit; everything another module owns is asked once for all rows, after the unit
// closed. An owner that does not answer leaves its part unknown: never "gone", "ended" or "0".

/** The days of the Views column, today included (UTC days, as engagement counts them). */
export const POPUP_VIEW_DAYS = 7;
/** Hours a popup has been live before "not seen" says something. */
const SEEN_AFTER_HOURS = POPUP_VIEW_DAYS * 24;
const ENDS_SOON_HOURS = 3 * 24;

/** One page a popup is aimed at, with the name of what it points at. */
export interface PopupWhere {
  readonly scope: PopupPageScope;
  readonly scopeId: string | null;
  readonly includeSubcategories: boolean;
  /** The name of the target, a category after its ancestors; empty when there is none to tell. */
  readonly names: readonly string[];
  /** `gone`: buyers cannot open it any more; `unknown`: its owner did not answer. */
  readonly state: 'ok' | 'gone' | 'unknown';
}

/** A row of the popups list: the version buyers see, or the draft of a popup never approved. */
export interface PopupRowView extends PopupSummaryView {
  /** Null only for a stored targeting that no longer passes the checks. */
  readonly where: readonly PopupWhere[] | null;
  readonly devices: PopupDevices | null;
  /** Null for a stored content that no longer passes the checks. */
  readonly layout: PopupLayout | null;
  /** The offer it advertises as it stands now; null: none. */
  readonly offer: PopupOfferView | null;
  /** The last {@link POPUP_VIEW_DAYS} days, approximate; null: the numbers could not be read. */
  readonly views: PopupSpanCounts | null;
}

/** A row with what only the server uses. */
export interface PopupRow {
  readonly view: PopupRowView;
  readonly targeting: PopupTargeting | null;
}

export interface PopupRows {
  readonly rows: readonly PopupRow[];
  /** The category tree of the read; null: it could not be read. */
  readonly parents: CategoryParents;
  /** Names one page of a popup, from what this read already asked. */
  readonly whereOf: (page: PopupPage) => PopupWhere;
}

interface Stored {
  readonly popup: PopupRecord;
  readonly shown: PopupVersionRecord | null;
  readonly summary: PopupSummaryView;
  readonly targeting: PopupTargeting | null;
  readonly layout: PopupLayout | null;
  readonly offer: PopupOfferRef | null;
  /** The live version with its offer, for the `offer-*` reasons; null: no offer, or not {@link active}. */
  readonly liveOffer: LiveOffer | null;
  /** The words buyers read, for `no-translation`; null: not {@link active}. */
  readonly liveContent: PopupContent | null;
  /** The shown version is the live one of a popup not archived and not over. */
  readonly active: boolean;
}

/** The answer of another module, or null when it fails. */
async function asked<T>(read: () => Promise<T | null> | undefined): Promise<T | null> {
  try {
    return (await read()) ?? null;
  } catch {
    return null;
  }
}

interface Targets {
  readonly categories: ReadonlyMap<
    string,
    { readonly parentId: string | null; readonly name: string }
  > | null;
  readonly products: ReadonlyMap<string, { readonly name: string }> | null;
  /** `slug` is null while the store is not open to buyers. */
  readonly sellers: ReadonlyMap<
    string,
    { readonly name: string; readonly slug: string | null }
  > | null;
  readonly landings: ReadonlyMap<string, { readonly name: string }> | null;
}

const EMPTY: ReadonlyMap<string, never> = new Map<string, never>();
const NAMES_DEPTH = 16;

function whereIn(targets: Targets, page: PopupPage): PopupWhere {
  const base = {
    scope: page.scope,
    scopeId: page.scopeId,
    includeSubcategories: page.includeSubcategories,
  };
  const id = page.scopeId;
  if (id === null) return { ...base, names: [], state: 'ok' };
  const answered = (known: ReadonlyMap<string, { readonly name: string }> | null): PopupWhere => {
    if (known === null) return { ...base, names: [], state: 'unknown' };
    const found = known.get(id);
    return found === undefined
      ? { ...base, names: [], state: 'gone' }
      : { ...base, names: [found.name], state: 'ok' };
  };
  switch (page.scope) {
    case 'category': {
      const own = answered(targets.categories);
      if (own.state !== 'ok' || targets.categories === null) return own;
      const names: string[] = [];
      let current: string | null = id;
      while (current !== null && names.length < NAMES_DEPTH) {
        const row: { readonly parentId: string | null; readonly name: string } | undefined =
          targets.categories.get(current);
        if (row === undefined) break;
        names.unshift(row.name);
        current = row.parentId;
      }
      return { ...own, names };
    }
    case 'product':
      return answered(targets.products);
    case 'seller': {
      const own = answered(targets.sellers);
      const closed = own.state === 'ok' && targets.sellers?.get(id)?.slug === null;
      return closed ? { ...own, state: 'gone' } : own;
    }
    case 'landing':
      return answered(targets.landings);
    default:
      return { ...base, names: [], state: 'ok' };
  }
}

/** The ids the pages of these targetings point at, per scope, each once. */
function idsAt(rows: readonly Stored[], scope: PopupPageScope): string[] {
  return [
    ...new Set(
      rows.flatMap((row) =>
        (row.targeting?.pages ?? []).flatMap((page) =>
          page.scope === scope && page.scopeId !== null ? [page.scopeId] : [],
        ),
      ),
    ),
  ];
}

async function readTargets(
  deps: StorefrontDependencies,
  context: CallContext,
  rows: readonly Stored[],
): Promise<Targets> {
  const categories = idsAt(rows, 'category');
  const products = idsAt(rows, 'product');
  const sellers = idsAt(rows, 'seller');
  const landings = idsAt(rows, 'landing').flatMap((value) => {
    const parsed = parseId<'StorefrontPage'>(value);
    return parsed.ok ? [parsed.value] : [];
  });
  const [tree, cards, stores, pages] = await Promise.all([
    categories.length === 0 ? [] : asked(() => deps.siteTargets.categories(context, null)),
    products.length === 0 ? EMPTY : asked(() => deps.siteTargets.products(context, products, null)),
    sellers.length === 0 ? EMPTY : asked(() => deps.menuTargets?.sellers(context, sellers)),
    landings.length === 0
      ? []
      : asked(async () => {
          const read = await deps.unitOfWork.run(
            context.market,
            async () => ok(await deps.pages.pagesByIds(context.market, landings)),
            { readOnly: true },
          );
          return read.ok ? read.value : null;
        }),
  ]);
  return {
    categories: tree === null ? null : new Map(tree.map((row) => [row.id, row])),
    products: cards,
    sellers: stores,
    landings:
      pages === null
        ? null
        : new Map(
            pages
              .filter((page) => page.archivedAt === null)
              .map((page) => [page.id as string, { name: page.title }]),
          ),
  };
}

const hoursLater = (from: Temporal.Instant, hours: number): Temporal.Instant => from.add({ hours });
const reached = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(at, now) <= 0;

/** What the list alone tells of a live version (`target-gone`, `not-seen`, `ends-soon`). */
function listReasons(
  row: Stored,
  told: readonly PopupAttention[],
  where: readonly PopupWhere[],
  offers: PopupOfferAnswers,
  views: PopupSpanCounts | null,
  now: Temporal.Instant,
): PopupAttention[] {
  const reasons: PopupAttention[] = [];
  if (where.some((page) => page.state === 'gone' && !UNSERVED_PAGE_SCOPES.includes(page.scope))) {
    reasons.push('target-gone');
  }
  if (row.summary.status !== 'live') return reasons;
  const approvedAt = row.shown?.approvedAt ?? null;
  // A popup whose offer nobody can check now may be hidden for that reason: nothing is guessed.
  const offerUnknown =
    row.offer !== null &&
    row.layout !== 'sign-up' &&
    offerStateAt(offers.get(slideOfferKey(row.offer)), now) === 'unknown';
  if (
    // A popup that only stops before its offer does, and a form without its discount, are still shown.
    told.every((reason) => reason === 'offer-extended' || reason === 'sign-up-without-offer') &&
    reasons.length === 0 &&
    !offerUnknown &&
    views?.shown === 0 &&
    approvedAt !== null &&
    reached(hoursLater(approvedAt, SEEN_AFTER_HOURS), now) &&
    reached(hoursLater(row.summary.startsAt, SEEN_AFTER_HOURS), now)
  ) {
    reasons.push('not-seen');
  }
  if (Temporal.Instant.compare(row.summary.endsAt, hoursLater(now, ENDS_SOON_HOURS)) < 0) {
    reasons.push('ends-soon');
  }
  return reasons;
}

/**
 * Every popup of the Market as a list row. `attention` asks other modules only about the popups
 * that can need a person: the counts of the tabs need no more.
 */
export async function readPopupRows(
  ports: StorefrontDependencies,
  context: CallContext,
  want: 'rows' | 'attention' = 'rows',
): Promise<PopupRows> {
  const deps = await withSignUpForms(ports, context);
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<Stored[], never>(
    context.market,
    async () => {
      const signUpForms = signUpFormsOn(deps);
      const popups = await deps.popups.listPopups(context.market, MAX_POPUPS_LISTED);
      const isActive = (popup: PopupRecord): boolean =>
        popup.liveVersionId !== null && popup.state !== 'archived' && !reached(popup.endsAt, now);
      const shownIds = popups.flatMap((popup) => {
        const id: Id<'StorefrontPopupVersion'> | null = popup.liveVersionId ?? popup.draftVersionId;
        return id === null || (want === 'attention' && !isActive(popup)) ? [] : [id];
      });
      const versions = new Map(
        (shownIds.length === 0
          ? []
          : await deps.popups.versionsByIds(context.market, shownIds)
        ).map((version) => [version.id as string, version]),
      );
      return ok(
        popups.map((popup) => {
          const shown = versions.get(popup.liveVersionId ?? popup.draftVersionId ?? '') ?? null;
          const content = shown === null ? null : readContent(shown.content);
          const offer = content?.offer ?? null;
          const active = shown !== null && isActive(popup);
          return {
            popup,
            shown,
            summary: summaryOf(
              popup,
              now,
              popup.liveVersionId === null ? null : shown,
              signUpForms,
            ),
            targeting: shown === null ? null : readTargeting(shown.targeting),
            layout: content?.layout ?? null,
            offer,
            liveOffer:
              active && content !== null && offer !== null ? { ...shown, content, offer } : null,
            liveContent: active ? content : null,
            active,
          };
        }),
      );
    },
    { readOnly: true },
  );
  const stored: readonly Stored[] = read.ok ? read.value : [];
  const today = now.toZonedDateTimeISO('UTC').toPlainDate();
  // Only a version buyers were shown has numbers; the others need no read to be 0.
  const counted = stored.flatMap((row) =>
    row.popup.liveVersionId === null || (want === 'attention' && row.summary.status !== 'live')
      ? []
      : [row.popup.id as string],
  );
  const [targets, offers, counts, untranslated] = await Promise.all([
    readTargets(deps, context, stored),
    popupOfferAnswers(
      deps,
      context,
      stored.map((row) => row.offer),
    ),
    counted.length === 0
      ? (EMPTY as ReadonlyMap<string, PopupSpanCounts>)
      : asked(() =>
          deps.popupStats?.countsOf(
            context,
            counted,
            today.subtract({ days: POPUP_VIEW_DAYS - 1 }),
            today,
          ),
        ),
    untranslatedPopups(
      deps,
      context,
      stored.flatMap(({ popup, liveContent }) =>
        liveContent === null ? [] : [{ id: popup.id, content: liveContent }],
      ),
    ),
  ]);
  const whereOf = (page: PopupPage) => whereIn(targets, page);
  const rows = stored.map((row): PopupRow => {
    const where = row.targeting?.pages.map(whereOf) ?? null;
    const views =
      row.popup.liveVersionId === null
        ? { shown: 0, used: 0 }
        : counts === null
          ? null
          : (counts.get(row.popup.id) ?? { shown: 0, used: 0 });
    const summary = withOfferAttention(row.summary, row.liveOffer, offers, now);
    const reasons = row.active
      ? [
          ...summary.attention,
          ...listReasons(row, summary.attention, where ?? [], offers, views, now),
          ...(untranslated.has(row.popup.id) ? (['no-translation'] as const) : []),
        ]
      : [];
    return {
      targeting: row.targeting,
      view: {
        ...summary,
        // One order everywhere: the reason that hides the popup first.
        attention: POPUP_ATTENTION.filter((reason) => reasons.includes(reason)),
        where,
        devices: row.targeting?.devices ?? null,
        layout: row.layout,
        offer:
          row.offer === null
            ? null
            : popupOfferView(
                deps,
                context,
                row.offer,
                offers.get(slideOfferKey(row.offer)) ?? UNAVAILABLE_OFFER,
                now,
              ),
        views,
      },
    };
  });
  return {
    rows,
    parents:
      targets.categories === null
        ? null
        : new Map([...targets.categories].map(([id, row]) => [id, row.parentId])),
    whereOf,
  };
}
