import type { CallContext } from '@mondapac/shared-kernel';
import type { TranslationCatalogue } from './translation-catalogue';

/**
 * What other modules may ask languages (ADR-0057 decision 1: they read it through their own ports
 * and never import its internals). Both answers start with the Market's default language. A store
 * that cannot be read answers the default language alone, never an error (the safe value,
 * decision 6). Any caller of a request may ask; the system actor (a worker sending buyer mail) may ask for the translation catalogue only, which it reads through its own use case.
 */
export interface LanguagesFacade {
  /** The languages buyers may choose in the Market: the default, then every Published one. */
  publishedLanguages(context: CallContext): Promise<readonly string[]>;
  /**
   * The languages texts may be written in (catalogue, area names): the default, then every Draft
   * and Published one (design section 8: "Draft and Published to write, Published to show").
   */
  writableLanguages(context: CallContext): Promise<readonly string[]>;
  /**
   * The Reviewed texts of a Published language and their version (buyer mail, buyer site), or null
   * for the default language, a language that is not Published, or a store that cannot be read:
   * the caller then uses the English of the code (ADR-0057 decision 6, the safe value).
   */
  translationCatalogue(
    context: CallContext,
    language: string,
  ): Promise<TranslationCatalogue | null>;
  /**
   * Makes the `page` keys under `prefix` (`page.<page>.`; a legal page has
   * none, it is English in every language) exactly `texts`: what the published page
   * shows now. Nothing is deleted; the same texts again change nothing. Rule `system`: storefront's
   * subscriber, after a page is published. Never throws for a refusal: it answers its code.
   */
  syncPageTexts(
    context: CallContext,
    prefix: string,
    texts: readonly { readonly key: string; readonly english: string }[],
  ): Promise<PageTextSync>;
  /**
   * Makes the keys of one mail follow its text in force (email texts plan PR 1.3). The translations of
   * other words become Changed, or go on with the new ones after small fixes alone. Safe to repeat and in
   * any order: an older revision changes nothing. Rule `system`: the subscriber and the hourly job of
   * `notifications`. Never throws for a refusal: it answers its code. `older-release` means that this
   * worker may not judge the text any more: a newer one has to.
   */
  syncMailText(context: CallContext, text: MailTextInForce): Promise<PageTextSync>;
  /**
   * In how many added languages of the Market the mail (`<mail id>`, or `<mail id>.<state id>`) has a
   * translation, whatever its status; null when the store cannot be read. Rule `anonymous`: a number only.
   */
  mailLanguageCount(context: CallContext, mail: string): Promise<number | null>;
  /**
   * The translation keys of mails whose translation is behind the English in some added languages of the
   * Market, with those languages, in one read; null when the store cannot be read. Rule `anonymous`: no text.
   */
  outdatedMailKeys(context: CallContext): Promise<ReadonlyMap<string, readonly string[]> | null>;
  /**
   * The Reviewed texts of one page in a Published language, by key, or null for the default
   * language, a language that is not Published or a store that cannot be read: the buyer then reads
   * the page's English (the safe value). A key with no entry shows its English. Rule `anonymous`.
   */
  pageTexts(
    context: CallContext,
    language: string,
    prefix: string,
  ): Promise<Readonly<Record<string, string>> | null>;
  /**
   * {@link pageTexts} for up to 8 prefixes in one read (a storefront page's showcases,
   * `showcase.<id>.`), by key; null as there, and for no prefix, more than 8 or one that is not a
   * page's. Rule `anonymous`.
   */
  pageTextsOf(
    context: CallContext,
    language: string,
    prefixes: readonly string[],
  ): Promise<Readonly<Record<string, string>> | null>;
  /**
   * Which of these page keys (at most 3000) have a Reviewed text, for every Published language but
   * the default one (none: an empty list), or null when the store cannot be read or a key is not a
   * page's. No key at all answers the languages alone. For an admin's "not translated" warning.
   * Rule `anonymous`.
   */
  reviewedPageKeys(
    context: CallContext,
    keys: readonly string[],
  ): Promise<Readonly<Record<string, readonly string[]>> | null>;
}

/** The text of a mail that is sent now, for its translation keys. */
export interface MailTextInForce {
  /** What its keys start with: `<mail id>`, or `<mail id>.<state id>`. */
  readonly mail: string;
  readonly revision: number;
  /** Every revision after this one is a small fix; the revision itself when its meaning changed. */
  readonly sameMeaningSince: number;
  /** False: the text of the revision does not fit the code, so the default is sent. */
  readonly inForce: boolean;
  /** Every part that an admin may write, with its words in force; empty while the default is sent. */
  readonly parts: readonly { readonly id: string; readonly english: string }[];
}

/** What a sync of a page or of a mail answered. */
export type PageTextSync = { readonly ok: true } | { readonly ok: false; readonly code: string };

export const LANGUAGES_FACADE = Symbol('LANGUAGES_FACADE');
