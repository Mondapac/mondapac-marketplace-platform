// The languages of a panel, on the panel's server (translation plan 1.3 and 1.4, ADR-0068 decision 3).
// What is shown comes from the API on every request, never from the browser:
//   - the languages the panel offers (public), kept a few seconds;
//   - the texts of the pages before sign-in (public), kept a few seconds;
//   - the whole of the panel's texts (private): the API is asked with the user's own session on every
//     request and answers "not changed" (304) when this server holds that version already, so a kept
//     copy is only ever shown to a user the API just let in;
//   - the texts of a staff preview, by the preview's cookie, kept a few seconds.
// Every failure shows the last good public answer for a few minutes, then English. A failed read is logged with its path; no text, cookie or token is.
import { createHash } from 'node:crypto';
import { PREVIEW_HEADER } from './language-preview.ts';
import { PANEL_KEY_PREFIX, panelMessages, type Panel } from '@mondapac/translation-kit';

/** What a panel is written in; every other language is a layer of translations over it. */
export const PANEL_ENGLISH = 'en';

/** How long a public answer or a preview is used again. */
export const LANGUAGE_TTL_MS = 5_000;
/** How long a failed read is remembered, so an API that is down is not asked for each page. */
export const LANGUAGE_FAILURE_TTL_MS = 2_000;
/**
 * How long a good answer is still shown while the API cannot be read: a short outage or a restart
 * must not turn every page to English. Shorter than anyone would wait for a text they took back.
 */
export const LANGUAGE_STALE_MS = 5 * 60_000;
/** Bounds on an answer, so a faulty one cannot fill the memory: texts, and characters in one text. */
const MAX_TEXTS = 60_000;
const MAX_TEXT = 8_000;
/** Bodies kept: twelve languages in two versions; the oldest go first. */
const MAX_BODIES = 24;
/** Preview answers kept; few people preview at a time. */
const MAX_PREVIEWS = 8;

const LANGUAGE = /^[a-z]{2,3}$/u;

/** A well-formed language code other than English, or null. The value may come from a cookie. */
export const panelLanguageCode = (value: unknown): string | null =>
  typeof value === 'string' && LANGUAGE.test(value) && value !== PANEL_ENGLISH ? value : null;

/**
 * The locale a panel is shown in: the language, with the region of the Market's own locale, so that
 * prices keep the Market's short sign ("fa" in an "en-AU" panel is "fa-AU").
 */
export function panelLocaleOf(htmlLang: string, marketLocale: string): string {
  const region = new Intl.Locale(marketLocale).region;
  return new Intl.Locale(htmlLang, region === undefined ? {} : { region }).toString();
}

/** One GET to the API. Null when it did not answer; the body only of a 200. */
export type LanguageRead = (
  path: string,
  headers?: Readonly<Record<string, string>>,
) => Promise<{
  readonly status: number;
  readonly etag: string | null;
  readonly body: unknown;
} | null>;

export type PanelMessages = Readonly<Record<string, unknown>>;

export interface PanelPreview {
  readonly language: string;
  readonly messages: PanelMessages;
  /** The admin account that started it, when the API says so (the admin panel only). */
  readonly startedBy: string | null;
}

interface Timed<T> {
  readonly value: T;
  readonly expires: number;
  /** When the API last gave this value; undefined when it is only what a failed read shows. */
  readonly good?: number;
}

/**
 * How a read ended: `gone` is the API's own "not there" (404), which ends what is kept; `limited`
 * (429) is about the one visitor who asked, so it is never kept or shared.
 */
type Outcome = 'good' | 'gone' | 'failed' | 'limited';
interface Read<T> {
  readonly value: T;
  readonly outcome: Outcome;
}

const outcomeOf = (status: number | undefined): Outcome =>
  status === 404 ? 'gone' : status === 429 ? 'limited' : 'failed';

interface Body {
  readonly etag: string;
  readonly messages: PanelMessages;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The languages of an answer, English first; English alone for any other shape. */
export function offeredLanguagesOf(body: unknown): readonly string[] {
  const listed = isRecord(body) ? body['languages'] : null;
  const codes = Array.isArray(listed) ? listed.slice(0, 50).map(panelLanguageCode) : [];
  return [PANEL_ENGLISH, ...new Set(codes.filter((code) => code !== null))];
}

export class PanelLanguageSource {
  readonly #offered = new Map<string, Timed<readonly string[]>>();
  readonly #signIn = new Map<string, Timed<PanelMessages | null>>();
  readonly #previews = new Map<string, Timed<PanelPreview | null>>();
  readonly #bodies = new Map<string, Body>();
  readonly #flights = new Map<object, Map<string, Promise<unknown>>>();

  constructor(
    private readonly panel: Panel,
    /** The panel's English texts, as its message file holds them. */
    private readonly english: PanelMessages,
    private readonly now: () => number = Date.now,
    private readonly log: (line: Readonly<Record<string, unknown>>) => void = (line) =>
      console.log(JSON.stringify(line)),
  ) {}

  /** The languages the panel offers in the Market, English first. `read` carries no session. */
  offered(marketId: string, read: LanguageRead): Promise<readonly string[]> {
    return this.#kept(this.#offered, marketId, 50, async () => {
      const path = `languages/${this.panel}/sign-in-texts`;
      const answer = await read(path);
      if (answer?.status === 200) {
        return { value: offeredLanguagesOf(answer.body), outcome: 'good' };
      }
      this.#failed(path, answer?.status);
      // Every API has this path, so a 404 is a fault here, not an answer.
      const outcome = answer?.status === 429 ? 'limited' : 'failed';
      return { value: [PANEL_ENGLISH], outcome };
    });
  }

  /** The texts of the pages before sign-in, over the English; null shows English. No session. */
  signIn(marketId: string, language: string, read: LanguageRead): Promise<PanelMessages | null> {
    const key = `${marketId} ${language}`;
    return this.#kept(this.#signIn, key, 50, () =>
      this.#texts(
        `sign-in ${key}`,
        `languages/${this.panel}/sign-in-texts/${language}`,
        language,
        read,
      ),
    );
  }

  /**
   * All texts of the panel over the English, for the signed-in user whose session `read` carries;
   * null shows English (the language is not published on this panel, or the read failed).
   */
  async own(marketId: string, language: string, read: LanguageRead): Promise<PanelMessages | null> {
    // Never shared between two requests: each user's own session has to be let in by the API.
    const { value } = await this.#texts(
      `own ${marketId} ${language}`,
      `languages/${this.panel}/panel-texts/${language}`,
      language,
      read,
    );
    return value;
  }

  /** The staff preview of a cookie, or null when the API no longer confirms it. No session. */
  preview(marketId: string, cookie: string, read: LanguageRead): Promise<PanelPreview | null> {
    // The cookie is a secret: only its hash is a key here.
    const key = `${marketId} ${createHash('sha256').update(cookie).digest('base64url')}`;
    return this.#kept(this.#previews, key, MAX_PREVIEWS, async () => {
      const path = `languages/${this.panel}/preview`;
      const answer = await read(path, { [PREVIEW_HEADER]: cookie });
      const body = answer?.status === 200 && isRecord(answer.body) ? answer.body : null;
      const language = panelLanguageCode(body?.['language']);
      const messages = this.#messagesOf(body);
      if (language !== null && messages !== null) {
        const startedBy = typeof body?.['startedBy'] === 'string' ? body['startedBy'] : null;
        return { value: { language, messages, startedBy }, outcome: 'good' };
      }
      if (answer?.status !== 404) this.#failed(path, answer?.status);
      return { value: null, outcome: outcomeOf(answer?.status) };
    });
  }

  async #texts(
    key: string,
    path: string,
    language: string,
    read: LanguageRead,
  ): Promise<Read<PanelMessages | null>> {
    const held = this.#bodies.get(key);
    const answer = await read(path, held === undefined ? {} : { 'if-none-match': held.etag });
    if (answer?.status === 304 && held !== undefined) {
      return { value: held.messages, outcome: 'good' };
    }
    if (answer?.status === 200 && isRecord(answer.body) && answer.body['language'] === language) {
      const messages = this.#messagesOf(answer.body);
      if (messages !== null) {
        if (answer.etag !== null) {
          this.#bodies.delete(key);
          this.#bodies.set(key, { etag: answer.etag, messages });
          trim(this.#bodies, MAX_BODIES);
        }
        return { value: messages, outcome: 'good' };
      }
    }
    // 404: not published there. 401: the session ended, which the page itself answers.
    if (answer?.status !== 404 && answer?.status !== 401) this.#failed(path, answer?.status);
    return { value: null, outcome: outcomeOf(answer?.status) };
  }

  /** The English tree with the texts of an answer put in; null when it is no such answer. */
  #messagesOf(body: Readonly<Record<string, unknown>> | null): PanelMessages | null {
    const texts = body?.['messages'];
    if (!isRecord(texts)) return null;
    const entries = Object.entries(texts);
    if (entries.length > MAX_TEXTS) return null;
    const prefix = PANEL_KEY_PREFIX[this.panel];
    const usable = new Map<string, string>();
    for (const [key, text] of entries) {
      if (key.startsWith(prefix) && typeof text === 'string' && text.length <= MAX_TEXT) {
        usable.set(key, text);
      }
    }
    return panelMessages(this.panel, this.english, usable) as PanelMessages;
  }

  async #kept<T>(
    store: Map<string, Timed<T>>,
    key: string,
    most: number,
    run: () => Promise<Read<T>>,
  ): Promise<T> {
    const kept = store.get(key);
    if (kept !== undefined && kept.expires > this.now()) return kept.value;
    // One read at a time per answer: a burst of pages asks the API once.
    const flights = this.#flights.get(store) ?? new Map<string, Promise<unknown>>();
    this.#flights.set(store, flights);
    const running = flights.get(key) as Promise<Read<T>> | undefined;
    if (running !== undefined) {
      const { value, outcome } = await running;
      // Another visitor over their own limit: this one asks for themselves.
      return outcome === 'limited' ? this.#settled(store, key, most, await run()).value : value;
    }
    const started = run()
      .then((read) => this.#settled(store, key, most, read))
      .finally(() => flights.delete(key));
    flights.set(key, started);
    return (await started).value;
  }

  /** What a read shows, once it is kept: after a failure, the last good answer for a while. */
  #settled<T>(store: Map<string, Timed<T>>, key: string, most: number, read: Read<T>): Read<T> {
    const now = this.now();
    const last = store.get(key);
    if (read.outcome === 'failed' || read.outcome === 'limited') {
      const usable = last?.good !== undefined && now - last.good < LANGUAGE_STALE_MS;
      if (usable && read.outcome === 'failed') {
        store.set(key, { ...last, expires: now + LANGUAGE_FAILURE_TTL_MS });
      }
      if (usable) return { value: last.value, outcome: 'good' };
      if (read.outcome === 'limited') return read;
    }
    const good = read.outcome === 'good';
    store.delete(key);
    store.set(key, {
      value: read.value,
      expires: now + (good ? LANGUAGE_TTL_MS : LANGUAGE_FAILURE_TTL_MS),
      ...(good ? { good: now } : {}),
    });
    trim(store, most);
    return read;
  }

  #failed(path: string, status: number | undefined): void {
    this.log({ msg: 'panel.languages.read-failed', path, status: status ?? null });
  }
}

function trim(store: Map<string, unknown>, most: number): void {
  while (store.size > most) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) return;
    store.delete(oldest);
  }
}
