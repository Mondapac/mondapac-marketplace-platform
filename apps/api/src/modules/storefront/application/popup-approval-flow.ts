import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  StorefrontPopupPaused,
  StorefrontPopupPublished,
  StorefrontPopupResumed,
  StorefrontPopupSubmitted,
} from '../domain/audit';
import type { Problems } from '../domain/fields';
import {
  hasNoEnd,
  MAX_VERSIONS_PER_POPUP,
  partsFit,
  readContent,
  readTargeting,
  readTiming,
  unservedParts,
  windowProblems,
  offerEndAt,
  type PopupContent,
  type PopupWindow,
} from '../domain/popups';
import { offerStateAt } from '../domain/slider-offers';
import { slideOfferKey } from '../domain/sliders';
import { signUpFormsOn, withSignUpForms, type SignUpFormsAsked } from './guest-sign-up-forms';
import { adminOf } from './page-flow';
import { popupOfferAnswers } from './popup-offer-flow';
import { signUpOfferRefusal } from './popup-sign-up-offer';
import {
  detailOf,
  invalidField,
  lockForChange,
  popupIdOf,
  wroteOrSent,
  type PopupDetailView,
  type PopupFailure,
} from './popup-flow';
import { notePopupTexts } from './popup-translation-flow';
import type { PopupRecord, PopupStamp } from './ports/popup.repository';
import { targetKey, type SlideTarget } from './ports/slide-targets';
import type { StorefrontDependencies } from './storefront-dependencies';

// The approval side of the popups: an editor sends a draft for approval; a platform admin with
// storefront.popup.approve who is neither the person who saved the draft nor the one who sent it
// approves it, which makes it the live version (never one aimed where the buyer site shows
// nothing yet: `unservedParts`); an editor with storefront.popup.pause stops a popup at once
// with no approval; resuming needs the approve key again. Every change locks the popup first, and
// is audited.

const isEnded = (window: PopupWindow, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(now, window.endsAt) >= 0;

const reload = async (
  deps: StorefrontDependencies & SignUpFormsAsked,
  context: CallContext,
  popup: PopupRecord,
) => detailOf(deps, context, (await deps.popups.findPopup(context.market, popup.id))!);

/** The page scopes of a draft that name an entity, each with the field it is in. */
function targetsOf(
  targeting: NonNullable<ReturnType<typeof readTargeting>>,
): { path: string; scope: string; id: string }[] {
  const wanted: { path: string; scope: string; id: string }[] = [];
  for (const [index, page] of targeting.pages.entries()) {
    if (page.scopeId !== null) {
      wanted.push({
        path: `targeting.pages[${index}].scopeId`,
        scope: page.scope,
        id: page.scopeId,
      });
    }
  }
  return wanted;
}

const facadeTargets = (wanted: readonly { scope: string; id: string }[]): SlideTarget[] =>
  wanted.flatMap((entry) =>
    entry.scope === 'category' || entry.scope === 'product' || entry.scope === 'seller'
      ? [{ type: entry.scope, id: entry.id }]
      : [],
  );

/**
 * What catalog and sellers say is live among the page scopes of the draft version `versionNo`,
 * asked before the approving unit opens: their facades run their own read-only units, and a unit
 * never opens inside another. Versions never change and a saved draft is always a new version, so
 * the approving unit's own check that the draft is still `versionNo` means these are its targets.
 * Null: an answer could not be had, which fails closed.
 */
async function liveTargetsOfDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  popupInput: unknown,
  versionNo: number,
): Promise<ReadonlySet<string> | null> {
  const id = popupIdOf(popupInput);
  if (id === null) return new Set();
  const read = await deps.unitOfWork.run<SlideTarget[], never>(
    context.market,
    async () => {
      const popup = await deps.popups.findPopup(context.market, id);
      const draft =
        popup === null || popup.draftVersionId === null
          ? null
          : await deps.popups.findVersion(context.market, popup.id, popup.draftVersionId);
      if (popup === null || draft === null || draft.versionNo !== versionNo) return ok([]);
      const targeting = readTargeting(draft.targeting);
      return ok(targeting === null ? [] : facadeTargets(targetsOf(targeting)));
    },
    { readOnly: true },
  );
  if (!read.ok) return null;
  if (read.value.length === 0) return new Set();
  return deps.targets.live(context, read.value);
}

/**
 * The offer the draft version `versionNo` advertises must be one that can be advertised and not be
 * over; asked before the approving unit opens (its owner runs its own read-only unit).
 * Of a sign-up form it must run, and be the very discount the form was saved with
 * ({@link signUpOfferRefusal}).
 * A read that fails is `unverifiable`, which fails closed. `endsAt`: the offer's end, for a draft
 * that ends with it.
 */
async function offerOfDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  popupInput: unknown,
  versionNo: number,
): Promise<{ readonly problems: Problems; readonly endsAt: Temporal.Instant | null }> {
  const refused = (code: string) => ({ problems: [{ path: 'content.offer', code }], endsAt: null });
  const none = { problems: [], endsAt: null };
  const id = popupIdOf(popupInput);
  if (id === null) return none;
  const read = await deps.unitOfWork.run<PopupContent | null | undefined, never>(
    context.market,
    async () => {
      const popup = await deps.popups.findPopup(context.market, id);
      const draft =
        popup === null || popup.draftVersionId === null
          ? null
          : await deps.popups.findVersion(context.market, popup.id, popup.draftVersionId);
      if (popup === null || draft === null || draft.versionNo !== versionNo) {
        // The unit says so; should the draft be this one by then, nobody read its offer.
        return ok(undefined);
      }
      return ok(readContent(draft.content));
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === undefined) return refused('unverifiable');
  const ref = read.value?.offer ?? null;
  if (read.value === null || ref === null) return none;
  const answers = await popupOfferAnswers(deps, context, [ref]);
  const answer = answers.get(slideOfferKey(ref));
  if (read.value.layout === 'sign-up') {
    const why = signUpOfferRefusal(read.value.offerFacts, answer, deps.clock.now());
    return why === null ? none : refused(why);
  }
  if (answer?.status === 'missing') return refused('not-found');
  // Over for good (its end, its budget, a rejection) cannot be advertised; one that is held or has
  // not started yet can: the popup waits for it.
  const state = offerStateAt(answer, deps.clock.now());
  if (state === 'unknown') return refused('unverifiable');
  if (state === 'ended') return refused('ended');
  const endsAt = answer?.status === 'found' ? answer.offer.endsAt : null;
  if (ref.kind !== 'product-special') return { problems: [], endsAt };
  // A product with no special now and one that buyers do not see both read as `waiting`: only
  // catalog tells them apart, as for a page the popup is aimed at.
  const product: SlideTarget = { type: 'product', id: ref.productId };
  const live = await deps.targets.live(context, [product]);
  if (live === null) return refused('unverifiable');
  return live.has(targetKey(product)) ? { problems: [], endsAt } : refused('not-found');
}

/** The page scopes of the draft that do not point at something live in this Market (fail closed). */
async function unresolvedTargets(
  deps: StorefrontDependencies,
  context: CallContext,
  targeting: NonNullable<ReturnType<typeof readTargeting>>,
  live: ReadonlySet<string> | null,
): Promise<Problems> {
  const failed: Problems = [];
  for (const entry of targetsOf(targeting)) {
    if (entry.scope === 'landing') {
      const page = await deps.pages.findPage(context.market, entry.id as Id<'StorefrontPage'>);
      if (page === null || page.archivedAt !== null) {
        failed.push({ path: entry.path, code: 'not-found' });
      }
    } else if (
      entry.scope === 'category' ||
      entry.scope === 'product' ||
      entry.scope === 'seller'
    ) {
      const key = targetKey({ type: entry.scope, id: entry.id });
      if (live === null) failed.push({ path: entry.path, code: 'unverifiable' });
      else if (!live.has(key)) failed.push({ path: entry.path, code: 'not-found' });
    }
  }
  return failed;
}

/**
 * The codes of the Market's delivery areas that are not archived, read before the approving unit
 * opens, so a failed read refuses the areas and not the whole unit. Null: not readable.
 */
async function areaCodes(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<ReadonlySet<string> | null> {
  try {
    const directory = await deps.areas.directoryOf(context.market);
    return new Set(directory.areasOf(context.market.marketId).map((area) => area.code));
  } catch {
    return null;
  }
}

/**
 * The areas of the draft this Market does not have (fail closed). One that is not open for delivery
 * now passes: a popup may be approved ahead of the day the area opens.
 */
const unresolvedAreas = (areas: readonly string[], known: ReadonlySet<string> | null): Problems =>
  areas.flatMap((area, index) =>
    known?.has(area) === true
      ? []
      : [
          {
            path: `targeting.areas[${index}]`,
            code: known === null ? 'unverifiable' : 'not-found',
          },
        ],
  );

/** An editor sends the draft for approval; buyers still see the live version, if any. */
export async function submitPopup(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const deps = await withSignUpForms(ports, context);
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.popup);
    if (!locked.ok) return err(locked.error);
    const popup = locked.popup;
    if (popup.draftVersionId === null) return err({ code: 'storefront.popup-no-draft' } as const);
    const draft = await deps.popups.findVersion(context.market, popup.id, popup.draftVersionId);
    if (draft === null) return err({ code: 'storefront.popup-no-draft' } as const);
    // A draft that ends with its offer: the offer may have been extended since it was saved, and the
    // approval reads its end again.
    if (!draft.endsWithOffer && isEnded(draft, stamp.at)) {
      return err({ code: 'storefront.popup-ended' } as const);
    }
    await deps.popups.updatePopup(
      context.market,
      popup.id,
      { submittedVersionId: draft.id, submittedBy: stamp.by },
      stamp,
    );
    await deps.audit.record(
      context,
      StorefrontPopupSubmitted.entry(popup.id, { after: { versionNo: draft.versionNo } }),
    );
    return ok(await reload(deps, context, popup));
  });
}

/**
 * A platform admin approves the submitted draft the admin reviewed (`versionNo`): it becomes the
 * live version (with the approver and time on it) and the popup takes its window and priority. A
 * draft that ends with its offer gets its end here ({@link offerEndAt}), and it stays that way: an
 * offer that ends sooner hides the popup, one extended later needs a new approval.
 * Never by the admin who saved the draft or sent it for approval (two people).
 */
export async function approvePopup(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown; readonly body: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const deps = await withSignUpForms(ports, context);
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const reviewed = (input?.body as { versionNo?: unknown } | null)?.versionNo;
  if (typeof reviewed !== 'number' || !Number.isInteger(reviewed) || reviewed < 1) {
    return err(invalidField('versionNo', reviewed === undefined ? 'required' : 'format'));
  }
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  const live = await liveTargetsOfDraft(deps, context, input.popup, reviewed);
  const offer = await offerOfDraft(deps, context, input.popup, reviewed);
  const areas = await areaCodes(deps, context);
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input.popup);
    if (!locked.ok) return err(locked.error);
    const popup = locked.popup;
    const draft =
      popup.draftVersionId === null
        ? null
        : await deps.popups.findVersion(context.market, popup.id, popup.draftVersionId);
    if (draft === null) return err({ code: 'storefront.popup-no-draft' } as const);
    if (draft.versionNo !== reviewed) {
      return err({ code: 'storefront.popup-draft-changed' } as const);
    }
    if (popup.submittedVersionId !== draft.id) {
      return err({ code: 'storefront.popup-not-submitted' } as const);
    }
    // Two people: the approver wrote none of the versions since the last approval, and did not
    // send it for approval (an earlier edit by the approver is not hidden by a later one).
    const liveNo =
      popup.liveVersionId === null
        ? 0
        : ((await deps.popups.findVersion(context.market, popup.id, popup.liveVersionId))
            ?.versionNo ?? 0);
    const versions = await deps.popups.versions(context.market, popup.id, MAX_VERSIONS_PER_POPUP);
    if (wroteOrSent(popup, versions, liveNo, admin.accountId)) {
      return err({ code: 'storefront.popup-own-draft' } as const);
    }
    // The end is unknown while the offer has a problem, so that is said first.
    if (draft.endsWithOffer && offer.problems.length > 0) {
      return err({ code: 'storefront.popup-target-invalid', fields: offer.problems } as const);
    }
    const window: PopupWindow = {
      startsAt: draft.startsAt,
      endsAt: draft.endsWithOffer ? offerEndAt(draft.startsAt, offer.endsAt) : draft.endsAt,
    };
    const problems = windowProblems(window);
    const content = readContent(draft.content);
    const targeting = readTargeting(draft.targeting);
    if (content === null) problems.push({ path: 'content', code: 'invalid' });
    if (targeting === null) problems.push({ path: 'targeting', code: 'invalid' });
    const timing = readTiming(draft.timing);
    if (timing === null) problems.push({ path: 'timing', code: 'invalid' });
    if (content !== null && targeting !== null && timing !== null) {
      if (!partsFit(content, targeting, timing)) {
        problems.push({ path: 'content.layout', code: 'invalid' });
      }
    }
    if (problems.length > 0 || targeting === null) {
      return err({ code: 'validation.failed', fields: problems } as const);
    }
    if (isEnded(window, stamp.at)) return err({ code: 'storefront.popup-ended' } as const);
    // A target or a layout the buyer site cannot show: it would be live, and not seen there (Y5).
    const unserved = unservedParts(content, targeting, signUpFormsOn(deps));
    if (unserved.length > 0) {
      return err({ code: 'storefront.popup-target-not-served', fields: unserved } as const);
    }
    const unresolved = [
      ...(await unresolvedTargets(deps, context, targeting, live)),
      ...unresolvedAreas(targeting.areas, areas),
      ...offer.problems,
    ];
    if (unresolved.length > 0) {
      return err({ code: 'storefront.popup-target-invalid', fields: unresolved } as const);
    }
    await deps.popups.markApproved(context.market, draft.id, stamp);
    await deps.popups.updatePopup(
      context.market,
      popup.id,
      {
        // A popup paused before stays paused: resuming serves the new version.
        state: popup.state === 'paused' ? 'paused' : 'approved',
        liveVersionId: draft.id,
        draftVersionId: null,
        submittedVersionId: null,
        submittedBy: null,
        internalName: draft.internalName,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        priority: draft.priority,
      },
      stamp,
    );
    const { versionNo } = draft;
    await notePopupTexts(deps, context, popup.id, { kind: 'approved', versionNo }, stamp.at);
    await deps.audit.record(
      context,
      StorefrontPopupPublished.entry(popup.id, {
        after: {
          versionNo: draft.versionNo,
          pageCount: targeting.pages.length,
          endsAt: hasNoEnd(window.endsAt) ? null : window.endsAt,
          endsWithOffer: draft.endsWithOffer,
        },
      }),
    );
    return ok(await reload(deps, context, popup));
  });
}

/** An editor with the pause key stops an approved popup at once. */
export async function pausePopup(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const deps = await withSignUpForms(ports, context);
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.popup);
    if (!locked.ok) return err(locked.error);
    const popup = locked.popup;
    if (popup.state !== 'approved' || popup.liveVersionId === null || isEnded(popup, stamp.at)) {
      return err({ code: 'storefront.popup-not-live' } as const);
    }
    const live = await deps.popups.findVersion(context.market, popup.id, popup.liveVersionId);
    await deps.popups.updatePopup(context.market, popup.id, { state: 'paused' }, stamp);
    await deps.audit.record(
      context,
      StorefrontPopupPaused.entry(popup.id, { after: { versionNo: live?.versionNo ?? 0 } }),
    );
    return ok(await reload(deps, context, popup));
  });
}

/**
 * A platform admin resumes a paused popup: its live version is served again. Refused while that
 * version is aimed at a target the buyer site cannot show, or is a sign-up form and the Market has
 * them turned off.
 */
export async function resumePopup(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const deps = await withSignUpForms(ports, context);
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.popup);
    if (!locked.ok) return err(locked.error);
    const popup = locked.popup;
    if (popup.state !== 'paused' || popup.liveVersionId === null) {
      return err({ code: 'storefront.popup-not-paused' } as const);
    }
    if (isEnded(popup, stamp.at)) return err({ code: 'storefront.popup-ended' } as const);
    const live = await deps.popups.findVersion(context.market, popup.id, popup.liveVersionId);
    if (live === null) return err({ code: 'storefront.popup-not-paused' } as const);
    // A version approved before the lock (popup upgrade 1.4) may aim where the site shows nothing.
    const content = readContent(live.content);
    const targeting = readTargeting(live.targeting);
    const timing = readTiming(live.timing);
    // Damaged, or written by a newer release: it would be live and never served.
    if (content === null || targeting === null || timing === null) {
      return err({ code: 'storefront.popup-version-unreadable' } as const);
    }
    if (!partsFit(content, targeting, timing)) {
      return err({ code: 'storefront.popup-version-unreadable' } as const);
    }
    const unserved = unservedParts(content, targeting, signUpFormsOn(deps));
    if (unserved.length > 0) {
      return err({ code: 'storefront.popup-target-not-served', fields: unserved } as const);
    }
    await deps.popups.updatePopup(context.market, popup.id, { state: 'approved' }, stamp);
    await deps.audit.record(
      context,
      StorefrontPopupResumed.entry(popup.id, { after: { versionNo: live.versionNo } }),
    );
    return ok(await reload(deps, context, popup));
  });
}
