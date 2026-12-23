import 'server-only';
import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';
import { apiGetWith, type ApiRead } from './api.ts';
import { storefrontApiConfig, storefrontHostFor, type StorefrontApiConfig } from './config.ts';
import { CHECKOUT_PATH, MENU_PATH_HEADER, menuPathOf } from './mega-menu-path.ts';
import { megaMenuOf, noMegaMenu, unknownMegaMenu, type MegaMenuAnswer } from './mega-menu.ts';
import { photoUrlBuilder } from './photos.ts';

// The mega menu of a page (mega menu PR 3.1), for the root layout and `/api/mega-menu`. An answer is
// kept in the process for 45 seconds: with the API's own 15 a published change reaches every buyer
// within a minute. While no page has a choice of its own (`variesByPage` false, which is also the
// answer of a switched-off menu) one answer serves every page of the Market and language, so the
// switch being off costs one small read per 45 seconds and none per page.

export const MENU_KEEP_MS = 45_000;
/** After the API could not answer, pages of the Market stop waiting for it this long. */
export const MENU_PAUSE_MS = 5_000;
/** The most answers held, so buyers walking through many products cannot fill the memory. */
export const MENU_MAX_ENTRIES = 500;
/** A page never waits longer than this for its menu; the other reads of the layout run beside it. */
export const MENU_TIMEOUT_MS = 1_000;

type Read = (path: string) => Promise<ApiRead<unknown>>;

/** The answers one process holds, by Market, language and page. */
export class MegaMenuMemory {
  readonly #entries = new Map<string, { answer: MegaMenuAnswer; until: number }>();
  readonly #paused = new Map<string, number>();

  get size(): number {
    return this.#entries.size;
  }

  #get(key: string, now: number): MegaMenuAnswer | undefined {
    const entry = this.#entries.get(key);
    if (entry !== undefined && entry.until > now) return entry.answer;
    this.#entries.delete(key);
    return undefined;
  }

  find(market: string, language: string, path: string, now: number): MegaMenuAnswer | undefined {
    const shared = this.#get(`${market}|${language}`, now);
    if (shared !== undefined) return { ...shared, path };
    return this.#get(`${market}|${language}|${path}`, now);
  }

  keep(market: string, language: string, answer: MegaMenuAnswer, now: number): void {
    const key = `${market}|${language}${answer.varies ? `|${answer.path}` : ''}`;
    this.#entries.delete(key);
    while (this.#entries.size >= MENU_MAX_ENTRIES) {
      this.#entries.delete(this.#entries.keys().next().value!);
    }
    this.#entries.set(key, { answer, until: now + MENU_KEEP_MS });
  }

  pause(market: string, now: number): void {
    this.#paused.set(market, now + MENU_PAUSE_MS);
  }

  paused(market: string, now: number): boolean {
    return (this.#paused.get(market) ?? 0) > now;
  }
}

/** A fault of the API itself; a refusal of one buyer (a rate limit) never hides the menu of others. */
const isFault = (read: ApiRead<unknown>): boolean =>
  read.kind === 'failed' && (read.status === undefined || read.status >= 500);

/** The menu of one page, from the memory or the API. */
export async function readMegaMenu(input: {
  readonly path: string;
  readonly language: string;
  readonly marketId: string;
  readonly imageOrigin: string | null;
  readonly memory: MegaMenuMemory;
  readonly read: Read;
  readonly now: () => number;
}): Promise<MegaMenuAnswer> {
  const { path, language, marketId, imageOrigin, memory, read, now } = input;
  // Checkout has no mega menu whatever is chosen, so nothing is asked.
  if (path === CHECKOUT_PATH) return unknownMegaMenu(path);
  const held = memory.find(marketId, language, path, now());
  if (held !== undefined) return held;
  if (memory.paused(marketId, now())) return unknownMegaMenu(path);
  const query = new URLSearchParams({ path });
  if (language !== DEFAULT_LOCALE) query.set('language', language);
  const answer = await read(`storefront/mega-menu?${query.toString()}`);
  if (answer.kind === 'off') return noMegaMenu(path);
  if (answer.kind === 'failed') {
    if (isFault(answer)) memory.pause(marketId, now());
    return unknownMegaMenu(path);
  }
  const menu = megaMenuOf(answer.body, path, {
    mediaOrigin: imageOrigin,
    marketId,
    photo: photoUrlBuilder(imageOrigin, marketId),
  });
  memory.keep(marketId, language, menu, now());
  return menu;
}

const memory = new MegaMenuMemory();

const menuLanguage = (locale: string): string => {
  const tag = languageTag(locale);
  return /^[a-z]{2,3}$/u.test(tag) ? tag : DEFAULT_LOCALE;
};

async function loadFor(config: StorefrontApiConfig, incoming: Headers, path: string) {
  const host = storefrontHostFor(config, incoming.get('host'));
  if (host === undefined) return noMegaMenu(path);
  return readMegaMenu({
    path,
    language: menuLanguage(await getLocale()),
    marketId: host.marketId,
    imageOrigin: config.imageOrigin,
    memory,
    read: (route) =>
      apiGetWith<unknown>(config, incoming, route, Date.now, { timeoutMs: MENU_TIMEOUT_MS }),
    now: Date.now,
  });
}

/** The menu of `pathname`, or of the page being rendered (the proxy's header). */
export async function loadMegaMenu(pathname?: string): Promise<MegaMenuAnswer> {
  const incoming = await headers();
  const path = menuPathOf(pathname ?? incoming.get(MENU_PATH_HEADER));
  const config = storefrontApiConfig();
  return config === null ? noMegaMenu(path) : loadFor(config, incoming, path);
}
