import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { sharedPages, sharedWindow, type CategoryParents } from '../domain/popup-overlap';
import {
  popupStatusOf,
  prioritiesBeside,
  readTargeting,
  servedOrder,
  type PopupPage,
  type PopupStatus,
  type PopupWindow,
} from '../domain/popups';
import { adminOf } from './page-flow';
import { popupIdOf, type PopupFailure } from './popup-flow';
import type { PopupRecord, PopupVersionRecord } from './ports/popup.repository';
import { MAX_POPUPS_READ } from './public-popup-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The Order card of the popup editor (popup upgrade PR 3.4): the approved popups a buyer could meet
// on the same page at the same time as this one, in the order buyers are offered them, with the
// priority that would put this one before or after each. A read: moving changes only this popup's
// own draft, through the usual save and approval.

/** One page where two popups meet; `name`: its category or product, null when there is none to tell. */
export interface PopupOverlapPage extends PopupPage {
  readonly name: string | null;
}

export interface PopupOverlapItem {
  readonly id: Id<'StorefrontPopup'>;
  readonly internalName: string;
  readonly status: PopupStatus;
  readonly format: PopupRecord['format'];
  readonly priority: number;
  /** What both popups are shown on. */
  readonly devices: 'all' | 'desktop' | 'mobile';
  readonly pages: readonly PopupOverlapPage[];
  /** The time both windows are open, from now on. */
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  /** The priority that offers this popup just before the other; null: the other is at the top. */
  readonly before: number | null;
  /** The priority that offers this popup just after the other; null: the other is at the bottom. */
  readonly after: number | null;
}

export interface PopupOverlaps {
  /** The version compared: the draft, else the live one. */
  readonly versionNo: number;
  readonly priority: number;
  /** Best first, without this popup. */
  readonly items: readonly PopupOverlapItem[];
  /** False: some may be missing, as categories did not answer or too many popups are approved. */
  readonly complete: boolean;
}

interface Read {
  readonly self: PopupVersionRecord;
  readonly window: PopupWindow;
  /** Every approved popup was read, not only the first {@link MAX_POPUPS_READ}. */
  readonly all: boolean;
  readonly others: readonly { readonly popup: PopupRecord; readonly live: PopupVersionRecord }[];
}

const hasId =
  (scope: PopupPage['scope']) =>
  (page: PopupPage): boolean =>
    page.scope === scope && page.scopeId !== null;

/** The answer of another module, or null when it fails. */
async function asked<T>(read: () => Promise<T | null>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

export async function viewPopupOverlaps(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown },
): Promise<Result<PopupOverlaps, PopupFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = popupIdOf(input?.popup);
  if (id === null) return err({ code: 'storefront.popup-not-found' });
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<Read, PopupFailure>(
    context.market,
    async () => {
      const popup = await deps.popups.findPopup(context.market, id);
      const versionId = popup?.draftVersionId ?? popup?.liveVersionId ?? null;
      const self =
        versionId === null ? null : await deps.popups.findVersion(context.market, id, versionId);
      if (popup === null || self === null) {
        return err({ code: 'storefront.popup-not-found' } as const);
      }
      const served = await deps.popups.servedAfter(context.market, now, MAX_POPUPS_READ);
      const others = served.filter((other) => other.id !== id);
      const liveIds = others.flatMap((other) =>
        other.liveVersionId === null ? [] : [other.liveVersionId],
      );
      const versions = new Map(
        (liveIds.length === 0 ? [] : await deps.popups.versionsByIds(context.market, liveIds)).map(
          (version) => [version.id, version],
        ),
      );
      return ok({
        self,
        all: served.length < MAX_POPUPS_READ,
        // Approval may have fixed the end of the live version from its offer.
        window: {
          startsAt: self.startsAt,
          endsAt: popup.draftVersionId === null ? popup.endsAt : self.endsAt,
        },
        others: others.flatMap((other) => {
          const live = other.liveVersionId === null ? null : versions.get(other.liveVersionId);
          return live == null ? [] : [{ popup: other, live }];
        }),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;

  const { self, window, all, others } = read.value;
  const targeting = readTargeting(self.targeting);
  const ahead = Temporal.Instant.compare(now, window.endsAt) < 0;
  const met = others.flatMap(({ popup, live }) => {
    const theirs = readTargeting(live.targeting);
    const both = sharedWindow(window, popup);
    if (targeting === null || theirs === null || both === null || !ahead) return [];
    const startsAt = Temporal.Instant.compare(both.startsAt, now) < 0 ? now : both.startsAt;
    return [{ popup, theirs, startsAt, endsAt: both.endsAt }];
  });
  // The tree is asked after the unit closed, and only when a category is in play.
  const pages = [...(targeting?.pages ?? []), ...met.flatMap(({ theirs }) => theirs.pages)];
  const tree =
    met.length > 0 && pages.some(hasId('category'))
      ? await asked(() => deps.siteTargets.categories(context, null))
      : [];
  const parents: CategoryParents =
    tree === null ? null : new Map(tree.map((row) => [row.id, row.parentId]));
  const found = met.flatMap(({ theirs, ...rest }) => {
    const shared = targeting === null ? [] : sharedPages(targeting, theirs, parents);
    const devices = targeting?.devices === 'all' ? theirs.devices : (targeting?.devices ?? 'all');
    return shared.length === 0 ? [] : [{ ...rest, devices, shared }];
  });
  const products = found.flatMap(({ shared }) =>
    shared.filter(hasId('product')).map((page) => page.scopeId!),
  );
  const cards =
    products.length === 0
      ? null
      : await asked(() => deps.siteTargets.products(context, [...new Set(products)], null));
  const nameOf = (page: PopupPage): string | null => {
    if (page.scopeId === null) return null;
    if (page.scope === 'category') {
      return tree?.find((row) => row.id === page.scopeId)?.name ?? null;
    }
    return page.scope === 'product' ? (cards?.get(page.scopeId)?.name ?? null) : null;
  };
  const ranked = { popupId: id, priority: self.priority, ...window };
  return ok({
    versionNo: self.versionNo,
    priority: self.priority,
    complete: all && tree !== null,
    items: found
      .map((entry) => ({ ...entry, served: { ...entry.popup, popupId: entry.popup.id } }))
      .sort((a, b) => servedOrder(a.served, b.served))
      .map(({ popup, served, devices, shared, startsAt, endsAt }) => ({
        id: popup.id,
        internalName: popup.internalName,
        status: popupStatusOf(popup, now),
        format: popup.format,
        priority: popup.priority,
        devices,
        pages: shared.map((page) => ({ ...page, name: nameOf(page) })),
        startsAt,
        endsAt,
        ...prioritiesBeside(ranked, served),
      })),
  });
}
