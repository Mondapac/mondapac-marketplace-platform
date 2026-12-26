// What must have a page: every page of the panels and of the buyer site, and every module of the API.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DOCS, REPO, walk } from './repo.mjs';
import { moduleNames } from './architecture.mjs';

const APPS = { seller: 'apps/seller/app', admin: 'apps/admin/app', web: 'apps/web/app' };

/** The address of a Next.js page file: `(shell)/orders/[id]/page.tsx` is `/orders/[id]`. */
export const routeOf = (file) =>
  `/${file
    .replaceAll('\\', '/')
    .split('/')
    .slice(0, -1)
    .filter((part) => !/^\(.*\)$/.test(part))
    .join('/')}`;

export function subjects() {
  const routes = Object.entries(APPS).flatMap(([app, folder]) =>
    walk(join(REPO, folder))
      .filter((file) => /[\\/]page\.tsx$/.test(file))
      .map((file) => `${app}:${routeOf(relative(join(REPO, folder), file))}`),
  );
  return new Set([...routes, ...moduleNames().map((name) => `module:${name}`)]);
}

/** pending/*.txt: subjects whose page is not written yet, one per line; `#` starts a comment. */
export function readPending(folder = join(DOCS, 'pending')) {
  if (!existsSync(folder)) return new Map();
  const found = new Map();
  for (const name of readdirSync(folder).filter((one) => one.endsWith('.txt'))) {
    for (const line of readFileSync(join(folder, name), 'utf8').split(/\r?\n/)) {
      const subject = line.replace(/\s*#.*$/, '').trim();
      if (subject !== '') found.set(subject, name);
    }
  }
  return found;
}
