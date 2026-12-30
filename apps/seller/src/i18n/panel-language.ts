import 'server-only';
import { previewCookieName, previewCookieValue } from '@mondapac/panel-server/language-preview';
import {
  PANEL_ENGLISH,
  PanelLanguageSource,
  panelLanguageCode,
  panelLocaleOf,
  type LanguageRead,
  type PanelMessages,
} from '@mondapac/panel-server/languages';
import { LANGUAGE_COOKIE, platformLanguage } from '@mondapac/ui/languages';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import english from '../../messages/en.json';
import { panelHostFor } from '../server/bff.ts';
import { panelConfig } from '../server/config.ts';
import { serverCall } from '../server/server-fetch.ts';
import { readSession } from '../server/session.ts';

// Which language this request is shown in (translation plan 1.3; docs/design/panel-languages.md):
//   1. a staff preview of this browser, while the API confirms it;
//   2. signed in: the user's own language; without one, the language this browser last chose;
//   3. signed out: the language this browser chose, when the panel offers it.
// English asks the API for nothing and is shown in the Market's own locale. Whatever goes wrong,
// the page is in English.

/** What a page before sign-in waits for the languages at most; English comes after it. */
const PUBLIC_TIMEOUT_MS = 1_500;
/** The whole of the panel's texts is about a megabyte the first time, then an empty 304. */
const OWN_TIMEOUT_MS = 5_000;

export interface PanelLanguage {
  readonly language: string;
  readonly locale: string;
  readonly messages: PanelMessages;
  /** Words from a staff preview: the page shows the bar with Exit. */
  readonly preview: boolean;
}

const SOURCE = Symbol.for('mondapac.seller.panel-languages');
type Holder = { [SOURCE]?: PanelLanguageSource };

/** One per process: Next.js loads this module once for the pages and once for the routes. */
export function languageSource(): PanelLanguageSource {
  const holder = globalThis as Holder;
  holder[SOURCE] ??= new PanelLanguageSource('seller', english);
  return holder[SOURCE];
}

/** A read of a public route: no session leaves, the proved client address does (ADR-0037). */
const publicRead: LanguageRead = (path, own = {}) =>
  serverCall(path, { anonymous: true, headers: own, timeoutMs: PUBLIC_TIMEOUT_MS });
const sessionRead: LanguageRead = (path, own = {}) =>
  serverCall(path, { headers: own, timeoutMs: OWN_TIMEOUT_MS });

const marketOf = async (): Promise<string | null> =>
  panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? null;

/** The languages of this panel in the Market, English first; English alone when they are unknown. */
export const offeredLanguages = cache(async (): Promise<readonly string[]> => {
  const market = await marketOf();
  return market === null ? [PANEL_ENGLISH] : languageSource().offered(market, publicRead);
});

/**
 * The texts anyone may read of a language the panel offers (the API's list `panel-sign-in.ts`), for
 * an answer that knows no user; English for any other language.
 */
export async function publicPanelLanguage(asked: string | null): Promise<PanelLanguage> {
  const market = await marketOf();
  const language = panelLanguageCode(asked ?? undefined);
  if (market === null || language === null) return inEnglish();
  if (!(await offeredLanguages()).includes(language)) return inEnglish();
  return shown(language, await languageSource().signIn(market, language, publicRead));
}

/**
 * The signed-in member's own language, for a script their device keeps. Null when it cannot be told
 * now (no session, or the texts could not be read): the device then keeps the words it has, where a
 * page would be shown in English.
 */
export async function memberPanelLanguage(): Promise<PanelLanguage | null> {
  const market = await marketOf();
  const read = market === null ? null : await readSession();
  if (market === null || read?.kind !== 'signed-in') return null;
  const language = await ownLanguage(read.session.locale);
  if (language === null) return inEnglish();
  const messages = await languageSource().own(market, language, sessionRead);
  if (messages === null && (await offeredLanguages()).includes(language)) return null;
  return shown(language, messages);
}

/** A member's own language, else the one this browser chose; null is English. */
const ownLanguage = async (own: string | null): Promise<string | null> =>
  panelLanguageCode(own ?? (await cookies()).get(LANGUAGE_COOKIE)?.value);

const inEnglish = (): PanelLanguage => ({
  language: PANEL_ENGLISH,
  locale: panelConfig().locale,
  messages: english,
  preview: false,
});

function shown(language: string, messages: PanelMessages | null, preview = false): PanelLanguage {
  // A language this release does not know yet has no direction and no font here.
  const known = platformLanguage(language);
  if (messages === null || known === null) return inEnglish();
  const locale = panelLocaleOf(known.htmlLang, panelConfig().locale);
  return { language, locale, messages, preview };
}

/**
 * What the choice of language shows as chosen: the user's own language, else this browser's; a
 * preview changes neither. Null when there is nothing to choose: one language only.
 */
export async function languageChoice(
  own: string | null,
): Promise<{ readonly languages: readonly string[]; readonly value: string } | null> {
  const languages = await offeredLanguages();
  if (languages.length < 2) return null;
  const chosen = own ?? (await cookies()).get(LANGUAGE_COOKIE)?.value;
  return {
    languages,
    value: chosen !== undefined && languages.includes(chosen) ? chosen : PANEL_ENGLISH,
  };
}

export const readPanelLanguage = cache(async (): Promise<PanelLanguage> => {
  const market = await marketOf();
  if (market === null) return inEnglish();
  const source = languageSource();
  const jar = await cookies();

  const previewCookie = previewCookieValue(jar.get(previewCookieName(market))?.value);
  if (previewCookie !== null) {
    const preview = await source.preview(market, previewCookie, publicRead);
    if (preview !== null) return shown(preview.language, preview.messages, true);
  }

  const chosen = panelLanguageCode(jar.get(LANGUAGE_COOKIE)?.value);
  const hasSession = jar.getAll().some((entry) => entry.name.startsWith('__Host-session-seller-'));
  const read = hasSession ? await readSession() : null;
  if (read?.kind === 'signed-in') {
    const own = await ownLanguage(read.session.locale);
    return own === null ? inEnglish() : shown(own, await source.own(market, own, sessionRead));
  }
  return publicPanelLanguage(chosen);
});
