import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { StorefrontPopupDuplicated, StorefrontPopupRestored } from '../domain/audit';
import { copyName, copyWindow, draftOfVersion, type PopupDraftInput } from '../domain/popups';
import { adminOf } from './page-flow';
import { withSignUpForms } from './guest-sign-up-forms';
import {
  insertNewPopup,
  invalidField,
  libraryImageProblems,
  lockForChange,
  popupIdOf,
  reloadPopup,
  saveNextDraft,
  type PopupDetailView,
  type PopupFailure,
} from './popup-flow';
import type { PopupRecord, PopupStamp, PopupVersionRecord } from './ports/popup.repository';
import type { StorefrontDependencies } from './storefront-dependencies';

// Copies of a popup's versions (popup upgrade PR 3.5): a whole popup copied as a new draft, and an
// earlier version copied into the draft. Versions are insert-only, so the source never changes, and
// both only make a draft: buyers see nothing until a second person approves it.

/** The version as a draft that can be saved again; null when it no longer can. */
async function copyOf(
  deps: StorefrontDependencies,
  context: CallContext,
  version: PopupVersionRecord,
): Promise<PopupDraftInput | null> {
  const input = draftOfVersion(version);
  if (input === null) return null;
  const missing = await libraryImageProblems(deps, context, input.content);
  return missing.length > 0 ? null : input;
}

/** What a copy is made from: the draft, else the live version, else the newest one (archived). */
async function sourceOf(
  deps: StorefrontDependencies,
  context: CallContext,
  popup: PopupRecord,
): Promise<PopupVersionRecord | null> {
  const newest = async () => (await deps.popups.versions(context.market, popup.id, 1))[0]?.id;
  const id = popup.draftVersionId ?? popup.liveVersionId ?? (await newest());
  return id === undefined ? null : deps.popups.findVersion(context.market, popup.id, id);
}

/**
 * An editor copies a popup: a new popup named "<name> (copy)" whose draft holds everything of the
 * source but its window, which is seven days from the next midnight in the Market (without an end
 * when the source has none). Numbers,
 * versions and approval stay with the source, which is only read.
 */
export async function duplicatePopup(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const id = popupIdOf(input?.popup);
  if (id === null) return err({ code: 'storefront.popup-not-found' });
  const deps = await withSignUpForms(ports, context);
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  const zone = deps.zones?.zoneOf(context.market.marketId) ?? 'UTC';
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const source = await deps.popups.findPopup(context.market, id);
    if (source === null) return err({ code: 'storefront.popup-not-found' } as const);
    const version = await sourceOf(deps, context, source);
    const copy = version === null ? null : await copyOf(deps, context, version);
    if (version === null || copy === null) {
      return err({ code: 'storefront.popup-version-unreadable' } as const);
    }
    const made = await insertNewPopup(
      deps,
      context,
      { ...copy, internalName: copyName(copy.internalName), ...copyWindow(stamp.at, zone, copy) },
      stamp,
    );
    if (!made.ok) return err(made.error);
    await deps.audit.record(
      context,
      StorefrontPopupDuplicated.entry(made.version.popupId, {
        after: {
          format: copy.format,
          sourcePopupId: source.id,
          sourceVersionNo: version.versionNo,
        },
      }),
    );
    return ok(await reloadPopup(deps, context, made.version.popupId));
  });
}

/**
 * An editor copies version `versionNo` into the draft, exactly as it was saved (its dates too, even
 * when they have passed: sending it for approval then asks for new ones). Like any save it is a new
 * version and withdraws a submission; the draft it replaces stays in the versions.
 */
export async function restorePopupVersion(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown; readonly body: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const wanted = (input?.body as { versionNo?: unknown } | null)?.versionNo;
  if (typeof wanted !== 'number' || !Number.isInteger(wanted) || wanted < 1) {
    return err(invalidField('versionNo', wanted === undefined ? 'required' : 'format'));
  }
  const deps = await withSignUpForms(ports, context);
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input.popup);
    if (!locked.ok) return err(locked.error);
    const popup = locked.popup;
    // Past the last version none exists (and the column holds no larger number).
    const last = await deps.popups.lastVersionNo(context.market, popup.id);
    const version =
      wanted > last ? null : await deps.popups.findVersionNo(context.market, popup.id, wanted);
    if (version === null) return err({ code: 'storefront.popup-version-not-found' } as const);
    const copy = await copyOf(deps, context, version);
    if (copy === null) return err({ code: 'storefront.popup-version-unreadable' } as const);
    const saved = await saveNextDraft(deps, context, popup, copy, stamp);
    if (!saved.ok) return err(saved.error);
    await deps.audit.record(
      context,
      StorefrontPopupRestored.entry(popup.id, {
        after: { versionNo: saved.version.versionNo, fromVersionNo: version.versionNo },
      }),
    );
    return ok(await reloadPopup(deps, context, popup.id));
  });
}
