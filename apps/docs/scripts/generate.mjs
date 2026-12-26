#!/usr/bin/env node
// Writes the pages that are made from the code (API reference, environment variables, modules,
// permissions, decision records) into src/content/docs/**/reference. Git ignores them: they are
// written again at every build, so they never go out of date and never conflict in a merge.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { apiPages } from './lib/api-pages.mjs';
import { architectureFacts } from './lib/architecture.mjs';
import { iconStyles, panelIcons } from './lib/panel-icons.mjs';
import { CONTENT, DOCS, REPO } from './lib/repo.mjs';
import { decisionsPage, environmentPage, modulesPage, permissionsPage } from './lib/repo-pages.mjs';

const FOLDERS = [
  'api/reference',
  'developers/get-started/reference',
  'developers/architecture/reference',
];
/** What Node itself needs to start on Linux, macOS and Windows; nothing of the project's settings. */
const PASSED_ON = ['PATH', 'Path', 'HOME', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE'];

function apiFacts() {
  if (!existsSync(join(REPO, 'apps/api/dist/app.module.js'))) {
    throw new Error('The API is not built. Run: pnpm --filter "@mondapac/docs..." build');
  }
  const folder = mkdtempSync(join(tmpdir(), 'mondapac-docs-'));
  try {
    const file = join(folder, 'facts.json');
    const env = Object.fromEntries(
      PASSED_ON.flatMap((name) =>
        process.env[name] === undefined ? [] : [[name, process.env[name]]],
      ),
    );
    const script = join(import.meta.dirname, 'lib/api-facts.cjs');
    const run = spawnSync(process.execPath, [script, file], { env, stdio: 'inherit' });
    if (run.status !== 0)
      throw new Error('The API could not describe itself (see the error above)');
    return JSON.parse(readFileSync(file, 'utf8'));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function generate() {
  const facts = apiFacts();
  const pages = [
    ...apiPages(facts.openApi),
    environmentPage(),
    modulesPage(facts),
    permissionsPage(facts.permissions),
    decisionsPage(),
  ];
  for (const folder of FOLDERS) rmSync(join(CONTENT, folder), { recursive: true, force: true });
  for (const { file, text } of pages) {
    mkdirSync(dirname(join(CONTENT, file)), { recursive: true });
    writeFileSync(join(CONTENT, file), text);
  }
  mkdirSync(join(DOCS, 'src/generated'), { recursive: true });
  writeFileSync(
    join(DOCS, 'src/generated/architecture.json'),
    `${JSON.stringify(architectureFacts())}\n`,
  );
  writeFileSync(join(DOCS, 'src/styles/icons.css'), `${iconStyles(panelIcons())}\n`);
  console.log(`docs: ${pages.length} pages made from the code`);
}

if (import.meta.main) generate();
