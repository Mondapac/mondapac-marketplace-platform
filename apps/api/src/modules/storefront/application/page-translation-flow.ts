import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  landingTextPrefix,
  pageTextPrefix,
  pageTextsOf,
  translatedLayout,
  translatedSlots,
} from '../domain/page-texts';
import { readContent, servedLayout, type ServedSection } from '../domain/layout';
import { servedSlots, type ServedSlot } from '../domain/placements';
import {
  INFO_TEMPLATE_KEY,
  isLegalPage,
  MEMBERSHIP_TEMPLATE_KEY,
  templateOf,
} from '../domain/templates';
import type { StorefrontDependencies } from './storefront-dependencies';

// The translation of the information pages (footer pages phase 0, PR 3), the home page, the
// landing pages and every section title (page editor PR 5.1). The words an admin publishes on such
// a page become translatable texts of the languages module; a buyer who reads the site in a
// Published language reads each text in it once a translator's text is Reviewed, and the English
// meanwhile. A legal page is never translated: the buyer reads its English in every language (ADR-0068
// decision 7). Other pages (offers, category, cart, ...) are not translated here.

/** The system page whose words are translated besides the information pages. */
const HOME_KEY = 'home';

/**
 * The key prefix of a page's translatable texts, or null for a page that has none: an information
 * page that is no legal page, a plan page (`page.<key>.`), the home page (`page.home.`) or a landing page
 * (`page.l-<id>.`). Also what the buyer read answers as `textPrefix`.
 */
export function translationPrefixOf(page: {
  readonly id: string;
  readonly kind: 'system' | 'dynamic';
  readonly systemKey: string | null;
  readonly templateKey: string;
}): string | null {
  // English in every language (ADR-0068 decision 7).
  if (isLegalPage(page)) return null;
  if (page.kind === 'dynamic') return landingTextPrefix(page.id);
  if (page.systemKey === null) return null;
  if (page.templateKey === INFO_TEMPLATE_KEY || page.templateKey === MEMBERSHIP_TEMPLATE_KEY) {
    return pageTextPrefix(page.systemKey);
  }
  return page.systemKey === HOME_KEY ? pageTextPrefix(HOME_KEY) : null;
}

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
 * The handler `storefront.sync-info-page-texts` (any page with translatable texts, see
 * {@link translationPrefixOf}): reads the page's current published version (not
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
      if (page === null || page.archivedAt !== null) return ok(null);
      const prefix = translationPrefixOf(page);
      if (prefix === null) return ok(null);
      const published = await deps.pages.findPublished(context.market, page.id);
      if (published === null) return ok(null);
      const template = templateOf(page.templateKey);
      const content = readContent(template, published, isLegalPage(page));
      const slots = servedSlots(template, content.placements, content.shown);
      const layout =
        content.layout === null ? null : servedLayout(content.layout, content.placements);
      return ok({ prefix, texts: pageTextsOf(prefix, slots, layout) });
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
export const LANGUAGE = /^[a-z]{2,3}$/u;

/**
 * The served slots and section titles of a published page in the buyer's language: the Reviewed
 * translations in place of the English, text by text. A page with no translatable texts, no
 * language, the default language or a fault answers them unchanged (the English, the safe value).
 */
export async function slotsInLanguage(
  deps: StorefrontDependencies,
  context: CallContext,
  page: {
    readonly textPrefix: string | null;
    readonly versionNo: number | null;
    readonly slots: readonly ServedSlot[];
    readonly layout: Readonly<Record<string, readonly ServedSection[]>> | null;
  },
  language: unknown,
): Promise<{
  readonly slots: readonly ServedSlot[];
  readonly layout: Readonly<Record<string, readonly ServedSection[]>> | null;
  readonly language: string | null;
}> {
  const unchanged = { slots: page.slots, layout: page.layout, language: null };
  if (typeof language !== 'string' || !LANGUAGE.test(language)) return unchanged;
  if (page.textPrefix === null || page.versionNo === null) return unchanged;
  const prefix = page.textPrefix;
  const texts = await deps.pageTranslations.texts(context, language, prefix);
  if (texts === null || Object.keys(texts).length === 0) return unchanged;
  return {
    slots: translatedSlots(prefix, page.slots, texts),
    layout: page.layout === null ? null : translatedLayout(prefix, page.layout, texts),
    language,
  };
}
