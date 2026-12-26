import { fingerprintOf } from './fingerprint';
import type { TranslatableText } from './manifest';

// The texts of the published pages for the draft tools (docs/modules/languages/drafts.md). They live in the
// database, not in the release manifest, so the tools read them from the translator's file that the admin
// panel makes ("Where: Pages"). Pure: the script reads the file.

/** The columns of a translator's file this module needs, by the names in its header. */
export const PAGE_FILE_COLUMNS = ['Type', 'Key', 'English', 'Fingerprint'] as const;

/**
 * A key of one of the platform's own pages, named by the page's word (`page.help-returns.…`). The words of a
 * landing page (`page.l-<id>.`), a popup (`page.p-<id>.`) and a showcase name an id: an admin writes them for
 * a campaign and they may name a seller or a product, so no model gets them. An id holds digits, a page's
 * word does not.
 */
const PLATFORM_PAGE_KEY = /^page\.[a-z]+(?:-[a-z]+)*\./u;

export interface PageTexts {
  /** The texts a model may see. */
  readonly texts: readonly TranslatableText[];
  /** Keys of campaign pages, popups and showcases, left to people. */
  readonly leftOut: readonly string[];
}

/** A file that is no unchanged translator's file; the message names the row. */
export class PageFileError extends Error {}

/** Reads the rows of the file's sheet, the header first. Rows of other kinds are skipped. */
export function pageTextsOf(rows: readonly (readonly string[])[]): PageTexts {
  const [header = [], ...data] = rows;
  const [type, key, english, fingerprint] = PAGE_FILE_COLUMNS.map((name) => {
    const at = header.indexOf(name);
    if (at === -1) throw new PageFileError(`the file has no column ${name}`);
    return at;
  }) as [number, number, number, number];

  const texts: TranslatableText[] = [];
  const leftOut: string[] = [];
  const seen = new Set<string>();
  data.forEach((row, index) => {
    if (row[type] !== 'page') return;
    const at = `row ${index + 2}`;
    const text = { key: row[key] ?? '', english: row[english] ?? '' };
    // The import compares the same value with the store: a text edited in the file could never come back.
    if (fingerprintOf(text.english) !== row[fingerprint]) {
      throw new PageFileError(`${at}: the English is not the one the file was made with`);
    }
    if (seen.has(text.key)) throw new PageFileError(`${at}: ${text.key} is there twice`);
    seen.add(text.key);
    if (PLATFORM_PAGE_KEY.test(text.key)) {
      texts.push({ ...text, fingerprint: fingerprintOf(text.english) });
    } else leftOut.push(text.key);
  });
  return { texts, leftOut };
}
