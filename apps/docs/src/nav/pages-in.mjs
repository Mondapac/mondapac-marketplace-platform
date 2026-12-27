import { join, resolve } from 'node:path';
import { readPages } from '../../scripts/lib/pages.mjs';

// In the built site this module sits in dist/, so astro.config.mjs tells it where the pages are.
const DOCS =
  (import.meta.env && import.meta.env.DOCS_ROOT) || resolve(import.meta.dirname, '../..');

/**
 * The pages of a folder, in the order of `sidebar: { order: 1 }` at their top, then by file name; a
 * page without an order comes last. A new page changes no shared file, so open pull requests that
 * each add a page do not conflict.
 */
export function pagesIn(folder, root = join(DOCS, 'src/content/docs')) {
  const orderOf = (page) => page.data.sidebar?.order ?? Infinity;
  return readPages(root, folder)
    .sort((a, b) => {
      const [one, other] = [orderOf(a), orderOf(b)];
      if (one !== other) return one < other ? -1 : 1;
      return a.slug < b.slug ? -1 : 1;
    })
    .map((page) => page.slug);
}

/** The groups that have a page. A group can be listed before its first page is written. */
export const groupsWithPages = (groups, root) =>
  groups
    .map(({ folder, ...group }) => ({ ...group, items: pagesIn(folder, root) }))
    .filter((group) => group.items.length > 0);
