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

// Which language this request is shown in (translation plan 1.4; docs/design/panel-languages.md):
//   1. a staff preview of this browser, while the API confirms it. Signed in, only the admin who
//      started it sees it: drafts nobody approved must not change the words a colleague decides by;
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

const SOURCE = Symbol.for('mondapac.admin.panel-languages');
type Holder = { [SOURCE]?: PanelLanguageSource };

/** One per process: Next.js loads this module once for the pages and once for the routes. */
export function languageSource(): PanelLanguageSource {
  const holder = globalThis as Holder;
  holder[SOURCE] ??= new PanelLanguageSource('admin', english);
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

  const hasSession = jar.getAll().some((entry) => entry.name.startsWith('__Host-session-admin-'));
  const read = hasSession ? await readSession() : null;

  const previewCookie = previewCookieValue(jar.get(previewCookieName(market))?.value);
  if (previewCookie !== null) {
    const preview = await source.preview(market, previewCookie, publicRead);
    const theirs =
      read === null ||
      read.kind === 'signed-out' ||
      (read.kind === 'signed-in' && read.session.accountId === preview?.startedBy);
    if (preview !== null && theirs) return shown(preview.language, preview.messages, true);
  }

  const chosen = panelLanguageCode(jar.get(LANGUAGE_COOKIE)?.value);
  if (read?.kind === 'signed-in') {
    const { locale } = read.session;
    const own = locale === null ? chosen : panelLanguageCode(locale);
    return own === null ? inEnglish() : shown(own, await source.own(market, own, sessionRead));
  }
  if (chosen === null || !(await offeredLanguages()).includes(chosen)) return inEnglish();
  return shown(chosen, await source.signIn(market, chosen, publicRead));
});
