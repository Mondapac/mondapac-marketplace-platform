import type { CallContext } from '@mondapac/shared-kernel';
import type { PageTranslations } from '../../src/modules/storefront/application/ports/page-translations';

interface Text {
  readonly key: string;
  readonly english: string;
}

/**
 * The page texts of the languages module in memory: a sync makes the keys of a prefix exactly its
 * texts, and a Reviewed translation holds only while the English it was written for stands.
 */
export class MemoryPageTranslations implements PageTranslations {
  /** The Published languages but the default one. */
  published: string[] = ['fa'];
  /** The store does not answer. */
  down = false;
  readonly synced: { readonly prefix: string; readonly texts: readonly Text[] }[] = [];
  /** The keys of every {@link reviewedKeys} question, in order. */
  readonly asked: (readonly string[])[] = [];
  readonly #english = new Map<string, string>();
  readonly #reviewed = new Map<string, { readonly text: string; readonly of: string }>();

  /** A translator's Reviewed text for a key that is synced now. */
  review(language: string, key: string, text: string): void {
    const of = this.#english.get(key);
    if (of === undefined) throw new Error(`no text ${key}`);
    this.#reviewed.set(`${language}|${key}`, { text, of });
  }

  english(): Readonly<Record<string, string>> {
    return Object.fromEntries(this.#english);
  }

  sync(_context: CallContext, prefix: string, texts: readonly Text[]) {
    if (this.down) return Promise.resolve({ ok: false, code: 'languages.unavailable' } as const);
    this.synced.push({ prefix, texts });
    for (const key of [...this.#english.keys()]) {
      if (key.startsWith(prefix)) this.#english.delete(key);
    }
    for (const { key, english } of texts) this.#english.set(key, english);
    return Promise.resolve({ ok: true } as const);
  }

  texts(context: CallContext, language: string, prefix: string) {
    return this.textsOf(context, language, [prefix]);
  }

  textsOf(_context: CallContext, language: string, prefixes: readonly string[]) {
    if (this.down || !this.published.includes(language)) return Promise.resolve(null);
    const found = this.#current(language).filter(([key]) =>
      prefixes.some((prefix) => key.startsWith(prefix)),
    );
    return Promise.resolve(Object.fromEntries(found));
  }

  reviewedKeys(_context: CallContext, keys: readonly string[]) {
    this.asked.push(keys);
    if (this.down) return Promise.resolve(null);
    return Promise.resolve(
      Object.fromEntries(
        this.published.map((language) => [
          language,
          this.#current(language)
            .map(([key]) => key)
            .filter((key) => keys.includes(key)),
        ]),
      ),
    );
  }

  #current(language: string): (readonly [string, string])[] {
    return [...this.#english].flatMap(([key, english]) => {
      const row = this.#reviewed.get(`${language}|${key}`);
      return row?.of === english ? [[key, row.text] as const] : [];
    });
  }
}
