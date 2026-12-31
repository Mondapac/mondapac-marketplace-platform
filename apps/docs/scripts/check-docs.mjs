#!/usr/bin/env node
// Checks the documentation against the code. Runs in `pnpm test` of apps/docs, so also in CI.
//   - every page of the panels, the buyer site and every API module has a page here, or a line in
//     apps/docs/pending/ that says its page is still to be written;
//   - every page names code that exists, has a review day and is in the side menu;
//   - a translation has the same parts as its English page. One that is behind is named, never an error.
import { globSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GUIDES } from '../audience.mjs';
import { TRANSLATIONS, unnamed } from '../src/i18n.mjs';
import { GROUPS, START } from '../src/nav/index.mjs';
import { iconsIn, panelIcons } from './lib/panel-icons.mjs';
import { dayOf, readPages } from './lib/pages.mjs';
import { REPO } from './lib/repo.mjs';
import { parseSource } from './lib/sources.mjs';
import { readPending, subjects } from './lib/subjects.mjs';
import { stateOf } from './translations.mjs';

export function sourceProblem(source) {
  const { path, part } = parseSource(source);
  const file = statSync(join(REPO, path), { throwIfNoEntry: false });
  if (file?.isDirectory()) return `the source ${path} is a folder; write ${join(path, '**')}`;
  if (!file && globSync(path, { cwd: REPO }).length === 0) {
    return `the source ${path} does not exist (write a folder like [id] as *)`;
  }
  if (part === null) return null;
  const value = part.reduce(
    (one, key) => one?.[key],
    JSON.parse(readFileSync(join(REPO, path), 'utf8')),
  );
  return value === undefined ? `the source ${path} has no part "${part.join('.')}"` : null;
}

/** Tomorrow in UTC: the day a writer in Australia may already have. A later day would hide the page. */
const lastDay = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

export function problemsOf({ pages, known, pending, menu }) {
  const problems = [];
  const covered = new Map();
  for (const { slug, path, data } of pages) {
    if (slug === '') continue; // the home page only links to the guides
    const day = dayOf(data.reviewed);
    if (!day) problems.push(`${path}: "reviewed" must be a day, like 2026-12-26`);
    else if (day > lastDay()) problems.push(`${path}: "reviewed" is in the future`);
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
    if (covered.has(subject))
      problems.push(`pending/${file}: "${subject}" has a page now; remove the line`);
  }
  return problems;
}

/** Lines without a screen: it is gone, or its pull request is not merged yet. Named, never an error. */
export const unknownPending = ({ known, pending }) =>
  [...pending]
    .filter(([subject]) => !known.has(subject))
    .map(([subject, file]) => `${file}: ${subject}`);

if (import.meta.main) {
  const pages = readPages();
  const pending = readPending();
  const known = subjects();
  const menu = new Set([
    ...START.items,
    ...GUIDES.flatMap((guide) => GROUPS[guide.id].flatMap((group) => group.items ?? [])),
  ]);
  const icons = panelIcons();
  const named = [
    ...pages.flatMap((page) => iconsIn(page.text).map((icon) => [page.path, icon])),
    ...GUIDES.map((guide) => [`the guide "${guide.label}"`, guide.icon]),
    ...Object.values(GROUPS)
      .flat()
      .map((group) => [`the menu group "${group.label}"`, group.icon]),
  ];
  const problems = [
    ...problemsOf({ pages, known, pending, menu }),
    ...named
      .filter(([, icon]) => !icons.has(icon))
      .map(
        ([place, icon]) =>
          `${place}: the panels have no icon "${icon}" (packages/ui/src/icon/icon.tsx)`,
      ),
  ];
  const labels = [START, ...GUIDES, ...Object.values(GROUPS).flat()].map((one) => one.label);
  for (const language of TRANSLATIONS) {
    const state = stateOf(language, pages);
    problems.push(...state.problems);
    for (const path of state.behind)
      console.warn(`docs: the English page changed after its translation: ${path}`);
    for (const label of unnamed(labels, language))
      console.warn(`docs: the menu name "${label}" has no translation in src/nav/${language}.mjs`);
    if (state.missing.length > 0)
      console.warn(`docs: ${state.missing.length} pages are not translated to "${language}" yet`);
  }
  const unknown = unknownPending({ known, pending });
  for (const line of unknown)
    console.warn(`docs: no such screen or module now, in pending/${line}`);
  if (problems.length > 0) {
    console.error(`docs: ${problems.length} problem(s). How to fix them: apps/docs/README.md`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log(
    `docs: ${pages.length} pages checked, ${pending.size - unknown.length} of ${known.size} subjects still to be written`,
  );
}
