import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { blockCountDay, type BlockFieldProblem } from '../domain/block-count';
import {
  POPUP_COUNT_RETENTION,
  popupStatsOf,
  readPopupEvent,
  readPopupStatsQuery,
  type PopupStats,
} from '../domain/popup-count';
import type { LivePopupVersion } from './ports/live-popup';
import type { PopupCountRepository } from './ports/popup-count.repository';

// Popup counts (popup upgrade PR 2.1). The storefront reports that a popup was shown, used or
// closed; engagement adds one to that popup's count of the UTC day and the screen's width class.
// Nothing about the sender is read: not the session, a cookie, the address or the browser. An event
// is counted only when storefront says that very version of the popup is live now, so random ids
// make no rows; an event that is not counted is skipped without a sign.

export interface PopupCountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly popupCounts: PopupCountRepository;
  /** The version buyers may be shown now, from storefront's public contract. */
  readonly livePopup: LivePopupVersion;
  readonly clock: Clock;
}

export type PopupCountFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly BlockFieldProblem[];
};

export interface RecordPopupEventInput {
  /** The request body, unchecked. */
  readonly body: Readonly<Record<string, unknown>>;
  /** `Sec-GPC: 1` on the request: nothing is counted. */
  readonly globalPrivacyControl: boolean;
}

/**
 * Counts one event. The body is checked first (so a malformed body is a 400 with or without Global
 * Privacy Control); with Global Privacy Control nothing is read or counted. `recorded` is for the
 * route's own log; never part of the answer.
 */
export async function recordPopupEvent(
  deps: PopupCountDependencies,
  context: CallContext,
  input: RecordPopupEventInput,
): Promise<Result<{ readonly recorded: boolean }, PopupCountFailure>> {
  const read = readPopupEvent(input?.body ?? {});
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  if (input.globalPrivacyControl) return ok({ recorded: false });

  const { event } = read;
  const live = await deps.livePopup.of(context, event.popupId);
  if (live !== event.versionNo) return ok({ recorded: false });

  const now = deps.clock.now();
  return deps.unitOfWork.run<{ readonly recorded: boolean }, PopupCountFailure>(
    context.market,
    async () => {
      await deps.popupCounts.add(context.market, blockCountDay(now), now, event);
      return ok({ recorded: true });
    },
  );
}

/** Deletes, for one Market, the daily counts older than 13 months. Safe to run twice. */
export async function purgeExpiredPopupCounts(
  deps: Pick<PopupCountDependencies, 'unitOfWork' | 'popupCounts' | 'clock'>,
  context: CallContext,
): Promise<Result<{ readonly popupCounts: number }, never>> {
  const edge = blockCountDay(deps.clock.now()).subtract(POPUP_COUNT_RETENTION);
  return deps.unitOfWork.run(context.market, async () =>
    ok({ popupCounts: await deps.popupCounts.purgeBefore(context.market, edge) }),
  );
}

export interface PopupStatsView {
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
  /** One entry per asked popup, in the order asked; zeros when it has no count. */
  readonly popups: readonly PopupStats[];
}

/**
 * An admin reads how often up to 100 popups were shown, used and closed, per device class and UTC
 * day, in the caller's Market (rule: `storefront.popup.read`, the key that opens CMS > Popups).
 * Aggregate numbers only. A popup with no counts, or of another Market, answers zeros: the read
 * does not say whether the popup exists. The table holds one row per popup, day and device class,
 * so a read is never more than 100 x 92 x 2 = 18,400 small rows and needs no cut.
 */
export async function viewPopupStats(
  deps: Pick<PopupCountDependencies, 'unitOfWork' | 'popupCounts'>,
  context: CallContext,
  input: { readonly query: Readonly<Record<string, unknown>> },
): Promise<Result<PopupStatsView, PopupCountFailure>> {
  const read = readPopupStatsQuery(input?.query ?? {});
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  const { popupIds, from, to } = read.query;
  return deps.unitOfWork.run(
    context.market,
    async () => {
      const rows = await deps.popupCounts.byDay(context.market, popupIds, from, to);
      return ok({ from, to, popups: popupStatsOf(popupIds, rows) });
    },
    { readOnly: true },
  );
}
