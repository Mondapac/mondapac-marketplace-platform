import type { CallContext } from '@mondapac/shared-kernel';

/** What a page sync answered: done, or the code it was refused with. */
export type PageTranslationSync =
  { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * The translations of the information pages' texts (footer pages phase 0, PR 3), kept by the
 * languages module and asked only through its facade with the caller's `CallContext`.
 */
export interface PageTranslations {
  /** Makes the page's translatable texts (keys under `prefix`) exactly `texts`. Rule `system`. */
  sync(
    context: CallContext,
    prefix: string,
    texts: readonly { readonly key: string; readonly english: string }[],
  ): Promise<PageTranslationSync>;
  /**
   * The Reviewed translations of the page's texts in a Published language, by key, or null (the
   * default language, a language that is not Published, or a fault): the buyer reads the English.
   */
  texts(
    context: CallContext,
    language: string,
    prefix: string,
  ): Promise<Readonly<Record<string, string>> | null>;
  /**
   * {@link texts} under up to 8 prefixes in one read (the showcases of a page, `showcase.<id>.`),
   * by key, or null as there.
   */
  textsOf(
    context: CallContext,
    language: string,
    prefixes: readonly string[],
  ): Promise<Readonly<Record<string, string>> | null>;
  /**
   * Which of these text keys have a Reviewed translation, for every Published language but the
   * default one (none: an empty list; no key asked: the languages alone), or null for a fault.
   */
  reviewedKeys(
    context: CallContext,
    keys: readonly string[],
  ): Promise<Readonly<Record<string, readonly string[]>> | null>;
}

export const PAGE_TRANSLATIONS = Symbol('STOREFRONT_PAGE_TRANSLATIONS');
