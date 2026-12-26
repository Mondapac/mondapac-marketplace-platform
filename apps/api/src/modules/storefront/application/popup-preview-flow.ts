import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { StorefrontPopupPreviewStarted } from '../domain/audit';
import type { Problems } from '../domain/fields';
import {
  languageOf,
  parseNewPopup,
  readContent,
  storedContent,
  type PopupContent,
  type PopupFormat,
} from '../domain/popups';
import {
  parsePreviewPage,
  POPUP_PREVIEW_LIFETIME_SECONDS,
  POPUP_PREVIEW_SITE_PATH,
  type PopupPreviewPage,
} from '../domain/popup-preview';
import { adminOf } from './page-flow';
import { libraryImageProblems, popupIdOf } from './popup-flow';
import { isApprovedOffer, keptOffer, offerToSave, withOfferFacts } from './popup-sign-up-offer';
import type {
  PagePreviewSite,
  PagePreviewStaffCheck,
  PagePreviewTokens,
} from './ports/page-preview.repository';
import type { PopupOfferFacts } from './ports/popup-offers';
import type {
  PopupPreviewRecord,
  PopupPreviewRepository,
  PopupPreviewSource,
} from './ports/popup-preview.repository';
import {
  previewContentIn,
  previewLanguages,
  type PreviewTranslation,
} from './popup-translation-flow';
import { libraryIdsOf, publishedPopupOf, type PublishedPopup } from './public-popup-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The popup preview (popup upgrade design v3 section 5.3, build PR 2.3), after the page preview:
//   1. start (admin): a one-time token bound to the admin's account and session and the Market,
//      valid 10 minutes, for a saved version (`storefront.popup.read`) or for the form as it
//      stands (`storefront.popup.edit`, the same checks as a save; no version is made). Only the
//      token's hash is stored; an audit row (no token, no text).
//   2. redeem (the buyer site's server, anonymous): the token is spent first, whatever follows,
//      and an unsaved form's content leaves the table with it; then the admin must still hold a
//      live session and the start's permission; then the popup is answered in the public shape.
// The answer ignores the window, targeting, priority and state, and shows the offer's text even
// while buyers cannot use the offer: the preview says so beside it. In another Published language
// (PR 4.3) it shows the words buyers would read: a word with no Reviewed translation is English. No token is logged or audited.

const logger = new Logger('PopupPreviewFlow');

export interface PopupPreviewDependencies extends StorefrontDependencies {
  readonly previews: PopupPreviewRepository;
  readonly previewTokens: PagePreviewTokens;
  readonly previewSite: PagePreviewSite;
  readonly versionStaff: PagePreviewStaffCheck;
  readonly formStaff: PagePreviewStaffCheck;
}

/**
 * The offer a previewed popup names, as buyers have it now. `hidden`: the offer exists and is not
 * live, so buyers do not see the popup; `unavailable`: it could not be read.
 */
export type PopupPreviewOffer = 'none' | 'live' | 'hidden' | 'missing' | 'unavailable';

export type StartPopupPreviewFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.popup-not-found' }
  /** The version's stored content no longer passes the checks, so the site could not draw it. */
  | { readonly code: 'storefront.preview-not-available' }
  /** The Market lists no buyer-site origin. */
  | { readonly code: 'storefront.preview-unavailable' };

export interface StartedPopupPreview {
  /** The buyer-site address that carries the token; given to the admin's browser once. */
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
  readonly offer: PopupPreviewOffer;
  /** The languages the preview may be asked in, beside the default one. */
  readonly languages: readonly string[];
  /** How much of the popup buyers of the language asked for read in it; null: it is the default. */
  readonly translation: PreviewTranslation | null;
}

export interface PopupPreviewRead {
  readonly popup: PublishedPopup;
  readonly offer: PopupPreviewOffer;
}

const INVALID = Object.freeze({ code: 'storefront.preview-invalid' } as const);
type Invalid = typeof INVALID;

function log(context: CallContext, action: string, outcome: string): void {
  // Codes only: never a token.
  logger.log({
    msg: `storefront.popup-preview-${action}`,
    outcome,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** The offer of a content and its facts. Asked outside any unit of ours: units do not nest. */
async function offerOf(
  deps: PopupPreviewDependencies,
  context: CallContext,
  content: PopupContent,
): Promise<{ readonly state: PopupPreviewOffer; readonly facts: PopupOfferFacts | null }> {
  if (content.offer === null) return { state: 'none', facts: null };
  const found = await deps.offers
    .describe(context, content.offer)
    .catch(() => ({ status: 'unavailable' }) as const);
  const { offerFacts } = content;
  if (offerFacts !== null) {
    // A sign-up form is previewed as it was saved, with that discount; buyers get it only while the
    // running one is the same.
    const facts = keptOffer(offerFacts);
    if (found.status !== 'found') return { state: found.status, facts };
    return { state: isApprovedOffer(offerFacts, found.offer) ? 'live' : 'hidden', facts };
  }
  if (found.status !== 'found') return { state: found.status, facts: null };
  const { live, endsAt } = found.offer;
  const over = endsAt !== null && deps.clock.now().epochMilliseconds >= endsAt.epochMilliseconds;
  return { state: live && !over ? 'live' : 'hidden', facts: found.offer };
}

/** Writes the link and its audit row, and answers the address that carries the token. */
async function makeLink(
  deps: PopupPreviewDependencies,
  context: CallContext,
  input: {
    readonly source: PopupPreviewSource;
    readonly format: PopupFormat;
    readonly content: PopupContent;
    readonly page: PopupPreviewPage;
    readonly language: string | null;
    /** The saved popup of an unsaved form, whose translations it shows; null: a new popup. */
    readonly formPopupId?: Id<'StorefrontPopup'> | null;
    readonly origin: string;
  },
): Promise<Result<StartedPopupPreview, StartPopupPreviewFailure>> {
  const admin = adminOf(context);
  const actor = context.actor;
  if (admin === null || actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const { source, language } = input;
  const formPopupId = input.formPopupId ?? null;
  const popupId = source.kind === 'version' ? source.popupId : formPopupId;
  const [{ state }, { languages, translation }] = await Promise.all([
    offerOf(deps, context, input.content),
    previewLanguages(deps, context, popupId, input.content, language),
  ]);
  const now = deps.clock.now();
  const minted = deps.previewTokens.mint();
  const record: PopupPreviewRecord = {
    id: deps.ids.next<'StorefrontPopupPreview'>(),
    source: input.source,
    adminAccountId: admin.accountId,
    adminSessionId: actor.sessionId,
    createdAt: now,
    expiresAt: now.add({ seconds: POPUP_PREVIEW_LIFETIME_SECONDS }),
  };
  return deps.unitOfWork.run<StartedPopupPreview, StartPopupPreviewFailure>(
    context.market,
    async () => {
      await deps.previews.add(context.market, record, minted.hash);
      await deps.audit.record(
        context,
        StorefrontPopupPreviewStarted.entry(record.id, {
          after: {
            source: input.source.kind,
            format: input.format,
            lifetimeSeconds: POPUP_PREVIEW_LIFETIME_SECONDS,
          },
        }),
      );
      const url = new URL(POPUP_PREVIEW_SITE_PATH, input.origin);
      url.searchParams.set('token', minted.token);
      // The page behind the popup is no secret and grants nothing: the site reads it as a buyer.
      if (input.page.kind !== 'home') url.searchParams.set('page', input.page.kind);
      if (input.page.id !== null) url.searchParams.set('id', input.page.id);
      // Nor are these: a language to read the site in, and a popup whose published words it holds.
      if (language !== null && translation !== null) {
        url.searchParams.set('language', language);
        if (formPopupId !== null) url.searchParams.set('popup', formPopupId);
      }
      return ok({
        url: url.href,
        expiresAt: record.expiresAt,
        offer: state,
        languages,
        translation,
      });
    },
  );
}

const outcomeOf = (result: Result<unknown, { readonly code: string }>): string =>
  result.ok ? 'started' : result.error.code;

/** A link to one saved version of a popup (its draft, its live version or an earlier one). */
export async function startPopupVersionPreview(
  deps: PopupPreviewDependencies,
  context: CallContext,
  input: {
    readonly popupId?: unknown;
    readonly versionId?: unknown;
    readonly page?: unknown;
    readonly language?: unknown;
  },
): Promise<Result<StartedPopupPreview, StartPopupPreviewFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const page = parsePreviewPage(input?.page);
  if (!page.ok) return err({ code: 'validation.failed', fields: page.problems });
  const problems: Problems = [];
  const language = languageOf(problems, input?.language);
  if (problems.length > 0) return err({ code: 'validation.failed', fields: problems });
  const popupId = popupIdOf(input?.popupId);
  const parsed =
    typeof input?.versionId === 'string'
      ? parseId<'StorefrontPopupVersion'>(input.versionId)
      : null;
  if (popupId === null || parsed === null || !parsed.ok) {
    return err({
      code: 'validation.failed',
      fields: [{ path: popupId === null ? 'popupId' : 'versionId', code: 'format' }],
    });
  }
  const versionId = parsed.value;
  const origin = deps.previewSite.originOf(context.market);
  if (origin === null) return err({ code: 'storefront.preview-unavailable' });
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.popups.findVersion(context.market, popupId, versionId)),
    { readOnly: true },
  );
  const version = read.ok ? read.value : null;
  if (version === null) return err({ code: 'storefront.popup-not-found' });
  const content = readContent(version.content);
  if (content === null) return err({ code: 'storefront.preview-not-available' });
  const result = await makeLink(deps, context, {
    source: { kind: 'version', popupId, versionId },
    format: version.format,
    content,
    page: page.value,
    language,
    origin,
  });
  log(context, 'start', outcomeOf(result));
  return result;
}

/** A link to the form as it stands: the checks of a save, and nothing saved as a version. */
export async function startPopupFormPreview(
  deps: PopupPreviewDependencies,
  context: CallContext,
  input: {
    readonly draft?: unknown;
    readonly popupId?: unknown;
    readonly page?: unknown;
    readonly language?: unknown;
  },
): Promise<Result<StartedPopupPreview, StartPopupPreviewFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const page = parsePreviewPage(input?.page);
  if (!page.ok) return err({ code: 'validation.failed', fields: page.problems });
  const problems: Problems = [];
  const language = languageOf(problems, input?.language);
  if (problems.length > 0) return err({ code: 'validation.failed', fields: problems });
  const formPopupId = input?.popupId === undefined ? null : popupIdOf(input.popupId);
  if (input?.popupId !== undefined && formPopupId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'popupId', code: 'format' }] });
  }
  const parsed = parseNewPopup(input?.draft);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const priced = withOfferFacts(parsed.value, await offerToSave(deps, context, input?.draft));
  if (!priced.ok) return err({ code: 'validation.failed', fields: priced.problems });
  const { content, format } = priced.value;
  const origin = deps.previewSite.originOf(context.market);
  if (origin === null) return err({ code: 'storefront.preview-unavailable' });
  const checked = await deps.unitOfWork.run(
    context.market,
    async () => ok(await libraryImageProblems(deps, context, content)),
    { readOnly: true },
  );
  if (checked.ok && checked.value.length > 0) {
    return err({ code: 'validation.failed', fields: checked.value });
  }
  const result = await makeLink(deps, context, {
    source: { kind: 'form', format, content: storedContent(content) },
    format,
    content,
    page: page.value,
    language,
    formPopupId,
    origin,
  });
  log(context, 'start', outcomeOf(result));
  return result;
}

export async function redeemPopupPreview(
  deps: PopupPreviewDependencies,
  context: CallContext,
  input: { readonly token?: unknown; readonly language?: unknown; readonly popupId?: unknown },
): Promise<Result<PopupPreviewRead, Invalid>> {
  const refuse = (outcome: string) => {
    log(context, 'redeem', outcome);
    return err(INVALID);
  };
  const tokenHash = deps.previewTokens.hashOf(input?.token);
  if (tokenHash === null) return refuse('malformed');
  const now = deps.clock.now();
  // Spent first, in its own unit: a failure after this point never makes the link usable again.
  const spent = await deps.unitOfWork.run<PopupPreviewRecord | null, never>(
    context.market,
    async () => ok(await deps.previews.redeem(context.market, tokenHash, now)),
  );
  const link = spent.ok ? spent.value : null;
  if (link === null) return refuse('invalid');
  // Outside any unit of ours: identity reads in a read-only unit of its own.
  const staff = link.source.kind === 'version' ? deps.versionStaff : deps.formStaff;
  const holds = await staff
    .stillHolds(context, { accountId: link.adminAccountId, sessionId: link.adminSessionId })
    .catch(() => false);
  if (!holds) return refuse('holder-lost');

  const { source } = link;
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const row =
        source.kind === 'version'
          ? await deps.popups.findVersion(context.market, source.popupId, source.versionId)
          : null;
      const stored = source.kind === 'version' ? row?.content : source.content;
      const format = source.kind === 'version' ? row?.format : source.format;
      const content = stored === undefined ? null : readContent(stored);
      if (content === null || format === undefined) return ok(null);
      const library = await deps.slideImages.existing(context.market, libraryIdsOf(content));
      return ok({ content, format, library, versionNo: row?.versionNo ?? 0 });
    },
    { readOnly: true },
  );
  const value = read.ok ? read.value : null;
  if (value === null) return refuse('version-gone');
  // The link is spent, so a language or an id that is not one is the English, never a refusal.
  const popupId = source.kind === 'version' ? source.popupId : popupIdOf(input?.popupId);
  const [{ state, facts }, content] = await Promise.all([
    offerOf(deps, context, value.content),
    previewContentIn(deps, context, popupId, value.content, languageOf([], input?.language)),
  ]);
  log(context, 'redeem', 'redeemed');
  const language = await readableLanguage(deps, context, value.content, input?.language);
  return ok({
    popup: publishedPopupOf(deps, context, {
      // The link's own id: a preview is never taken for the live popup (memory, counts).
      id: link.id,
      versionNo: value.versionNo,
      format: value.format,
      content,
      // The preview shows the popup at once, whatever its own rules of timing say.
      timing: {
        trigger: 'delay',
        delaySeconds: 0,
        pageNumber: null,
        restDays: null,
        maxViews: 1,
      },
      holdoutPercent: null,
      offer: facts,
      library: value.library,
      language,
    }),
    offer: state,
  });
}

/** The language of a form's pictures: one that buyers may choose, else null (the default one). */
async function readableLanguage(
  deps: PopupPreviewDependencies,
  context: CallContext,
  content: PopupContent,
  asked: unknown,
): Promise<string | null> {
  const language = languageOf([], asked);
  if (language === null || content.art === null) return null;
  const { languages } = await previewLanguages(deps, context, null, content, null);
  return languages.includes(language) ? language : null;
}

/** Deletes the Market's expired links, spent or not (the hourly job). */
export async function purgeExpiredPopupPreviews(
  deps: Pick<PopupPreviewDependencies, 'unitOfWork' | 'previews' | 'clock'>,
  context: CallContext,
): Promise<Result<{ readonly popupPreviews: number }, never>> {
  return deps.unitOfWork.run(context.market, async () =>
    ok({ popupPreviews: await deps.previews.purgeExpired(context.market, deps.clock.now()) }),
  );
}
