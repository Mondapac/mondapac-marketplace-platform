#!/usr/bin/env node
// Checks the documentation against the code. Runs in `pnpm test` of apps/docs, so also in CI.
//   - every page of the panels, the buyer site and every API module has a page here, or a line in
//     apps/docs/pending/ that says its page is still to be written;
//   - every page names code that exists, has a review day and is in the side menu.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GUIDES } from '../audience.mjs';
import { GROUPS, START } from '../src/nav/index.mjs';
import { dayOf, readPages } from './lib/pages.mjs';
import { REPO } from './lib/repo.mjs';
import { parseSource } from './lib/sources.mjs';
import { readPending, subjects } from './lib/subjects.mjs';

export function sourceProblem(source) {
  const { path, part } = parseSource(source);
  const found = existsSync(join(REPO, path)) || globSync(path, { cwd: REPO }).length > 0;
  if (!found) return `the source ${path} does not exist`;
  if (part === null) return null;
  const value = part.reduce(
    (one, key) => one?.[key],
    JSON.parse(readFileSync(join(REPO, path), 'utf8')),
  );
  return value === undefined ? `the source ${path} has no part "${part.join('.')}"` : null;
}

export function problemsOf({ pages, known, pending, menu }) {
  const problems = [];
  const covered = new Map();
  for (const { slug, path, data } of pages) {
    if (slug === '') continue; // the home page only links to the guides
    if (!dayOf(data.reviewed)) problems.push(`${path}: "reviewed" must be a day, like 2026-12-26`);
    if (!(data.sources?.length > 0))
      problems.push(`${path}: "sources" must name the code it describes`);
    for (const source of data.sources ?? []) {
      const problem = sourceProblem(source);
      if (problem) problems.push(`${path}: ${problem}`);
    }
    for (const subject of data.covers ?? []) {
      covered.set(subject, path);
      if (!known.has(subject))
        problems.push(`${path}: "${subject}" is not a page or a module any more`);
    }
    if (!menu.has(slug)) problems.push(`${path}: it is in no menu (apps/docs/src/nav)`);
  }
  for (const subject of known) {
    if (!covered.has(subject) && !pending.has(subject)) {
      problems.push(
        `${subject} has no page. Write one with "covers: [${subject}]", or add it to a page that explains it`,
      );
    }
  }
  for (const [subject, file] of pending) {
    if (!known.has(subject))
      problems.push(`pending/${file}: "${subject}" does not exist any more; remove the line`);
    else if (covered.has(subject))
      problems.push(`pending/${file}: "${subject}" has a page now; remove the line`);
  }
  return problems;
}

if (import.meta.main) {
  const pages = readPages();
  const pending = readPending();
  const known = subjects();
  const menu = new Set([
    ...START.items,
    ...GUIDES.flatMap((guide) => GROUPS[guide.id].flatMap((group) => group.items ?? [])),
  ]);
  const problems = problemsOf({ pages, known, pending, menu });
  if (problems.length > 0) {
    console.error(`docs: ${problems.length} problem(s). How to fix them: apps/docs/README.md`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log(
    `docs: ${pages.length} pages checked, ${pending.size} of ${known.size} subjects still to be written`,
  );
}
