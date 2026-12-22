import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { pageTextPrefix, pageTextsOf, translatedSlots } from '../domain/page-texts';
import { readContent } from '../domain/layout';
import { servedSlots, type ServedSlot } from '../domain/placements';
import { INFO_TEMPLATE_KEY, isLegalPage, SYSTEM_PAGES, templateOf } from '../domain/templates';
import type { StorefrontDependencies } from './storefront-dependencies';

// The translation of the information pages (footer pages phase 0, PR 3). The words an admin
// publishes on an information page become translatable texts of the languages module; a buyer who
// reads the site in a Published language reads each text in it once a translator's text is
// Reviewed, and the English meanwhile. A legal page's texts use the legal prefix, so a second
// person approves every one of their translations.

const logger = new Logger('StorefrontPageTranslation');

export type PageTranslationFailure =
  | { readonly code: 'access.denied' }
  /** Languages refused the texts (a fault): the delivery is retried. */
  | { readonly code: 'storefront.page-translation-refused' };

export type PageTranslationOutcome =
  | { readonly code: 'storefront.page-texts-synced'; readonly texts: number }
  /** Not an information page, not published, or gone: nothing to translate. */
  | { readonly code: 'storefront.page-texts-skipped' };

/**
 * The handler `storefront.sync-info-page-texts`: reads the page's current published version (not
 * the one the event names, so a late or repeated delivery converges on what buyers read) and makes
 * its texts the page's translatable texts. Rule `system`.
 */
export async function syncInfoPageTexts(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly pageId: unknown },
): Promise<Result<PageTranslationOutcome, PageTranslationFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const parsed = typeof input?.pageId === 'string' ? parseId<'StorefrontPage'>(input.pageId) : null;
  if (parsed === null || !parsed.ok) return ok({ code: 'storefront.page-texts-skipped' });
  const pageId = parsed.value;
  const read = await deps.unitOfWork.run<
    { prefix: string; texts: { key: string; english: string }[] } | null,
    never
  >(
    context.market,
    async () => {
      const page = await deps.pages.findPage(context.market, pageId);
      if (page === null || page.kind !== 'system' || page.templateKey !== INFO_TEMPLATE_KEY) {
        return ok(null);
      }
      const published = await deps.pages.findPublished(context.market, page.id);
      if (published === null || page.systemKey === null) return ok(null);
      const template = templateOf(page.templateKey);
      const content = readContent(template, published, isLegalPage(page));
      const slots = servedSlots(template, content.placements, content.shown);
      const prefix = pageTextPrefix(page.systemKey, isLegalPage(page));
      return ok({ prefix, texts: pageTextsOf(prefix, slots) });
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return ok({ code: 'storefront.page-texts-skipped' });
  const { prefix, texts } = read.value;
  const answer = await deps.pageTranslations.sync(context, prefix, texts);
  if (!answer.ok) {
    logger.warn({
      msg: 'storefront.page-translation-refused',
      outcome: answer.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'storefront.page-translation-refused' });
  }
  return ok({ code: 'storefront.page-texts-synced', texts: texts.length });
}

/** A language code as the buyer site sends it. */
const LANGUAGE = /^[a-z]{2,3}$/u;

/**
 * The served slots of a published information page in the buyer's language: the Reviewed
 * translations in place of the English, text by text. Any other page, no language, the default
 * language or a fault answers the slots unchanged (the English, the safe value).
 */
export async function slotsInLanguage(
  deps: StorefrontDependencies,
  context: CallContext,
  page: {
    readonly key: string | null;
    readonly templateKey: string;
    readonly versionNo: number | null;
    readonly slots: readonly ServedSlot[];
  },
  language: unknown,
): Promise<{ readonly slots: readonly ServedSlot[]; readonly language: string | null }> {
  const unchanged = { slots: page.slots, language: null };
  if (typeof language !== 'string' || !LANGUAGE.test(language)) return unchanged;
  if (page.templateKey !== INFO_TEMPLATE_KEY || page.versionNo === null || page.key === null) {
    return unchanged;
  }
  const definition = SYSTEM_PAGES.get(page.key);
  if (definition === undefined) return unchanged;
  const prefix = pageTextPrefix(page.key, definition.legal);
  const texts = await deps.pageTranslations.texts(context, language, prefix);
  if (texts === null || Object.keys(texts).length === 0) return unchanged;
  return { slots: translatedSlots(prefix, page.slots, texts), language };
}
