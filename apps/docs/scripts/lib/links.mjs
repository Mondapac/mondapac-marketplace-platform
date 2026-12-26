// Checks the links of a built site: every internal address must lead to a page of the same build,
// and a `#part` must exist on it. The public build holds fewer pages, so a link from a public page
// to a team page is caught here too.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { walk } from './repo.mjs';

const ATTRIBUTE = /\s(?:href|src)="([^"]*)"/g;
const ID = /\sid="([^"]*)"/g;
const unescape = (text) => text.replace(/&#38;|&amp;/g, '&').replace(/&#39;/g, "'");

/** @returns {string[]} one line for each broken link */
export function brokenLinks(root) {
  const ids = new Map();
  const idsOf = (file) => {
    if (!ids.has(file)) {
      ids.set(
        file,
        new Set([...readFileSync(file, 'utf8').matchAll(ID)].map(([, id]) => unescape(id))),
      );
    }
    return ids.get(file);
  };
  const targetOf = (pathname) => {
    const path = join(root, decodeURIComponent(pathname));
    if (existsSync(path) && statSync(path).isFile()) return path;
    const index = join(path, 'index.html');
    return existsSync(index) ? index : null;
  };
  const broken = new Set();
  for (const file of walk(root).filter((name) => name.endsWith('.html'))) {
    const from = `/${relative(root, file)
      .replaceAll('\\', '/')
      .replace(/index\.html$/, '')}`;
    for (const [, raw] of readFileSync(file, 'utf8').matchAll(ATTRIBUTE)) {
      const url = new URL(unescape(raw), `http://docs.invalid${from}`);
      if (url.origin !== 'http://docs.invalid') continue;
      const target = targetOf(url.pathname);
      const part = decodeURIComponent(url.hash.slice(1));
      if (target === null) broken.add(`${from}: ${raw} leads nowhere`);
      else if (part !== '' && target.endsWith('.html') && !idsOf(target).has(part)) {
        broken.add(`${from}: ${raw} names a part that is not on the page`);
      }
    }
  }
  return [...broken];
}
