import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  StorefrontPopupArchived,
  StorefrontPopupCreated,
  StorefrontPopupDraftChanged,
} from '../domain/audit';
import type { Problems } from '../domain/fields';
import {
  MAX_VERSIONS_PER_POPUP,
  parseDraft,
  parseNewPopup,
  picturesOf,
  popupStatusOf,
  isStoredSignUp,
  readContent,
  readTargeting,
  readTiming,
  storedContent,
  storedTargeting,
  storedTiming,
  SIGN_UP_OFF,
  artDescriptions,
  type PopupContent,
  type PopupDraftInput,
  type PopupStatus,
  type PopupTargeting,
  type PopupTiming,
  unservedParts,
} from '../domain/popups';
import { signUpFormsOn, withSignUpForms, type SignUpFormsAsked } from './guest-sign-up-forms';
import { adminOf } from './page-flow';
import { libraryImageOf } from './slide-images/slide-image';
import { libraryIdsOf } from './public-popup-flow';
import { hasShape } from './ports/slide-image.store';
import type {
  PopupRecord,
  PopupStamp,
  PopupVersionRecord,
  PopupVersionSummary,
} from './ports/popup.repository';
import { blockedPaths } from './blocked-fields';
import type { PopupOfferView } from './popup-offer-facts';
import { offerToSave, withOfferFacts } from './popup-sign-up-offer';
import { notePopupTexts } from './popup-translation-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The admin side of the promotion popups: popups of one Market, each with insert-only versions. An
// editor creates a popup (a draft) and changes the draft (every save is a new version); sending it
// for approval, approving, pausing and resuming are in popup-approval-flow. Every method works in
// one unit of work in the request's Market, so a popup of another Market is never found; every
// change locks the popup row first, and is audited.

export type PopupFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.popup-not-found' }
  | { readonly code: 'storefront.popup-archived' }
  | { readonly code: 'storefront.popup-version-limit' }
  /** Restore of a version number this popup does not have. */
  | { readonly code: 'storefront.popup-version-not-found' }
  /** Copy or restore of a version that no longer passes the checks, or whose picture is gone. */
  | { readonly code: 'storefront.popup-version-unreadable' }
  /** Submit or approve with no draft: there is nothing new to send. */
  | { readonly code: 'storefront.popup-no-draft' }
  /** Approve of a draft that is not the version the admin reviewed. */
  | { readonly code: 'storefront.popup-draft-changed' }
  /** Approve of a draft that was not sent for approval. */
  | { readonly code: 'storefront.popup-not-submitted' }
  /** Approve by the admin who saved or sent the draft: a second person must approve. */
  | { readonly code: 'storefront.popup-own-draft' }
  /** Approve, submit or resume of a popup whose window has ended. */
  | { readonly code: 'storefront.popup-ended' }
  /** Pause of a popup that is not approved, or has ended. */
  | { readonly code: 'storefront.popup-not-live' }
  | { readonly code: 'storefront.popup-not-paused' }
  /** Approve of a draft whose page scope is not live in this Market, or whose area it does not have. */
  | { readonly code: 'storefront.popup-target-invalid'; readonly fields: Problems }
  /**
   * Approve or resume of a version with a layout the buyer site does not have yet, aimed at a page
   * kind it does not show yet, or at an area saved before areas were named by code (popup upgrade
   * Y5): it would be live and not seen there (partly or at all). One field per refused part. A
   * sign-up form in a Market that has them turned off: `content.layout`, `switched-off`.
   */
  | { readonly code: 'storefront.popup-target-not-served'; readonly fields: Problems };

/**
 * Why a popup needs a person, beside its status. Every reason speaks of the live version of a popup
 * that is neither archived nor over, and a source that does not answer never adds one.
 *
 * - `target-not-served`: approved before the lock of popup upgrade PR 1.4, it is aimed (in part or
 *   in whole) at a target the buyer site cannot show (`unservedTargets`): since popup upgrade PR
 *   4.2 only a delivery area saved as a UUID, before areas were named by their code.
 * - `sign-up-off`: it is a sign-up form and the Market has them turned off, so nobody sees it.
 * - `offer-missing`: the offer it advertises cannot be advertised any more, so it is hidden.
 * - `offer-ended`: its offer is over, so it is hidden.
 * - `offer-not-running`: it is live, but its offer is on hold, has not started or (a product) has no
 *   special now, so it is hidden until the offer runs.
 * - `sign-up-without-offer`: a sign-up form whose discount does not run now, or is not the one it was
 *   approved with: buyers get the form as text, without the discount and its pictures (guest sign-up
 *   PR 3.1). The form is still shown.
 * - `offer-extended`: it ends with its offer and the offer now ends later, so the popup stops before
 *   it does (popup upgrade PR 3.4). The popup is still shown.
 * - `no-translation`: a word of it has no Reviewed translation in a Published language, so buyers of
 *   that language read it in English (popup upgrade PR 4.3). The popup is still shown.
 *
 * The `offer-*` reasons are added by `popup-offer-flow`, which asks the offer's owner outside the
 * unit, and `no-translation` by `popup-translation-flow`. The next ones are told by the list only (`popup-list-rows`), not by a popup's own page:
 *
 * - `target-gone`: a category, product, seller store or landing page it is aimed at is not on the
 *   buyer site any more (a store: not open to buyers now).
 * - `not-seen`: live for at least 7 days and not shown once in the last 7, with no reason above.
 * - `ends-soon`: live with less than 3 days left.
 */
export const POPUP_ATTENTION = [
  'target-not-served',
  'sign-up-off',
  'target-gone',
  'offer-missing',
  'offer-ended',
  'offer-not-running',
  'sign-up-without-offer',
  'not-seen',
  'offer-extended',
  'ends-soon',
  'no-translation',
] as const;
export type PopupAttention = (typeof POPUP_ATTENTION)[number];

export const MAX_POPUPS_LISTED = 500;
export const MAX_POPUP_VERSIONS_SHOWN = 50;

export interface PopupVersionView {
  readonly id: Id<'StorefrontPopupVersion'>;
  readonly versionNo: number;
  readonly internalName: string;
  readonly format: PopupRecord['format'];
  readonly content: PopupContent | null;
  readonly targeting: PopupTargeting | null;
  readonly timing: PopupTiming | null;
  readonly priority: number;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  /** Approval sets the end from the offer; `endsAt` of a draft is what the editor expected. */
  readonly endsWithOffer: boolean;
  readonly createdAt: Temporal.Instant;
  readonly approvedAt: Temporal.Instant | null;
}

export interface PopupSummaryView {
  readonly id: Id<'StorefrontPopup'>;
  readonly format: PopupRecord['format'];
  readonly internalName: string;
  readonly status: PopupStatus;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  readonly priority: number;
  readonly hasDraft: boolean;
  readonly updatedAt: Temporal.Instant;
  /** Why the popup needs a person (empty: nothing); only for a popup not ended or archived. */
  readonly attention: readonly PopupAttention[];
}

export interface PopupDetailView extends PopupSummaryView {
  readonly draft: PopupVersionView | null;
  readonly live: PopupVersionView | null;
  /**
   * The fields of the draft with a blocked word (unified blocked words, phase 5): a warning, the
   * draft is saved all the same (owner decision Q2). Field paths only, never a text or a word.
   */
  readonly blockedFields: readonly string[];
  /** Whether this Market may show sign-up forms; false: one is not approved, resumed or shown. */
  readonly signUpForms: boolean;
  /**
   * The first-order discount is not the one the draft (without one: the live version) was saved
   * with; set by `withOffers`.
   */
  readonly signUpOfferChanged: boolean;
  /** The draft was sent for approval. */
  readonly pending: boolean;
  /** The offers of the draft and of the live version as they stand now, by offer key. */
  readonly offers: Readonly<Record<string, PopupOfferView>>;
  /** Who sent the draft for approval; null when it is not waiting. Named by `withStaff`. */
  readonly submittedBy: PopupActorView | null;
  /**
   * The caller wrote a version since the last approval or sent the draft, so a second person must
   * approve it (the rule of `approvePopup`); false when nothing waits for approval.
   */
  readonly ownDraft: boolean;
  /** Newest first, at most {@link MAX_POPUP_VERSIONS_SHOWN}. */
  readonly versions: readonly {
    readonly id: Id<'StorefrontPopupVersion'>;
    readonly versionNo: number;
    readonly endsAt: Temporal.Instant;
    readonly createdAt: Temporal.Instant;
    readonly createdBy: PopupActorView;
    readonly approvedAt: Temporal.Instant | null;
  }[];
}

/** An admin behind a version. The account id never leaves the server. */
export interface PopupActorView {
  readonly accountId: Id<'Account'>;
  /** Null until named, and for an account that cannot be named. */
  readonly displayName: string | null;
}

/**
 * The two-person rule: whether this admin wrote any version since the last approval, or sent the
 * draft for approval (an earlier edit is not hidden by a later one of somebody else).
 */
export const wroteOrSent = (
  popup: Pick<PopupRecord, 'submittedBy'>,
  versions: readonly Pick<PopupVersionSummary, 'versionNo' | 'createdBy'>[],
  liveVersionNo: number,
  account: Id<'Account'>,
): boolean =>
  popup.submittedBy === account ||
  versions.some((v) => v.versionNo > liveVersionNo && v.createdBy === account);

export function popupIdOf(value: unknown): Id<'StorefrontPopup'> | null {
  if (typeof value !== 'string') return null;
  const parsed = parseId<'StorefrontPopup'>(value);
  return parsed.ok ? parsed.value : null;
}

export const invalidField = (path: string, code = 'format'): PopupFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

export function versionView(version: PopupVersionRecord): PopupVersionView {
  return {
    id: version.id,
    versionNo: version.versionNo,
    internalName: version.internalName,
    format: version.format,
    content: readContent(version.content),
    targeting: readTargeting(version.targeting),
    timing: readTiming(version.timing),
    priority: version.priority,
    startsAt: version.startsAt,
    endsAt: version.endsAt,
    endsWithOffer: version.endsWithOffer,
    createdAt: version.createdAt,
    approvedAt: version.approvedAt,
  };
}

/** The reasons a popup with this live version needs a person (see {@link PopupAttention}). */
export function attentionOf(
  popup: PopupRecord,
  live: PopupVersionRecord | null,
  now: Temporal.Instant,
  signUpForms: boolean,
): PopupAttention[] {
  const over = Temporal.Instant.compare(now, popup.endsAt) >= 0;
  if (live === null || popup.state === 'archived' || over) return [];
  const unserved = unservedParts(
    readContent(live.content),
    readTargeting(live.targeting),
    signUpForms,
  );
  return [
    ...(unserved.some(({ code }) => code !== SIGN_UP_OFF) ? (['target-not-served'] as const) : []),
    ...(unserved.some(({ code }) => code === SIGN_UP_OFF) ? (['sign-up-off'] as const) : []),
  ];
}

export function summaryOf(
  popup: PopupRecord,
  now: Temporal.Instant,
  live: PopupVersionRecord | null,
  signUpForms: boolean,
): PopupSummaryView {
  return {
    id: popup.id,
    format: popup.format,
    internalName: popup.internalName,
    status: popupStatusOf(popup, now),
    startsAt: popup.startsAt,
    endsAt: popup.endsAt,
    priority: popup.priority,
    hasDraft: popup.draftVersionId !== null,
    updatedAt: popup.updatedAt,
    attention: attentionOf(popup, live, now, signUpForms),
  };
}

/**
 * The detail of a popup as it now stands, read inside the caller's unit; its offers are asked after
 * the unit closes (`withOffers`, in each use case).
 */
export async function detailOf(
  deps: StorefrontDependencies & SignUpFormsAsked,
  context: CallContext,
  popup: PopupRecord,
): Promise<PopupDetailView> {
  const market = context.market;
  const versions = await deps.popups.versions(market, popup.id, MAX_VERSIONS_PER_POPUP);
  const draftRow =
    popup.draftVersionId === null
      ? null
      : await deps.popups.findVersion(market, popup.id, popup.draftVersionId);
  const liveRow =
    popup.liveVersionId === null
      ? null
      : await deps.popups.findVersion(market, popup.id, popup.liveVersionId);
  const draft = draftRow === null ? null : versionView(draftRow);
  const pending =
    popup.draftVersionId !== null && popup.draftVersionId === popup.submittedVersionId;
  const admin = adminOf(context);
  const named = (accountId: Id<'Account'>): PopupActorView => ({ accountId, displayName: null });
  return {
    ...summaryOf(popup, deps.clock.now(), liveRow, signUpFormsOn(deps)),
    draft,
    // The live version's end is the popup's: approval may have taken it from the offer.
    live: liveRow === null ? null : { ...versionView(liveRow), endsAt: popup.endsAt },
    blockedFields:
      draft?.content == null
        ? []
        : blockedPaths(
            {
              'content.eyebrow': draft.content.eyebrow,
              'content.headline': draft.content.headline,
              'content.body': draft.content.body,
              'content.ctaLabel': draft.content.ctaLabel,
              'content.dismissLabel': draft.content.dismissLabel,
              ...Object.fromEntries(
                draft.content.benefits.map((text, index) => [`content.benefits[${index}]`, text]),
              ),
              'content.image.alt': draft.content.image?.alt,
              ...(draft.content.art === null ? {} : artDescriptions(draft.content.art)),
              'content.picture.description': draft.content.picture?.description,
            },
            deps.blockedWords.termsFor(market),
          ),
    signUpForms: signUpFormsOn(deps),
    signUpOfferChanged: false,
    pending,
    offers: {},
    submittedBy: pending && popup.submittedBy !== null ? named(popup.submittedBy) : null,
    ownDraft:
      pending &&
      admin !== null &&
      wroteOrSent(popup, versions, liveRow?.versionNo ?? 0, admin.accountId),
    versions: versions.slice(0, MAX_POPUP_VERSIONS_SHOWN).map((v) => ({
      id: v.id,
      versionNo: v.versionNo,
      endsAt: v.endsAt,
      createdAt: v.createdAt,
      createdBy: named(v.createdBy),
      approvedAt: v.approvedAt,
    })),
  };
}

/** Locks a popup for change: found in this Market, not archived. */
export async function lockForChange(
  deps: StorefrontDependencies,
  context: CallContext,
  idInput: unknown,
): Promise<
  | { readonly ok: true; readonly popup: PopupRecord }
  | { readonly ok: false; readonly error: PopupFailure }
> {
  const id = popupIdOf(idInput);
  if (id === null) return { ok: false, error: { code: 'storefront.popup-not-found' } };
  const popup = await deps.popups.lockPopup(context.market, id);
  if (popup === null) return { ok: false, error: { code: 'storefront.popup-not-found' } };
  if (popup.state === 'archived') {
    return { ok: false, error: { code: 'storefront.popup-archived' } };
  }
  return { ok: true, popup };
}

function storedDraft(input: PopupDraftInput) {
  return {
    format: input.format,
    internalName: input.internalName,
    content: storedContent(input.content),
    targeting: storedTargeting(input.targeting),
    timing: storedTiming(input.timing),
    priority: input.priority,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    endsWithOffer: input.endsWithOffer,
  };
}

/** Inserts the next version of a popup; the version is never changed again. */
async function insertDraftVersion(
  deps: StorefrontDependencies,
  context: CallContext,
  popup: PopupRecord,
  input: PopupDraftInput,
  stamp: PopupStamp,
): Promise<
  | { readonly ok: true; readonly version: PopupVersionRecord }
  | { readonly ok: false; readonly error: PopupFailure }
> {
  const last = await deps.popups.lastVersionNo(context.market, popup.id);
  if (last >= MAX_VERSIONS_PER_POPUP) {
    return { ok: false, error: { code: 'storefront.popup-version-limit' } };
  }
  const version = {
    id: deps.ids.next<'StorefrontPopupVersion'>(),
    popupId: popup.id,
    versionNo: last + 1,
    ...storedDraft(input),
    createdAt: stamp.at,
    createdBy: stamp.by,
  };
  await deps.popups.insertVersion(context.market, version);
  return { ok: true, version: { ...version, approvedBy: null, approvedAt: null } };
}

/**
 * Each library picture the content names must exist in this Market (a ready-made key is not
 * checked), and one that must have a shape must be a library picture that has it (`shape`).
 */
export async function libraryImageProblems(
  deps: StorefrontDependencies,
  context: CallContext,
  content: PopupContent,
): Promise<Problems> {
  const named = picturesOf(content).filter(
    ({ ref, shape }) => shape !== null || libraryImageOf(ref) !== null,
  );
  if (named.length === 0) return [];
  const found = await deps.slideImages.existing(context.market, libraryIdsOf(content));
  return named.flatMap(({ path, ref, shape }) => {
    const facts = found.get(ref);
    if (facts === undefined) {
      return [{ path, code: libraryImageOf(ref) === null ? 'shape' : 'not-found' }];
    }
    const fits = shape === null || hasShape(facts, shape);
    return fits ? [] : [{ path, code: 'shape' }];
  });
}

type SavedVersion =
  | { readonly ok: true; readonly version: PopupVersionRecord }
  | { readonly ok: false; readonly error: PopupFailure };

/** Inserts a popup whose first version is this draft, inside the caller's unit. */
export async function insertNewPopup(
  deps: StorefrontDependencies,
  context: CallContext,
  input: PopupDraftInput,
  stamp: PopupStamp,
): Promise<SavedVersion> {
  const popup: PopupRecord = {
    id: deps.ids.next<'StorefrontPopup'>(),
    format: input.format,
    internalName: input.internalName,
    state: 'draft',
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    priority: input.priority,
    liveVersionId: null,
    draftVersionId: null,
    submittedVersionId: null,
    submittedBy: null,
    createdAt: stamp.at,
    updatedAt: stamp.at,
  };
  await deps.popups.insertPopup(context.market, popup, stamp.by);
  const inserted = await insertDraftVersion(deps, context, popup, input, stamp);
  if (!inserted.ok) return inserted;
  await deps.popups.updatePopup(
    context.market,
    popup.id,
    { draftVersionId: inserted.version.id },
    stamp,
  );
  const { versionNo } = inserted.version;
  await notePopupTexts(deps, context, popup.id, { kind: 'draft', versionNo }, stamp.at);
  return inserted;
}

/** Saves this input as the next version of a locked popup and makes it the draft. */
export async function saveNextDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  popup: PopupRecord,
  input: PopupDraftInput,
  stamp: PopupStamp,
): Promise<SavedVersion> {
  const inserted = await insertDraftVersion(deps, context, popup, input, stamp);
  if (!inserted.ok) return inserted;
  const version = inserted.version;
  // A new draft withdraws any submission; a never-approved popup shows the draft's facts.
  await deps.popups.updatePopup(
    context.market,
    popup.id,
    {
      draftVersionId: version.id,
      submittedVersionId: null,
      submittedBy: null,
      ...(popup.liveVersionId === null
        ? {
            internalName: version.internalName,
            startsAt: version.startsAt,
            endsAt: version.endsAt,
            priority: version.priority,
          }
        : {}),
    },
    stamp,
  );
  // Translators have the live words of an approved popup: its draft waits for the approval.
  if (popup.liveVersionId === null) {
    const { versionNo } = version;
    await notePopupTexts(deps, context, popup.id, { kind: 'draft', versionNo }, stamp.at);
  }
  return inserted;
}

/** The detail of a popup read again after a change, inside the caller's unit. */
export const reloadPopup = async (
  deps: StorefrontDependencies & SignUpFormsAsked,
  context: CallContext,
  id: Id<'StorefrontPopup'>,
): Promise<PopupDetailView> =>
  detailOf(deps, context, (await deps.popups.findPopup(context.market, id))!);

/** An editor creates a popup; its first version is the draft. */
export async function createPopup(
  ports: StorefrontDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<PopupDetailView, PopupFailure>> {
  const deps = await withSignUpForms(ports, context);
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const parsed = parseNewPopup(body);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const priced = withOfferFacts(parsed.value, await offerToSave(deps, context, body));
  if (!priced.ok) return err({ code: 'validation.failed', fields: priced.problems });
  const input = priced.value;
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const missing = await libraryImageProblems(deps, context, input.content);
    if (missing.length > 0) return err({ code: 'validation.failed', fields: missing });
    const made = await insertNewPopup(deps, context, input, stamp);
    if (!made.ok) return err(made.error);
    const { popupId, versionNo } = made.version;
    await deps.audit.record(
      context,
      StorefrontPopupCreated.entry(popupId, { after: { format: input.format, versionNo } }),
    );
    return ok(await reloadPopup(deps, context, popupId));
  });
}

/** An editor replaces the draft: the whole body again, saved as a new version. */
export async function updatePopupDraft(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown; readonly body: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const deps = await withSignUpForms(ports, context);
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const stamp: PopupStamp = { at: deps.clock.now(), by: admin.accountId };
  const offer = await offerToSave(deps, context, input?.body);
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, input?.popup);
    if (!locked.ok) return err(locked.error);
    const popup = locked.popup;
    const parsed = parseDraft(input.body, popup.format);
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
    // A popup never turns into a sign-up form, or out of one: its audience, its trigger and what is
    // counted of it would change under the people who already met it.
    const current = await deps.popups.versionsByIds(
      context.market,
      [popup.draftVersionId ?? popup.liveVersionId].filter((id) => id !== null),
    );
    const signUp = parsed.value.content.layout === 'sign-up';
    if (current[0] !== undefined && isStoredSignUp(current[0].content) !== signUp) {
      return err(invalidField('content.layout', 'fixed'));
    }
    const priced = withOfferFacts(parsed.value, offer);
    if (!priced.ok) return err({ code: 'validation.failed', fields: priced.problems });
    const missing = await libraryImageProblems(deps, context, priced.value.content);
    if (missing.length > 0) return err({ code: 'validation.failed', fields: missing });
    const saved = await saveNextDraft(deps, context, popup, priced.value, stamp);
    if (!saved.ok) return err(saved.error);
    await deps.audit.record(
      context,
      StorefrontPopupDraftChanged.entry(popup.id, {
        after: { versionNo: saved.version.versionNo },
      }),
    );
    return ok(await reloadPopup(deps, context, popup.id));
  });
}

export async function viewPopup(
  ports: StorefrontDependencies,
  context: CallContext,
  input: { readonly popup: unknown },
): Promise<Result<PopupDetailView, PopupFailure>> {
  const deps = await withSignUpForms(ports, context);
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = popupIdOf(input?.popup);
  if (id === null) return err({ code: 'storefront.popup-not-found' });
  return deps.unitOfWork.run<PopupDetailView, PopupFailure>(
    context.market,
    async () => {
      const popup = await deps.popups.findPopup(context.market, id);
      if (popup === null) return err({ code: 'storefront.popup-not-found' } as const);
      return ok(await detailOf(deps, context, popup));
    },
    { readOnly: true },
  );
}

/** An editor archives a popup: it is never served again and takes no further change. */
export async function archivePopup(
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
    await deps.popups.updatePopup(
      context.market,
      locked.popup.id,
      { state: 'archived', draftVersionId: null, submittedVersionId: null, submittedBy: null },
      stamp,
    );
    const versionNo = await deps.popups.lastVersionNo(context.market, locked.popup.id);
    await notePopupTexts(deps, context, locked.popup.id, { kind: 'archived', versionNo }, stamp.at);
    await deps.audit.record(
      context,
      StorefrontPopupArchived.entry(locked.popup.id, {
        after: { wasApproved: locked.popup.liveVersionId !== null },
      }),
    );
    return ok(
      await detailOf(
        deps,
        context,
        (await deps.popups.findPopup(context.market, locked.popup.id))!,
      ),
    );
  });
}
