import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { StorefrontPopupTextsChangedEvent } from '../domain/events';
import type { PageText } from '../domain/page-texts';
import { popupTextPrefix, popupTextsOf, popupWordsIn } from '../domain/popup-texts';
import { readContent, type PopupContent } from '../domain/popups';
import type { PopupSummaryView } from './popup-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// The words of a popup in the buyer's language (popup upgrade PR 4.3), after the showcases: a popup
// never approved is translated from its draft, so translators can start before it goes live; once
// approved, from its live version only, so a draft's new words never reach translators (or change a
// Reviewed translation) before they are approved. An archived popup's texts become Obsolete. Every
// question to the languages module is asked outside a unit of ours, and an answer that cannot be
// had is "English" for a buyer and "nothing to say" for an admin.

const logger = new Logger('StorefrontPopupTexts');

/**
 * Notes, in the change's unit, that the words translators work on may have changed; storefront's
 * own subscriber then syncs them. The number of the event is unique per popup: twice the version
 * for a saved draft, one more for its approval, and the pair after the last version for an archive.
 */
export async function notePopupTexts(
  deps: Pick<StorefrontDependencies, 'outbox'>,
  context: CallContext,
  popupId: Id<'StorefrontPopup'>,
  change: { readonly kind: 'draft' | 'approved' | 'archived'; readonly versionNo: number },
  at: Temporal.Instant,
): Promise<void> {
  const { kind, versionNo } = change;
  await deps.outbox.append(context, [
    StorefrontPopupTextsChangedEvent.record({
      aggregateId: popupId,
      aggregateVersion: 2 * versionNo + (kind === 'draft' ? 0 : kind === 'approved' ? 1 : 2),
      occurredAt: at,
      payload: {},
    }),
  ]);
}

/** The English translators have of a popup now, by its rows; null for an unknown popup. */
async function currentTexts(
  deps: StorefrontDependencies,
  context: CallContext,
  popupId: Id<'StorefrontPopup'>,
): Promise<readonly PageText[] | null> {
  const read = await deps.unitOfWork.run<readonly PageText[] | null, never>(
    context.market,
    async () => {
      const popup = await deps.popups.findPopup(context.market, popupId);
      if (popup === null) return ok(null);
      const versionId = popup.liveVersionId ?? popup.draftVersionId;
      if (popup.state === 'archived' || versionId === null) return ok([]);
      const version = await deps.popups.findVersion(context.market, popup.id, versionId);
      const content = version === null ? null : readContent(version.content);
      return ok(content === null ? null : popupTextsOf(popup.id, content));
    },
    { readOnly: true },
  );
  return read.ok ? read.value : null;
}

export type PopupTextsFailure =
  | { readonly code: 'access.denied' }
  /** Languages refused the texts (a fault): the delivery is retried. */
  | { readonly code: 'storefront.popup-translation-refused' };

export type PopupTextsOutcome =
  | { readonly code: 'storefront.popup-texts-synced'; readonly texts: number }
  /** Unknown popup or one whose content cannot be read: nothing to translate. */
  | { readonly code: 'storefront.popup-texts-skipped' };

/**
 * The handler `storefront.sync-popup-texts`: reads the popup as it is now (not as the event saw it,
 * so a late or repeated delivery converges) and makes its words the texts under its prefix. Rule
 * `system`.
 */
export async function syncPopupTexts(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly popupId: unknown },
): Promise<Result<PopupTextsOutcome, PopupTextsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const parsed =
    typeof input?.popupId === 'string' ? parseId<'StorefrontPopup'>(input.popupId) : null;
  const popupId = parsed?.ok === true ? parsed.value : null;
  const texts = popupId === null ? null : await currentTexts(deps, context, popupId);
  if (popupId === null || texts === null) return ok({ code: 'storefront.popup-texts-skipped' });
  const answer = await deps.pageTranslations.sync(context, popupTextPrefix(popupId), texts);
  if (!answer.ok) {
    logger.warn({
      msg: 'storefront.popup-translation-refused',
      outcome: answer.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'storefront.popup-translation-refused' });
  }
  return ok({ code: 'storefront.popup-texts-synced', texts: texts.length });
}

// ---- the admin's warning --------------------------------------------------------------------

interface LiveWords {
  readonly id: string;
  /** The content of the live version buyers read. */
  readonly content: PopupContent;
}

/**
 * Of these popups, the ones with a word that has no Reviewed translation in a Published language:
 * its buyers read English there. Asked once for all; empty when only English is published or the
 * languages module does not answer (never a guess).
 */
export async function untranslatedPopups(
  deps: Pick<StorefrontDependencies, 'pageTranslations'>,
  context: CallContext,
  popups: readonly LiveWords[],
): Promise<ReadonlySet<string>> {
  if (popups.length === 0) return new Set();
  const keysOf = new Map(
    popups.map(({ id, content }) => [id, popupTextsOf(id, content).map(({ key }) => key)] as const),
  );
  const reviewed = await deps.pageTranslations.reviewedKeys(context, [...keysOf.values()].flat());
  const languages = Object.values(reviewed ?? {}).map((keys) => new Set(keys));
  return new Set(
    [...keysOf]
      .filter(([, keys]) => languages.some((has) => keys.some((key) => !has.has(key))))
      .map(([id]) => id),
  );
}

/** A popup row that also says its live words are not translated (`no-translation`). */
export const withTranslationAttention = <T extends PopupSummaryView>(
  row: T,
  untranslated: ReadonlySet<string>,
): T =>
  untranslated.has(row.id) ? { ...row, attention: [...row.attention, 'no-translation'] } : row;

// ---- the preview ----------------------------------------------------------------------------

/** How much of a previewed popup buyers of the language would read in it now. */
export type PreviewTranslation = 'all' | 'some' | 'none';

export interface PreviewLanguages {
  /** The Published languages but the default one; empty when they cannot be read. */
  readonly languages: readonly string[];
  /** Null: the default language, or a language buyers cannot choose. */
  readonly translation: PreviewTranslation | null;
}

/**
 * The words of the previewed content that translators have as they are drawn: a word changed since
 * has no translation yet, as buyers will read it in English once it is approved.
 */
async function unchangedKeys(
  deps: StorefrontDependencies,
  context: CallContext,
  popupId: Id<'StorefrontPopup'> | null,
  content: PopupContent,
): Promise<readonly string[]> {
  const texts = popupId === null ? null : await currentTexts(deps, context, popupId);
  if (popupId === null || texts === null) return [];
  const current = new Map(texts.map(({ key, english }) => [key, english]));
  return popupTextsOf(popupId, content)
    .filter(({ key, english }) => current.get(key) === english)
    .map(({ key }) => key);
}

/** The languages a preview may show, and how much of this content is translated into `language`. */
export async function previewLanguages(
  deps: StorefrontDependencies,
  context: CallContext,
  popupId: Id<'StorefrontPopup'> | null,
  content: PopupContent,
  language: string | null,
): Promise<PreviewLanguages> {
  const keys = language === null ? [] : await unchangedKeys(deps, context, popupId, content);
  const reviewed = await deps.pageTranslations.reviewedKeys(context, keys);
  if (reviewed === null) return { languages: [], translation: null };
  const languages = Object.keys(reviewed);
  const found = language === null ? undefined : reviewed[language];
  if (found === undefined) return { languages, translation: null };
  // The id only names keys, so any id counts the words of a popup that is not saved yet.
  const words = popupTextsOf(popupId ?? '', content).length;
  return {
    languages,
    translation: found.length === 0 ? 'none' : found.length < words ? 'some' : 'all',
  };
}

/** The previewed content as buyers of `language` would read it now. */
export async function previewContentIn(
  deps: StorefrontDependencies,
  context: CallContext,
  popupId: Id<'StorefrontPopup'> | null,
  content: PopupContent,
  language: string | null,
): Promise<PopupContent> {
  if (popupId === null || language === null) return content;
  const keys = new Set(await unchangedKeys(deps, context, popupId, content));
  if (keys.size === 0) return content;
  const texts = await deps.pageTranslations.textsOf(context, language, [popupTextPrefix(popupId)]);
  const usable = Object.entries(texts ?? {}).filter(([key]) => keys.has(key));
  return popupWordsIn(popupId, content, Object.fromEntries(usable));
}
