// The buyer site's read of the Market's languages and translation catalogue (ADR-0057 decision 10).
// Two short reads, both through the API's public routes (no cookie, no session):
//   - the languages the Market published (`languages/catalogue`) and a language's catalogue version
//     (`languages/catalogue/<language>/version`), each kept at most TTL_MS, so turning a language
//     off reaches every instance within seconds;
//   - the catalogue body (`languages/catalogue/<language>`), kept by (Market, language, version):
//     it is read only when the version moves.
// Any failure answers "English alone" / "no catalogue" (the caller then shows English); a failure
// is remembered for a moment only, so a recovered API is noticed quickly and a down one is not
// hammered. No server-only marker: the proxy imports it too, and it holds no secret.
import { PLATFORM_LANGUAGES } from '@mondapac/ui/languages';
import { headers } from 'next/headers';
import { apiGetWith, type ApiRead } from '../storefront/api.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import type { StorefrontApiConfig } from '../storefront/config.ts';
import { DEFAULT_LOCALE } from './locale.ts';

/** How long a languages list or a version is reused: at most 5 seconds (ADR-0057 decision 10). */
export const TTL_MS = 5_000;
/** How long a failed read is remembered. */
export const FAILURE_TTL_MS = 2_000;
/**
 * The catalogue bodies kept per process; the oldest go first. Room for every language of the registry
 * in two versions (the live one, and the next while it spreads) for each Market the site serves, so
 * no published language is read again and again because the others pushed it out.
 */
export function maxBodies(config: StorefrontApiConfig): number {
  const markets = new Set(config.hosts.map((host) => host.marketId)).size;
  return PLATFORM_LANGUAGES.length * 2 * markets;
}
/** The most texts a body may hold and the longest text, so a faulty answer cannot fill memory. */
const MAX_MESSAGES = 20_000;
const MAX_TEXT = 8_000;

/** A language code as the API lists it. */
const LANGUAGE = /^[a-z]{2,3}$/u;

interface Incoming {
  get(name: string): string | null;
}

interface Timed<T> {
  readonly value: T;
  readonly expires: number;
}

interface Store {
  readonly lists: Map<string, Timed<readonly string[]>>;
  readonly versions: Map<string, Timed<number | null>>;
  readonly bodies: Map<string, Readonly<Record<string, string>>>;
  readonly flights: Map<string, Promise<unknown>>;
}

/** One store per process, shared by the proxy and the pages (they are bundled apart). */
const STORE = Symbol.for('mondapac.storefront.catalogue-source');
type Holder = { [STORE]?: Store };

function store(): Store {
  const holder = globalThis as Holder;
  holder[STORE] ??= {
    lists: new Map(),
    versions: new Map(),
    bodies: new Map(),
    flights: new Map(),
  };
  return holder[STORE];
}

/** Forgets everything kept; for tests. */
export function resetCatalogueSource(): void {
  const kept = store();
  kept.lists.clear();
  kept.versions.clear();
  kept.bodies.clear();
  kept.flights.clear();
}

/** One read at a time per key: concurrent callers share the answer. */
function once<T>(key: string, run: () => Promise<T>): Promise<T> {
  const flights = store().flights;
  const running = flights.get(key) as Promise<T> | undefined;
  if (running !== undefined) return running;
  const started = run().finally(() => flights.delete(key));
  flights.set(key, started);
  return started;
}

function marketOf(config: StorefrontApiConfig, incoming: Incoming): string | undefined {
  return storefrontHostFor(config, incoming.get('host'))?.marketId;
}

const ENGLISH_ONLY: readonly string[] = [DEFAULT_LOCALE];

/** The languages of an answer: the default first, only well-formed codes, no repeats. */
export function languagesOf(body: unknown): readonly string[] {
  const listed =
    typeof body === 'object' && body !== null ? (body as { languages?: unknown }).languages : null;
  if (!Array.isArray(listed)) return ENGLISH_ONLY;
  const codes = new Set<string>([DEFAULT_LOCALE]);
  for (const code of listed.slice(0, 50) as unknown[]) {
    if (typeof code === 'string' && LANGUAGE.test(code)) codes.add(code);
  }
  return [...codes];
}

/** {@link readPublishedLocales} with its inputs given, for tests. */
export async function readPublishedLocalesWith(
  config: StorefrontApiConfig | null,
  incoming: Incoming,
  now: () => number = Date.now,
): Promise<readonly string[]> {
  if (config === null) return ENGLISH_ONLY;
  const market = marketOf(config, incoming);
  if (market === undefined) return ENGLISH_ONLY;
  const kept = store().lists.get(market);
  if (kept !== undefined && kept.expires > now()) return kept.value;
  return once(`list:${market}`, async () => {
    const answer = await apiGetWith<unknown>(config, incoming, 'languages/catalogue', now);
    const value = answer.kind === 'ok' ? languagesOf(answer.body) : ENGLISH_ONLY;
    store().lists.set(market, {
      value,
      expires: now() + (answer.kind === 'ok' ? TTL_MS : FAILURE_TTL_MS),
    });
    return value;
  });
}

/** The languages the host's Market published, the default first; English alone on any failure. */
export async function readPublishedLocales(): Promise<readonly string[]> {
  return readPublishedLocalesWith(storefrontApiConfig(), await headers());
}

const versionOf = (answer: ApiRead<unknown>, language: string): number | null => {
  if (answer.kind !== 'ok' || typeof answer.body !== 'object' || answer.body === null) return null;
  const body = answer.body as { language?: unknown; version?: unknown };
  return body.language === language && Number.isSafeInteger(body.version)
    ? (body.version as number)
    : null;
};

/** Only text values, bounded; null when the shape is not a catalogue. */
export function messagesOf(
  body: unknown,
  language: string,
): Readonly<Record<string, string>> | null {
  if (typeof body !== 'object' || body === null) return null;
  const { language: named, messages } = body as { language?: unknown; messages?: unknown };
  if (named !== language || typeof messages !== 'object' || messages === null) return null;
  const entries = Object.entries(messages);
  if (entries.length > MAX_MESSAGES) return null;
  const out: Record<string, string> = {};
  for (const [key, text] of entries) {
    if (typeof text === 'string' && text.length <= MAX_TEXT) out[key] = text;
  }
  return out;
}

/** {@link readCatalogue} with its inputs given, for tests. */
export async function readCatalogueWith(
  config: StorefrontApiConfig | null,
  incoming: Incoming,
  language: string,
  now: () => number = Date.now,
): Promise<Readonly<Record<string, string>> | null> {
  if (config === null || !LANGUAGE.test(language) || language === DEFAULT_LOCALE) return null;
  const market = marketOf(config, incoming);
  if (market === undefined) return null;
  const state = store();
  const versionKey = `${market}\u0000${language}`;
  let version: number | null;
  const kept = state.versions.get(versionKey);
  if (kept !== undefined && kept.expires > now()) version = kept.value;
  else {
    version = await once(`version:${versionKey}`, async () => {
      const answer = await apiGetWith<unknown>(
        config,
        incoming,
        `languages/catalogue/${language}/version`,
        now,
      );
      const read = versionOf(answer, language);
      state.versions.set(versionKey, {
        value: read,
        expires: now() + (read === null ? FAILURE_TTL_MS : TTL_MS),
      });
      return read;
    });
  }
  if (version === null) return null;
  const bodyKey = `${versionKey}\u0000${String(version)}`;
  const body = state.bodies.get(bodyKey);
  if (body !== undefined) return body;
  return once(`body:${bodyKey}`, async () => {
    const answer = await apiGetWith<unknown>(
      config,
      incoming,
      `languages/catalogue/${language}`,
      now,
    );
    const messages = answer.kind === 'ok' ? messagesOf(answer.body, language) : null;
    if (messages === null) return null;
    // Keyed by the version the body itself carries, which may be newer than the one just read.
    const carried = (answer as { body: { version?: unknown } }).body.version;
    const key = Number.isSafeInteger(carried) ? `${versionKey}\u0000${String(carried)}` : bodyKey;
    state.bodies.set(key, messages);
    state.bodies.set(bodyKey, messages);
    while (state.bodies.size > maxBodies(config)) {
      const oldest = state.bodies.keys().next().value;
      if (oldest === undefined) break;
      state.bodies.delete(oldest);
    }
    return messages;
  });
}

/** The published catalogue of a language for the host's Market; null shows English. */
export async function readCatalogue(
  language: string,
): Promise<Readonly<Record<string, string>> | null> {
  return readCatalogueWith(storefrontApiConfig(), await headers(), language);
}
