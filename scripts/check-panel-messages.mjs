// Every page of the admin and seller panels sends the browser only its own texts: the layout of a
// folder of `app/` sends the paths src/i18n/route-texts.json lists for it, on top of the folders
// around it (docs/design/panel-messages.md). This check, part of `pnpm boundaries` and so of CI,
// fails when
//   - a client component can use a text its route does not send (the user would see the key);
//   - a listed path is not in messages/en.json, is sent by a folder around it too, or is used by
//     no page of its folder;
//   - a listed folder has no layout that sends its texts;
//   - a component or a `// messages:` comment names a text that is not in messages/en.json;
//   - app/global-error.tsx reads a text: it replaces the root layout, so no text is sent to it;
//   - the code does not say which texts a component reads, and no `// messages:` comment does;
//   - a page has a Help text that its route does not send.
//
// Usage: node scripts/check-panel-messages.mjs [--write] [repo-root]
//   --write brings route-texts.json up to date; the layouts are written by hand.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PanelTexts, flatten, layoutSends } from './panel-messages.mjs';

const PANELS = ['apps/admin', 'apps/seller'];
const TABLE = 'src/i18n/route-texts.json';
const SHELL = '(shell)';
/** A section up to this many characters is sent whole; a larger one only where a third of it is used. */
const WHOLE_SECTION = 4000;

const isTree = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length > 0;
const covers = (sent, text) => sent === text || text.startsWith(`${sent}.`);
const around = (folder, folders) =>
  folders.filter((other) => other === '' || folder === other || folder.startsWith(`${other}/`));

/** The texts at the ends of the tree, below the given paths. */
function leavesOf(paths, all) {
  const leaves = new Set();
  const visit = (text) => {
    const value = all.get(text);
    if (!isTree(value)) leaves.add(text);
    else for (const key of Object.keys(value)) visit(`${text}.${key}`);
  };
  for (const text of paths) visit(text);
  return leaves;
}

/** The fewest paths that hold every needed text without sending much else. */
function compact(leaves, messages, all) {
  const size = (text) => JSON.stringify(all.get(text)).length;
  const visit = (text) => {
    const inside = [...leaves].filter((leaf) => covers(text, leaf));
    if (inside.length === 0) return [];
    if (!isTree(all.get(text))) return [text];
    const used = inside.reduce((sum, leaf) => sum + size(leaf), 0);
    if (size(text) <= WHOLE_SECTION || used * 3 >= size(text)) return [text];
    return Object.keys(all.get(text)).flatMap((key) => visit(`${text}.${key}`));
  };
  return Object.keys(messages).flatMap(visit).sort();
}

/** The Help texts the address of a page can show. */
function helpNeeds(page, registry, bestRoute) {
  const address = `/${page}`.replace(/\[[^\]]+\]/g, 'x').replace(/\/$/, '') || '/';
  const entries = [
    ...registry.pages.map(({ route, slug }) => ({ route, text: `help.pages.${slug}` })),
    ...registry.tabbed.flatMap(({ routes, slug }) =>
      routes.map((route) => ({ route, text: `help.tabbed.${slug}` })),
    ),
  ];
  const best = bestRoute(
    entries.map((entry) => entry.route),
    address,
  );
  return entries.filter((entry) => entry.route === best).map((entry) => entry.text);
}

/**
 * Checks one panel; with `write`, against the lists brought up to date, which it returns. `help` is
 * the panel's Help registry and the functions that read it.
 */
export function checkPanelMessages(appDir, { write = false, help = null } = {}) {
  const messages = JSON.parse(readFileSync(path.join(appDir, 'messages/en.json'), 'utf8'));
  const table = JSON.parse(readFileSync(path.join(appDir, TABLE), 'utf8'));
  const all = flatten(messages);
  const texts = new PanelTexts(appDir, messages);
  const appRoot = path.join(appDir, 'app');
  // The folder around another one comes first, so that what it sends is known.
  const folders = Object.keys(table).sort((a, b) => a.length - b.length);
  const problems = [];

  const routes = texts.routeFiles().map((file) => {
    const relative = path.relative(appRoot, file).split(path.sep).join('/');
    const dir = path.posix.dirname(relative).replace(/^\.$/, '');
    const own = around(dir, folders);
    const needs = new Map();
    for (const [text, user] of texts.route(file))
      for (const leaf of leavesOf([text], all)) if (!needs.has(leaf)) needs.set(leaf, user);
    return { relative, dir, folder: own.at(-1) ?? '', needs };
  });

  for (const { relative, needs } of routes)
    if (/(^|\/)global-error\.tsx$/.test(relative) && needs.size > 0)
      problems.push(`app/${relative} reads texts, but no layout sends it any: write them in it`);

  const next = {};
  for (const folder of folders) {
    const outer = around(folder, folders).filter((other) => other !== folder);
    const sentAround = outer.flatMap((other) => (write ? next[other] : table[other]));
    // What the folder's own pages need, and what any page below it can use: a text many folders
    // share may be listed once, in the folder around them.
    const needed = new Map();
    const usedBelow = new Set();
    for (const route of routes) {
      if (!around(route.dir, folders).includes(folder)) continue;
      for (const [leaf, file] of route.needs) {
        if (sentAround.some((sent) => covers(sent, leaf))) continue;
        usedBelow.add(leaf);
        if (route.folder === folder) needed.set(leaf, { file, route: route.relative });
      }
    }
    const isUsed = (text) => [...usedBelow].some((leaf) => covers(text, leaf));
    if (write) {
      // What is listed and still right stays as it is, so that two branches rarely clash here.
      const leaves = [...needed.keys()];
      const kept = table[folder].filter(isUsed);
      const rest = leaves.filter((leaf) => !kept.some((text) => covers(text, leaf)));
      const added = compact(new Set(rest), messages, all);
      next[folder] = [
        ...kept.filter((text) => !added.some((wider) => covers(wider, text))),
        ...added,
      ].sort();
    }
    const listed = write ? next[folder] : table[folder];

    const missing = new Map();
    for (const [leaf, { file, route }] of needed)
      if (!listed.some((sent) => covers(sent, leaf))) {
        const where = `${path.relative(appDir, file)} (${route})`;
        missing.set(where, [...(missing.get(where) ?? []), leaf]);
      }
    for (const [where, leaves] of missing)
      problems.push(
        `${where} uses texts "${folder}" does not send: ${leaves.slice(0, 3).join(', ')}` +
          (leaves.length > 3 ? ` and ${leaves.length - 3} more` : ''),
      );

    for (const text of listed) {
      if (!all.has(text)) problems.push(`"${folder}" lists "${text}", which is not in en.json`);
      else if (sentAround.some((sent) => covers(sent, text)))
        problems.push(`"${folder}" lists "${text}", which a folder around it sends already`);
      else if (!isUsed(text))
        problems.push(`"${folder}" lists "${text}", which no page of it uses any more`);
    }

    const layout = path.join(appRoot, folder, 'layout.tsx');
    const sends = folder === '' ? "textsOf('')" : `<RouteTexts folder="${folder}">`;
    if (!existsSync(layout) || !layoutSends(layout, folder))
      problems.push(`app/${folder === '' ? '' : `${folder}/`}layout.tsx has to use ${sends}`);
  }

  if (help) {
    const paths = help.helpPathsByFolder(help.registry, folders, SHELL);
    for (const { relative, dir } of routes) {
      if (!relative.startsWith(`${SHELL}/`) || !relative.endsWith('page.tsx')) continue;
      const sent = around(dir, folders).flatMap((folder) => paths.get(folder) ?? []);
      const page = dir.slice(SHELL.length + 1);
      for (const text of helpNeeds(page, help.registry, help.bestRoute))
        if (!sent.includes(text)) problems.push(`${relative} does not send its Help text ${text}`);
    }
  }

  for (const place of texts.problems)
    problems.push(
      `${place} reads texts the check cannot name: say which in a comment on the line above, ` +
        '`// messages: orders.status` or `// messages: by caller`',
    );
  for (const place of texts.unknown)
    problems.push(`${place.replace(' ', ' names "')}", which is not in en.json`);
  for (const file of texts.wholeCatalogue)
    problems.push(`${file} reads the whole catalogue (useMessages): use useTranslations`);
  return { problems, table: write ? next : table };
}

/** The panels' own Help code, read from source (Node drops the types). */
export function helpOf(root, app) {
  const load = createRequire(import.meta.url);
  return {
    registry: load(path.join(root, app, 'src/help/help-registry.ts')).HELP_REGISTRY,
    bestRoute: load(path.join(root, 'packages/ui/src/help/help-resolve.ts')).bestRoute,
    helpPathsByFolder: load(path.join(root, 'packages/ui/src/i18n/message-parts.ts'))
      .helpPathsByFolder,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const root = path.resolve(args.find((arg) => !arg.startsWith('--')) ?? '.');
  let failed = false;
  for (const app of PANELS) {
    const appDir = path.join(root, app);
    const { problems, table } = checkPanelMessages(appDir, { write, help: helpOf(root, app) });
    if (write) {
      const { format } = await import('prettier');
      const text = await format(JSON.stringify(table), { parser: 'json', printWidth: 100 });
      writeFileSync(path.join(appDir, TABLE), text);
    }
    for (const problem of problems) console.error(`${app}: ${problem}`);
    failed ||= problems.length > 0;
  }
  if (failed) {
    console.error(
      '\nPanel texts: run `node scripts/check-panel-messages.mjs --write`, then read ' +
        'docs/design/panel-messages.md for what it cannot repair.',
    );
    process.exit(1);
  }
  console.log('Panel texts: every page sends the texts its client components use.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
