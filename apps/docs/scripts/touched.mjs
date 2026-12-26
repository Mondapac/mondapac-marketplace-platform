#!/usr/bin/env node
// Names the documentation pages a change makes out of date: a page lists the code it describes
// (`sources`), and when that code changes the page must change in the same pull request, or its
// `reviewed` day must be renewed to say that the text is still true.
//
//   node scripts/touched.mjs                compares your branch and your working copy with origin/main
//   node scripts/touched.mjs --base HEAD^1  CI: the pull request merged into its base
//   node scripts/touched.mjs --oldest 20    the pages nobody has checked for the longest time
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { dayOf, readPages } from './lib/pages.mjs';
import { REPO } from './lib/repo.mjs';
import { touchedSources } from './lib/sources.mjs';

const DAY = 86_400_000;

/** Pages whose code changed while the page did not. */
export function outOfDate(pages, change, today) {
  // Two pull requests on one day cannot both write the same day, so a page checked yesterday or
  // later counts as checked.
  const fresh = new Date(Date.parse(today) - DAY).toISOString().slice(0, 10);
  return pages.flatMap((page) => {
    if (change.files.includes(page.path) || (dayOf(page.data.reviewed) ?? '') >= fresh) return [];
    const touched = touchedSources(page.data.sources ?? [], change);
    return touched.length > 0 ? [{ path: page.path, touched }] : [];
  });
}

const git = (...args) =>
  execFileSync('git', args, {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

function changeSince(base) {
  const lines = (text) => text.split('\n').filter(Boolean);
  return {
    files: [
      ...new Set([
        ...lines(git('diff', '--name-only', '--no-renames', base)),
        ...lines(git('ls-files', '--others', '--exclude-standard')),
      ]),
    ],
    before: (path) => {
      try {
        return git('show', `${base}:${path}`);
      } catch {
        return null; // a new file
      }
    },
    after: (path) => (existsSync(join(REPO, path)) ? readFileSync(join(REPO, path), 'utf8') : null),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { base: { type: 'string' }, oldest: { type: 'string' } },
  });
  const pages = readPages().filter((page) => page.slug !== '');
  if (values.oldest !== undefined) {
    const sorted = pages.map((page) => `${dayOf(page.data.reviewed)}  ${page.path}`).sort();
    console.log(sorted.slice(0, Number(values.oldest)).join('\n'));
  } else {
    const base = values.base ?? git('merge-base', 'HEAD', 'origin/main').trim();
    const today = new Date().toISOString().slice(0, 10);
    const found = outOfDate(pages, changeSince(base), today);
    if (found.length > 0) {
      console.error('docs: this change touches what these pages describe:');
      for (const { path, touched } of found)
        console.error(`  ${path}\n    because of ${touched.join(', ')}`);
      console.error(
        `\nRead each page. Correct it in this pull request, or set its "reviewed" day to ${today} when it is still true.`,
      );
      process.exit(1);
    }
    console.log('docs: no page is out of date because of this change');
  }
}
