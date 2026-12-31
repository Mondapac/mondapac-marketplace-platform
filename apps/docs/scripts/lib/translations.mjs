// The translated pages (src/content/docs/<language>/...). Each one names in `english` the exact
// English text it was made from, so a change of the English page shows at once.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { frontMatter } from './pages.mjs';

const bodyOf = (text) => text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();

/** What a reader sees of a page. The day of its review, its sources and its place are not in it. */
export function fingerprint({ text, data }) {
  const { title, description, hero, offByDefault } = data;
  const seen = JSON.stringify([title, description, hero, offByDefault, bodyOf(text)]);
  return createHash('sha256')
    .update(seen.replace(/\\r\\n/g, '\\n'))
    .digest('hex')
    .slice(0, 12);
}

/** The English page of an address like `/seller/sales/orders/`, or null. */
export function englishPage(address, root) {
  const slug = address.replace(/^\/|\/$/g, '') || 'index';
  const file = ['.md', '.mdx'].map((end) => join(root, slug + end)).find((one) => existsSync(one));
  if (file === undefined) return null;
  const text = readFileSync(file, 'utf8');
  return { text, data: frontMatter(text) };
}

export function isBehind(english, address, root) {
  const page = englishPage(address, root);
  return page !== null && fingerprint(page) !== english;
}

const count = (text, pattern) => (text.match(pattern) ?? []).length;

/** The parts that every language must have: a translator who skips a step or a row is found here. */
const PARTS = [
  ['headings', /^#{2,4} /gm],
  ['steps', /^\s*\d+\. /gm],
  ['points', /^\s*- /gm],
  ['rows of tables', /^\|/gm],
  ['notices', /^:::[a-z]/gm],
];
const picturesIn = (text) =>
  [...text.matchAll(/!\[[^\]]*\]\(\S*\/assets\/([^)\s]+)\)/g)].map(([, one]) => one);
const iconsIn = (text) => [...text.matchAll(/<i class="i-([a-z-]+)/g)].map(([, one]) => one).sort();
const linksIn = (text) =>
  [...text.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g)].map(([, one]) => one).sort();
const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);

/** What is wrong with a translation of a page that has not changed since. */
export function translationProblems({ page, english, language }) {
  const [text, original] = [bodyOf(page.text), bodyOf(english.text)];
  const problems = PARTS.filter(
    ([, pattern]) => count(text, pattern) !== count(original, pattern),
  ).map(
    ([name, pattern]) =>
      `it has ${count(text, pattern)} ${name}, the English page has ${count(original, pattern)}`,
  );
  if (!same(picturesIn(text), picturesIn(original))) problems.push('its pictures are not the same');
  if (!same(iconsIn(text), iconsIn(original))) problems.push('its icons are not the same');
  const wanted = linksIn(original).map((link) =>
    link.startsWith('/') ? `/${language}${link.replace(/#.*$/, '')}` : link.replace(/^#.*$/, '#'),
  );
  const found = linksIn(text).map((link) =>
    link.replace(/(.)?#.*$/, (_all, before) => before ?? '#'),
  );
  if (!same(found, wanted.sort()))
    problems.push(`its links are not the same, or miss /${language}/`);
  return problems;
}

/**
 * Compares the translated pages with the English ones.
 * `problems` stop the check. `behind` (the English changed afterwards) and `missing` only inform: a
 * change of the platform never waits for a translation.
 */
export function compareTranslations({ pages, translated, language, folders }) {
  const english = new Map(pages.map((page) => [page.slug, page]));
  const slugOf = (page) => page.slug.replace(new RegExp(`^${language}(/|$)`), '');
  const done = new Set(translated.map(slugOf));
  const result = { problems: [], behind: [], missing: [] };
  for (const page of translated) {
    const original = english.get(slugOf(page));
    if (original === undefined) {
      result.problems.push(`${page.path}: its English page is gone or moved`);
      continue;
    }
    if ((page.data.offByDefault === undefined) !== (original.data.offByDefault === undefined)) {
      result.problems.push(`${page.path}: "offByDefault" stands on one of the two pages only`);
    }
    if (page.data.sidebar?.order !== original.data.sidebar?.order) {
      result.problems.push(`${page.path}: "sidebar.order" is not the one of the English page`);
    }
    if (page.data.english !== fingerprint(original)) result.behind.push(page.path);
    else
      for (const problem of translationProblems({ page, english: original, language }))
        result.problems.push(`${page.path}: ${problem}`);
  }
  for (const page of pages) {
    const wanted = folders.some((folder) => page.slug.startsWith(`${folder}/`));
    if ((wanted || !page.slug.includes('/')) && !done.has(page.slug))
      result.missing.push(page.path);
  }
  return result;
}
